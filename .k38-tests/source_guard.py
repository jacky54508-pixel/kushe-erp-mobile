#!/usr/bin/env python3
"""Constrain K38 safety fixes to the exact accepted K37 source tree.

This checks repository bytes and modes only. It never opens an ERP origin or
database, and it does not alter an existing release's tests or source guards.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = 'b76d4b04fbc308ee934cc5f1948403ca90c789c4'
TREE = 'c774c370813357964d7969ef4bf4412e40109a0c'
WORKFLOW = '.github/workflows/k38-data-safety.yml'
EDITABLE = {
    'assets/js/erp-store.js', 'assets/js/cloud-sync.js',
    'assets/js/settings.js',
    'assets/js/commission-history-audit.js', 'assets/js/employee-shell.js',
    'index.html',
}
PROTECTED_FUNCTIONS = (
    'loadState', 'taxValues', 'saveInvoice', 'saveCommission',
    'addReceipt', 'addReceiptUnlocked', 'deleteReceipt',
    'deleteReceiptUnlocked', 'addRetentionReceipt',
    'addSalaryPayment', 'addProjectCommissionSettlement',
    'commissionPolicyBuildAgreement', 'commissionPolicyValidateSnapshot',
    'commissionCorrectionTax',
)


def git(*args: str) -> bytes:
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob(value: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(value)).encode() + b'\0' + value).hexdigest()


def function_section(source: str, name: str) -> str:
    start = re.search(r'^  (?:async )?function ' + re.escape(name) + r'\(', source, re.M)
    assert start, 'Missing protected function: ' + name
    following = re.search(r'^  (?:async )?function \w+\(', source[start.end():], re.M)
    assert following, 'Missing function boundary: ' + name
    return source[start.start():start.end() + following.start()]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--git-base', default=BASE)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    assert git('rev-parse', args.git_base + '^{tree}').decode().strip() == TREE, 'Unexpected baseline tree'
    entries = {}
    for raw in git('ls-tree', '-rz', args.git_base).split(b'\0'):
        if raw:
            metadata, filename = raw.split(b'\t', 1)
            mode, kind, sha = metadata.decode().split()
            assert kind == 'blob' and mode in ('100644', '100755')
            entries[filename.decode()] = (mode, sha)
    assert len(entries) == 284, 'Unexpected accepted source inventory'
    checks, changed = [], []
    for name, (mode, sha) in sorted(entries.items()):
        path = ROOT / name
        assert path.is_file() and not path.is_symlink(), 'Missing or redirected source: ' + name
        actual_mode = '100755' if path.stat().st_mode & 0o111 else '100644'
        assert actual_mode == mode, 'Source mode changed: ' + name
        actual = blob(path.read_bytes())
        if actual != sha:
            assert name in EDITABLE, 'Unrelated released source or historical test changed: ' + name
            changed.append(name)
        checks.append({'path': name, 'unchanged': actual == sha, 'baselineBlob': sha, 'candidateBlob': actual})
    additions = []
    for path in ROOT.rglob('*'):
        relative = path.relative_to(ROOT)
        if '.git' in relative.parts or '__pycache__' in relative.parts:
            continue
        assert not path.is_symlink(), 'Unexpected symbolic link: ' + str(relative)
        name = relative.as_posix()
        if not path.is_file() or name in entries:
            continue
        assert name.startswith('.k38-tests/') or name == WORKFLOW, 'Unrelated new file: ' + name
        assert path.suffix in ('.py', '.js', '.cjs', '.md', '.yml'), 'Generated or unreviewed artifact in source tree: ' + name
        additions.append(name)
    old_store = git('show', args.git_base + ':assets/js/erp-store.js').decode()
    new_store = (ROOT / 'assets/js/erp-store.js').read_text()
    for name in PROTECTED_FUNCTIONS:
        assert function_section(old_store, name) == function_section(new_store, name), 'Protected historical/financial behavior changed: ' + name
    old_index = git('show', args.git_base + ':index.html').decode()
    new_index = (ROOT / 'index.html').read_text()
    for name in EDITABLE - {'index.html'}:
        pattern = re.escape(name) + r'\?v=[^"\s]+'
        old_index = re.sub(pattern, name, old_index)
        new_index = re.sub(pattern, name, new_index)
    assert old_index == new_index, 'Page shell changed beyond source cache query parameters'
    workflow = (ROOT / WORKFLOW).read_text()
    assert 'branches: [codex/k38-data-safety-20261202]' in workflow
    assert 'contents: read' in workflow
    for token in ('pages: write', 'id-token: write', 'deploy-pages', 'upload-pages-artifact', '${{ secrets.', 'environment:'):
        assert token not in workflow, 'Candidate workflow requests production/deployment access: ' + token
    report = {
        'schema': 'kushe-k38-source-scope-v1', 'status': 'PASS',
        'baselineCommit': BASE, 'baselineTree': TREE,
        'headCommit': git('rev-parse', 'HEAD').decode().strip(),
        'originalFiles': len(entries), 'unchangedOriginalFiles': len(entries) - len(changed),
        'changed': sorted(changed), 'added': sorted(additions),
        'protectedFunctionsUnchanged': list(PROTECTED_FUNCTIONS),
        'historicalTestsUnchanged': True, 'backendAndSchemaUnchanged': True,
        'formalDeploymentWorkflowUnchanged': True,
        'productionBusinessDataAccessed': False, 'checks': checks,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: value for key, value in report.items() if key != 'checks'}, ensure_ascii=False))


if __name__ == '__main__':
    main()
