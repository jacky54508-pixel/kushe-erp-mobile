"""Guard K36's read-only view against the exact released K35 source tree."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = 'dbbca1022fa13261016cabd54a58a534d8901934'
TREE = '377ad56bb56b1bea0c15a4d7b927cf0b2a04a640'
NEW_JS = ('assets/js/project-history-k36.js', 'assets/js/project-history-view-k36.js')
NEW_CSS = 'assets/css/project-history-k36.css'
NEW_WORKFLOW = '.github/workflows/k36-project-history.yml'

# Root-reviewed, literal additions only; populated after the UI owner finishes.
PROJECT_REWRITES = [("['settings','設定']];", "['settings','設定'],['history','案場歷程']];"), ("const host=$('#projectTabContent');if(detailTab==='daily')", "const host=$('#projectTabContent');if(detailTab==='history')renderProjectHistory(project,host);else if(detailTab==='daily')"), ('', "  function renderProjectHistory(project,host){\n    if(window.KusheProjectHistoryView?.render){window.KusheProjectHistoryView.render(host,{project,snapshot:state()});return;}\n    host.replaceChildren();\n    const message=document.createElement('p');message.className='billing-empty';message.setAttribute('role','status');message.textContent='案場歷程尚未載入，請重新整理後再開啟。';host.append(message);\n  }\n")]

SETTINGS_REWRITES = [
    ('新裝置預設不信任；只有公司信任裝置才允許自動雲端同步與後續自動載入。',
     '新裝置預設使用臨時模式；設為公司信任裝置後，才啟用本機快取與自動同步。'),
    ('<dt>自動 Cloud → Local</dt>', '<dt>本機快取與自動同步</dt>'),
    ("${device.trusted?'允許（仍受版本與衝突保護）':'禁止'}",
     "${device.trusted?'允許（仍受版本與衝突保護）':'不啟用（使用雲端即時模式）'}"),
    ('目前已阻止自動把雲端 ERP 資料下載到此裝置。完整「臨時裝置不落地」模式會在下一階段啟用。',
     '臨時裝置的 ERP 業務資料僅保留在目前工作階段的記憶體，不寫入本機帳務快取。使用完畢後請登出。'),
]
INDEX_REWRITES = [
    ('', '  <link rel="stylesheet" href="assets/css/project-history-k36.css?v=k36-1">\n'),
    ('', '  <script src="assets/js/project-history-k36.js?v=k36-1"></script>\n'),
    ('', '  <script src="assets/js/project-history-view-k36.js?v=k36-1"></script>\n'),
    ('assets/js/projects.js?v=p41-k32-seals-collection-20261129-1', 'assets/js/projects.js?v=k36-1'),
    ('assets/js/settings.js?v=p21-kpi-1', 'assets/js/settings.js?v=k36-1'),
]


def blob(value: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(value)).encode() + b'\0' + value).hexdigest()


def restore(value: bytes, rewrites, name: str) -> bytes:
    text = value.decode('utf-8')
    for old, new in reversed(rewrites):
        assert text.count(new) == 1, f'{name}: reviewed integration missing or duplicated'
        text = text.replace(new, old, 1)
    return text.encode('utf-8')


def screen_css(value: str) -> None:
    clean = re.sub(r'/\*.*?\*/', '', value, flags=re.S)
    assert not re.search(r'@import\b|url\s*\(', clean, re.I), 'New CSS loads an external resource'
    depth, start, groups = 0, 0, 0
    quote, escaped = None, False
    for offset, char in enumerate(clean):
        if quote:
            if escaped:
                escaped = False
            elif char == '\\':
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in ('"', "'"):
            quote = char
        elif char == '{':
            if depth == 0:
                header = clean[start:offset].strip()
                assert re.fullmatch(r'@media\s+screen(?:\s+and\s+.+)?', header, flags=re.S), header
                groups += 1
            depth += 1
        elif char == '}':
            depth -= 1
            assert depth >= 0, 'New CSS unmatched close brace'
            if depth == 0:
                start = offset + 1
    assert depth == 0 and quote is None and groups and not clean[start:].strip(), 'Incomplete screen CSS'


def run(git_base=None):
    baseline = json.loads((ROOT / '.p41-k36-tests/BASELINE.json').read_text())
    assert baseline['base'] == BASE and baseline['tree'] == TREE
    assert len(baseline['files']) == 270 and len({x['path'] for x in baseline['files']}) == 270
    assert PROJECT_REWRITES, 'Project integration has not completed independent review'
    edits = {'index.html': INDEX_REWRITES, 'assets/js/settings.js': SETTINGS_REWRITES,
             'assets/js/projects.js': PROJECT_REWRITES}
    for item in baseline['files']:
        path = ROOT / item['path']
        assert path.is_file(), f'Missing original source: {item["path"]}'
        content = path.read_bytes()
        if item['path'] in edits:
            content = restore(content, edits[item['path']], item['path'])
        assert blob(content) == item['sha'], f'Protected source changed: {item["path"]}'
    for name in NEW_JS:
        text = (ROOT / name).read_text()
        assert len(text.strip()) > 100, f'Empty module: {name}'
        forbidden = [r'\b(?:fetch|XMLHttpRequest|WebSocket|eval|Function)\s*\(',
                     r'\b(?:indexedDB|localStorage|sessionStorage)\s*(?:\.|\[)',
                     r'\b(?:KuSheERPStore|KusheCloudSync|KusheAuthGate)\b',
                     r'\b(?:navigator\s*\.\s*sendBeacon|window\s*\.\s*open)\s*\(']
        for pattern in forbidden:
            assert not re.search(pattern, text), f'{name}: data/network/security access outside read-only contract'
    screen_css((ROOT / NEW_CSS).read_text())
    workflow = (ROOT / NEW_WORKFLOW).read_text()
    assert 'branches: [codex/k36-project-history]' in workflow
    assert 'contents: read' in workflow
    assert not re.search(r'secrets\.|pages:\s*write|id-token:\s*write|deploy-pages|workflow_dispatch', workflow)
    if git_base:
        assert git_base == BASE
        subprocess.run(['git', 'merge-base', '--is-ancestor', BASE, 'HEAD'], cwd=ROOT, check=True)
        subprocess.run(['git', 'diff', '--check', BASE, 'HEAD'], cwd=ROOT, check=True)
        assert subprocess.check_output(['git', 'rev-parse', BASE + '^{tree}'], cwd=ROOT, text=True).strip() == TREE
        rows = subprocess.check_output(['git', 'ls-tree', '-r', BASE], cwd=ROOT, text=True).splitlines()
        actual = {line.split('\t', 1)[1]: line.split()[2] for line in rows}
        assert actual == {item['path']: item['sha'] for item in baseline['files']}
        changed = subprocess.check_output(['git', 'diff', '--name-only', BASE, 'HEAD'], cwd=ROOT, text=True).splitlines()
        allowed = {*edits, *NEW_JS, NEW_CSS, NEW_WORKFLOW}
        assert all(p in allowed or p.startswith('.p41-k36-tests/') for p in changed), changed
    paths = [x['path'] for x in baseline['files']]
    return {'status': 'PASS', 'base': BASE, 'baseTree': TREE, 'originalFilesVerified': len(paths),
            'originalFilesUnchanged': len(paths) - len(edits),
            'unchangedOriginalJavaScriptFiles': sum(p.endswith('.js') and p not in edits for p in paths),
            'unchangedOriginalStylesheets': sum(p.endswith('.css') for p in paths),
            'reviewedChanges': ['One read-only project tab', 'Settings display copy only', 'New assets and exact cache links'],
            'productionDataAccess': 'none', 'originalFinancialAndStorageWriters': 'unchanged'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--git-base')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    result = run(args.git_base)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False, indent=2))
