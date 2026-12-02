"""Keep the commission-input fix scoped to the exact accepted K36 tree."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '6f779f6113f15911c30687ec7130c2cc0f8662a1'
TREE = '1af0fefdfb5dcee8106a8b91f2175f0468bbfd67'
EDITABLE = {
    'assets/js/erp-store.js', 'assets/js/commissions.js',
    'assets/js/commission-history-audit.js',
    'assets/js/commission-agreement-ui.js', 'index.html',
}
WORKFLOW = '.github/workflows/k37-commission-rate.yml'
PROTECTED_FUNCTIONS = (
    'loadState', 'commissionCorrectionTax', 'commissionPolicyBuildAgreement',
    'commissionPolicyValidateSnapshot', 'addSalaryPayment',
    'addProjectCommissionSettlement', 'saveCommission',
)


def git(*args: str) -> bytes:
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob(data: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def function_section(source: str, name: str) -> str:
    start = re.search(r'^  (?:async )?function ' + re.escape(name) + r'\(', source, re.M)
    assert start, f'Missing protected function: {name}'
    following = re.search(r'^  (?:async )?function \w+\(', source[start.end():], re.M)
    assert following, f'Missing next function after {name}'
    return source[start.start():start.end() + following.start()]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--git-base', default=BASE)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    assert git('rev-parse', args.git_base + '^{tree}').decode().strip() == TREE, 'Unexpected K36 baseline tree'
    entries = {}
    for raw in git('ls-tree', '-rz', args.git_base).split(b'\0'):
        if not raw:
            continue
        meta, name = raw.split(b'\t', 1)
        mode, kind, sha = meta.decode().split()
        assert kind == 'blob' and mode in ('100644', '100755'), 'Unexpected baseline object'
        entries[name.decode()] = (mode, sha)
    changed = []
    for name, (mode, sha) in entries.items():
        path = ROOT / name
        assert path.is_file() and not path.is_symlink(), f'Missing or redirected source: {name}'
        actual_mode = '100755' if path.stat().st_mode & 0o111 else '100644'
        assert actual_mode == mode, f'Source mode changed: {name}'
        if blob(path.read_bytes()) != sha:
            assert name in EDITABLE, f'Unrelated K36 source changed: {name}'
            changed.append(name)
    additions = []
    for path in ROOT.rglob('*'):
        relative = path.relative_to(ROOT)
        if '.git' in relative.parts or '__pycache__' in relative.parts:
            continue
        assert not path.is_symlink(), f'Unexpected symbolic link: {relative}'
        if not path.is_file() or relative.as_posix() in entries:
            continue
        name = relative.as_posix()
        assert name.startswith('.p41-k37-tests/') or name == WORKFLOW, f'Unrelated new file: {name}'
        assert path.suffix not in ('.pyc', '.zip', '.png'), f'Generated artifact in source tree: {name}'
        additions.append(name)
    old_store = git('show', args.git_base + ':assets/js/erp-store.js').decode()
    new_store = (ROOT / 'assets/js/erp-store.js').read_text()
    for name in PROTECTED_FUNCTIONS:
        assert function_section(old_store, name) == function_section(new_store, name), f'Protected behavior changed: {name}'
    old_index = git('show', args.git_base + ':index.html').decode()
    new_index = (ROOT / 'index.html').read_text()
    # Only invalidate the browser cache for changed source files.
    for name in EDITABLE - {'index.html'}:
        pattern = re.escape(name) + r'\?v=[^"\s]+'
        old_index = re.sub(pattern, name, old_index)
        new_index = re.sub(pattern, name, new_index)
    assert old_index == new_index, 'Unexpected page-shell change'
    report = {
        'status': 'PASS', 'baselineCommit': BASE, 'baselineTree': TREE,
        'unchangedBaselineFiles': len(entries) - len(changed),
        'changed': sorted(changed), 'added': sorted(additions),
        'protectedFunctionsUnchanged': list(PROTECTED_FUNCTIONS),
        'databaseAuthSyncPaymentAndLegacyTestsUnchanged': True,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
