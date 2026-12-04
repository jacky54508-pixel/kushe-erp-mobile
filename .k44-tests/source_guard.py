#!/usr/bin/env python3
"""K44 source boundary: preserve K43 data, writers, calculations and tests."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '22f1fce62e3169ac1e4565e0dd98d138307e5704'
TREE = '52f4c263d4871aa02c8c7da2600d5db0bdf639e7'
GUARD = 'assets/js/form-dialog-guard-k44.js'
WORKFLOW = '.github/workflows/k44-form-clarity.yml'
CHANGED = {'index.html', 'assets/js/app.js', 'assets/js/dashboard.js', 'assets/js/employees.js'}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def original(path):
    return git('show', BASE + ':' + path).decode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    checks = []
    def check(name, condition, detail=None):
        row = {'name': name, 'passed': bool(condition)}
        if detail is not None:
            row['detail'] = detail
        checks.append(row)

    check('accepted K43 tree is pinned', git('rev-parse', BASE + '^{tree}').decode().strip() == TREE)
    baseline = {}
    for entry in git('ls-tree', '-r', '-z', BASE).split(b'\0'):
        if entry:
            meta, path = entry.split(b'\t')
            mode, kind, sha = meta.decode().split()
            baseline[path.decode()] = (mode, sha)
    changed, missing = [], []
    for path, (mode, sha) in baseline.items():
        local = ROOT / path
        if not local.is_file():
            missing.append(path)
        elif blob(local.read_bytes()) != sha or ('100755' if local.stat().st_mode & 0o111 else '100644') != mode:
            changed.append(path)
    paths = {p.decode() for p in git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split(b'\0') if p}
    added = paths - set(baseline)
    check('no original file is removed', not missing, missing)
    check('all original business writers, calculations, auth, sync, PDFs, styles and tests are exact', set(changed) == CHANGED, changed)
    check('additions are only the form controller and isolated K44 verification',
          GUARD in added and WORKFLOW in added and all(p in {GUARD, WORKFLOW} or
          p.startswith('.k44-tests/') and Path(p).suffix in {'.py', '.md'} for p in added), sorted(added))

    index = (ROOT / 'index.html').read_text()
    old_index = original('index.html')
    stripped, count = re.subn(r'^  <script src="assets/js/form-dialog-guard-k44\.js\?v=k44-form-clarity-20261204-1"></script>\n', '', index, flags=re.M)
    for name in ('app', 'dashboard', 'employees'):
        previous = re.search(r'assets/js/' + name + r'\.js\?v=([^"\s]+)', old_index).group(1)
        stripped = stripped.replace('assets/js/' + name + '.js?v=k44-form-clarity-20261204-1',
                                    'assets/js/' + name + '.js?v=' + previous)
    check('index adds one controller and only refreshes three presentation script versions', count == 1 and stripped == old_index)
    check('controller capture is loaded before the existing sync listeners',
          index.index(GUARD) < index.index('assets/js/cloud-sync.js'))

    app = (ROOT / 'assets/js/app.js').read_text()
    app = re.sub(r"^    select\.setAttribute\('aria-label','首頁統計月份'\);\n.*?^    Array\.from\(period\.options\)\.forEach\(.*?\);\n", '', app, flags=re.M | re.S)
    app = app.replace("    $('#todayLabel').textContent='首頁統計月份';\n    $('#todayLabel').title='今天：'+new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).format(now);\n    const periodHint=$('#welcomeTitle').parentElement.querySelector('p');\n    if(periodHint){periodHint.id='dashboardPeriodHint';periodHint.textContent='首頁月份只套用首頁；各頁請使用自己的篩選。'}",
                      "    $('#todayLabel').textContent=new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).format(now);")
    check('all app state, routing, month options and event handlers are unchanged outside exact copy additions', app == original('assets/js/app.js'))

    dashboard = (ROOT / 'assets/js/dashboard.js').read_text()
    for new, old in (("`${vm.month} 營業額`", "'本月營業額'"),
                     ("`${vm.month} 已收本金`", "'本月已收'"),
                     ("'目前未收帳款'", "'未收帳款'"),
                     ("'目前應付帳款'", "'應付帳款'"),
                     ("`${vm.month} 淨現金流`", "'本月淨現金流'")):
        dashboard = dashboard.replace(new, old)
    dashboard = re.sub(r'^    // Scope captions describe the existing calculations; no date filter or value changes here\.\n.*?^    .+?人事成本概況`;\n', '', dashboard, flags=re.M | re.S)
    check('dashboard calculation and rendering code remain exact outside the approved captions', dashboard == original('assets/js/dashboard.js'))

    employees = (ROOT / 'assets/js/employees.js').read_text()
    employees = employees.replace('既有抽成基準', '預設抽成基準')
    employees = employees.replace('<p>普通每日施工依當筆「本次抽成」比例，以未稅額計算；主檔設定不會回改已儲存施工。</p>', '')
    employees = employees.replace('普通每日施工依當筆「本次抽成」比例，以未稅額計算。此欄保留既有設定，不會改變每日施工的計算基準，也不會重算歷史。', '只影響之後新增施工；既有歷史不會自動重算。')
    check('employee fields, selected values, defaults, previews and submission remain byte exact outside text', employees == original('assets/js/employees.js'))

    guard = (ROOT / GUARD).read_text()
    check('controller has no persistence, network, Store or sync API access', not re.search(
        r'localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|KuSheERPStore|KusheCloudSync|supabase', guard))
    check('controller never assigns input values, selection, checked state or markup', not re.search(
        r'\.(?:value|checked|selected|innerHTML|outerHTML)\s*=(?!=)', guard))
    check('controller preserves original application and submit handlers', not re.search(
        r'\.(?:onsubmit|onclick|onchange|oninput)\s*=|\.requestSubmit\s*\(|\.submit\s*\(', guard))
    check('controller has no periodic background polling', not re.search(r'\bsetInterval\s*\(', guard))

    workflow = (ROOT / WORKFLOW).read_text()
    check('CI only runs on the isolated K44 branch',
          'branches: [codex/k44-form-clarity-20261204]' in workflow and not re.search(r'workflow_dispatch|pull_request_target|pull_request:', workflow))
    check('CI has read-only permission and no production credentials or publish steps',
          'permissions:\n  contents: read' in workflow and 'persist-credentials: false' in workflow and
          not re.search(r'secrets\.|contents:\s*write|id-token:|pages:\s*write|environment:|deploy-pages|supabase', workflow, re.I))
    check('CI pins the accepted K43 baseline and browser version', BASE in workflow and 'playwright==1.57.0' in workflow)
    for path in sorted((ROOT / '.k44-tests').glob('*.py')):
        ast.parse(path.read_text(), filename=str(path))
    check('all new Python validation files parse', True)
    for path in (GUARD, 'assets/js/app.js', 'assets/js/dashboard.js', 'assets/js/employees.js'):
        result = subprocess.run(['node', '--check', str(ROOT / path)], capture_output=True, text=True)
        check(path + ' JavaScript syntax', result.returncode == 0, result.stderr.strip() or None)
    report = {'schema': 'k44-source-boundary-v1', 'baseCommit': BASE, 'baseTree': TREE,
              'headCommit': git('rev-parse', 'HEAD').decode().strip(), 'checks': checks,
              'productionDataTouched': False, 'originalFileCount': len(baseline),
              'unchangedOriginalFiles': len(baseline) - len(changed) - len(missing),
              'changedOriginalFiles': changed, 'addedFiles': sorted(added),
              'sourceSha256': {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in sorted(CHANGED | added)}}
    report['passCount'] = sum(row['passed'] for row in checks)
    report['failCount'] = len(checks) - report['passCount']
    report['status'] = 'PASS' if not report['failCount'] else 'FAIL'
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'status': report['status'], 'passed': report['passCount'], 'failed': report['failCount'],
                      'failures': [row for row in checks if not row['passed']]}, ensure_ascii=False))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
