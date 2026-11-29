#!/usr/bin/env python3
"""Freeze K33 additions against the released K32 bytes, without masking old code."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


BASE = '0426f5b45d632e771e68f815b77f101f751324fe'
VERSION = 'p41-k33-retention-reminders-20261129-1'
BRANCH = 'p41-k33-retention-reminders-20261129'
PREFIX = '.p41-k33-tests/'
MANIFEST = PREFIX + 'SOURCE_MANIFEST.json'
WORKFLOW = '.github/workflows/p41-k33-retention-reminders.yml'
INSERTION_JS = {'assets/js/erp-store.js', 'assets/js/billing.js', 'assets/js/dashboard.js'}
INSERTION_FILES = INSERTION_JS | {'index.html'}
NEW_RUNTIME = {'assets/js/retention-claims.js', 'assets/css/retention-claims.css'}
TEST_SUFFIXES = {'.py', '.cjs', '.js', '.json', '.md'}
INDEX_TAGS = (
    '<link rel="stylesheet" href="assets/css/retention-claims.css?v=' + VERSION + '">',
    '<script src="assets/js/retention-claims.js?v=' + VERSION + '"></script>',
)
DASHBOARD_RETENTION_ROW = "{ type: '保留款待收', count: retentionBillings.length, amount: retentionOpen, module: 'receivables', tone: 'blue', icon: 'shield-check' }"
DASHBOARD_REPLACEMENTS = (
    ('retention attention source', DASHBOARD_RETENTION_ROW,
     '...(window.KusheRetentionClaims?.attentionItems(data,today)||[' + DASHBOARD_RETENTION_ROW + '])'),
    ('retention filter action', '${row.chequeFilter?',
     '${row.retentionFilter?`data-retention-filter="${row.retentionFilter}"`:row.chequeFilter?'),
)


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def sha256(raw):
    return hashlib.sha256(raw).hexdigest()


def git_blob_sha(raw):
    return hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()


def baseline_entries(root):
    entries = {}
    for record in git(root, 'ls-tree', '-r', '-z', BASE).split(b'\0'):
        if not record:
            continue
        meta, raw_path = record.split(b'\t', 1)
        mode, kind, oid = meta.decode().split(' ')
        assert kind == 'blob', 'Unexpected non-file baseline entry: ' + raw_path.decode()
        entries[raw_path.decode()] = {'mode': mode, 'blob': oid}
    return entries


def current_bytes(root, path, expected_mode=None):
    target = root / path
    if target.is_symlink():
        assert expected_mode == '120000', 'New or changed symlink is outside K33: ' + path
        return os.readlink(target).encode('utf-8')
    assert expected_mode != '120000', 'Historical symlink type changed: ' + path
    assert target.is_file(), 'Required file is missing: ' + path
    assert target.resolve().is_relative_to(root), 'File escaped the candidate root: ' + path
    return target.read_bytes()


def strip_insertions(raw, path):
    """Remove only complete named addition blocks; every old byte must remain."""
    if path == 'index.html':
        pattern = rb'^[ \t]*<!-- K33 RETENTION ([A-Z][A-Z0-9_ -]{0,63}) (BEGIN|END) -->[ \t]*(?:\r?\n|$)'
    else:
        pattern = rb'^[ \t]*// K33 RETENTION ([A-Z][A-Z0-9_ -]{0,63}) (BEGIN|END)[ \t]*(?:\r?\n|$)'
    marker = re.compile(pattern)
    output, blocks, active = [], [], None
    for line in raw.splitlines(keepends=True):
        match = marker.fullmatch(line)
        if match:
            label, action = match.group(1).decode(), match.group(2).decode()
            if action == 'BEGIN':
                assert active is None, 'Nested K33 insertion in ' + path
                assert label not in [b['label'] for b in blocks], 'Duplicate K33 insertion in ' + path
                active = {'label': label, 'raw': [line], 'body': []}
            else:
                assert active is not None and active['label'] == label, 'Unpaired K33 insertion in ' + path
                active['raw'].append(line)
                block_raw, body = b''.join(active['raw']), b''.join(active['body'])
                assert body.strip(), 'Empty K33 insertion in ' + path
                blocks.append({'label': label, 'bytes': len(block_raw), 'sha256': sha256(block_raw), 'body': body})
                active = None
        elif active is not None:
            assert b'K33 RETENTION' not in line or not re.search(rb'\b(?:BEGIN|END)\b', line), 'Malformed K33 marker in ' + path
            active['raw'].append(line)
            active['body'].append(line)
        else:
            assert b'K33 RETENTION' not in line or not re.search(rb'\b(?:BEGIN|END)\b', line), 'Malformed K33 marker in ' + path
            output.append(line)
    assert active is None, 'Unclosed K33 insertion in ' + path
    return b''.join(output), blocks


def restore_index_cache(candidate, baseline):
    for path in sorted(INSERTION_JS):
        pattern = rb'<script src="' + re.escape(path.encode()) + rb'\?v=[^"\r\n]+"></script>'
        matches = re.findall(pattern, baseline)
        assert len(matches) == 1, 'Baseline script identity changed: ' + path
        old_tag = matches[0]
        new_tag = re.sub(rb'(?<=\?v=)[^"\r\n]+', VERSION.encode(), old_tag)
        assert candidate.count(new_tag) == 1, 'Exactly one fresh K33 script cache is required: ' + path
        candidate = candidate.replace(new_tag, old_tag, 1)
    return candidate


def restore_dashboard_hooks(candidate, baseline):
    for label, old_text, new_text in DASHBOARD_REPLACEMENTS:
        old, new = old_text.encode('utf-8'), new_text.encode('utf-8')
        assert baseline.count(old) == 1, 'Dashboard baseline anchor changed: ' + label
        assert candidate.count(new) == 1, 'Dashboard exact reviewed hook changed: ' + label
        candidate = candidate.replace(new, old, 1)
    return candidate


def allowed_new_test(path):
    if not path.startswith(PREFIX):
        return False
    parts = Path(path).parts
    return not any(part in {'private', 'artifacts', 'results', '__pycache__'} for part in parts) and (
        Path(path).suffix in TEST_SUFFIXES or Path(path).name == '.gitignore')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--write-manifest', action='store_true', help='Freeze only after the exact insertion diff and tests are reviewed.')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report = {'schema': 'k33-retention-source-boundary-v1', 'baseCommit': BASE,
              'status': 'BLOCKED', 'checks': [], 'productionDataTouched': False, 'databaseChanged': False}

    def check(name, passed, details=None):
        report['checks'].append({'name': name, 'passed': bool(passed), 'details': details})
        if not passed:
            raise AssertionError(name)

    try:
        report['headCommit'] = git(root, 'rev-parse', 'HEAD').decode().strip()
        check('the verified K32 production commit is an ancestor', subprocess.run(
            ['git', 'merge-base', '--is-ancestor', BASE, 'HEAD'], cwd=root).returncode == 0)
        entries = baseline_entries(root)
        changed = set(git(root, 'diff', '--name-only', BASE).decode().splitlines())
        changed |= set(git(root, 'ls-files', '--others', '--exclude-standard').decode().splitlines())
        changed.discard('')
        report['changedFiles'] = sorted(changed)
        allowed = INSERTION_FILES | NEW_RUNTIME | {WORKFLOW}
        check('changes are confined to K33 insertions, two new assets and the new isolated gate',
              all(path in allowed or (path not in entries and allowed_new_test(path)) for path in changed), sorted(changed))
        check('historical file modes are unchanged', b'mode change ' not in git(root, 'diff', '--summary', BASE))
        check('the new feature and runner exist before the manifest is frozen', all(
            (root / path).is_file() for path in NEW_RUNTIME | {WORKFLOW, PREFIX + 'run_acceptance.py'}))

        immutable = [path for path in entries if path not in INSERTION_FILES]
        mismatches = [path for path in immutable if git_blob_sha(current_bytes(root, path, entries[path]['mode'])) != entries[path]['blob']]
        check('every other historical tracked file remains byte-identical to released K32', not mismatches, mismatches)
        report['historicalFilesVerified'] = len(immutable)
        report['historicalTestFilesVerified'] = sum(path.startswith('.') and '-tests/' in path for path in entries)
        report['historicalWorkflowsVerified'] = sum(path.startswith('.github/workflows/') for path in entries)
        report['insertions'] = {}
        for path in sorted(INSERTION_FILES):
            baseline = git(root, 'show', BASE + ':' + path)
            candidate = current_bytes(root, path, entries[path]['mode'])
            stripped, blocks = strip_insertions(candidate, path)
            if path == 'index.html':
                body = b''.join(block['body'] for block in blocks)
                for tag in INDEX_TAGS:
                    check('index loads exactly one new retention asset: ' + tag, body.count(tag.encode()) == 1)
                    body = body.replace(tag.encode(), b'', 1)
                check('index additions contain only the two explicitly reviewed asset tags', not body.strip())
                stripped = restore_index_cache(stripped, baseline)
            elif path == 'assets/js/dashboard.js':
                check('dashboard uses only two exact reviewed hooks without extra insertion blocks', not blocks)
                stripped = restore_dashboard_hooks(stripped, baseline)
            elif path == 'assets/js/billing.js':
                check('billing adds only its named UI bridge', [block['label'] for block in blocks] == ['UI BRIDGE'])
            elif path == 'assets/js/erp-store.js':
                check('Store adds only the four reviewed retention blocks', [block['label'] for block in blocks] == [
                    'TRANSACTION GUARD', 'CLAIM PLANS', 'WRITER REGISTRATION', 'EXPORTS'])
            check(path + ': reversing only named additions and exact reviewed literals restores all original bytes', stripped == baseline)
            report['insertions'][path] = [{key: value for key, value in block.items() if key != 'body'} for block in blocks]

        report['exactDashboardReplacements'] = [
            {'label': label, 'beforeSha256': sha256(old.encode('utf-8')), 'afterSha256': sha256(new.encode('utf-8'))}
            for label, old, new in DASHBOARD_REPLACEMENTS]

        workflow = current_bytes(root, WORKFLOW).decode('utf-8')
        check('the new workflow is restricted to the candidate branch with read-only repository permissions',
              ('branches: [' + BRANCH + ']') in workflow
              and "if: github.ref == 'refs/heads/" + BRANCH + "'" in workflow
              and 'contents: read' in workflow
              and not re.search(r'(?:contents|pages|id-token|pull-requests):\s*write|\bsecrets\.', workflow))

        frozen_paths = (changed | INSERTION_FILES | NEW_RUNTIME | {
            'assets/js/cloud-sync.js', 'assets/js/payroll.js', 'assets/js/commissions.js',
            'assets/js/billing-adjustment-print.js', 'assets/js/billing-allowance-ui.js',
            'assets/js/billing-print.js', 'assets/js/billing-groups.js',
            'assets/js/projects.js', 'assets/js/project-billing-defaults.js',
            'billing-print.html', 'billing-bundle-print.html', 'enterprise/index.html',
        } | {path for path in entries if path.startswith('supabase/')}) - {MANIFEST}
        files = {}
        for path in sorted(frozen_paths):
            raw = current_bytes(root, path, entries.get(path, {}).get('mode'))
            files[path] = {'bytes': len(raw), 'sha256': sha256(raw)}
        manifest = {'baseCommit': BASE, 'version': VERSION, 'insertions': report['insertions'],
                    'exactDashboardReplacements': report['exactDashboardReplacements'], 'files': files}
        if args.write_manifest:
            (root / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        else:
            check('K33 has a separately reviewed frozen source manifest', (root / MANIFEST).is_file())
            check('every K33 source and insertion matches its frozen manifest',
                  json.loads((root / MANIFEST).read_text(encoding='utf-8')) == manifest)
        report['files'] = files
        report['status'] = 'PASS'
    except Exception as error:
        report['error'] = {'type': type(error).__name__, 'message': str(error)}
    (output / 'SOURCE_SCOPE.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: report[key] for key in ('status', 'headCommit', 'historicalFilesVerified', 'historicalTestFilesVerified', 'error') if key in report}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
