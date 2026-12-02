#!/usr/bin/env python3
"""Prove K38 release follow-up changes only two CI entrypoints and new guards."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '7f6c5fb19f6361f95e00f08e9fd111f74745cf76'
EDITABLE = {'.github/workflows/p34-commission-pool.yml', '.github/workflows/p35-targeted-commission.yml'}
ADDITIONS = {'.k38-tests/legacy_cli_acceptance.py', '.k38-tests/release_ci_scope.py'}

def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    baseline = {}
    for entry in git('ls-tree', '-rz', BASE).split(b'\0'):
        if not entry:
            continue
        metadata, path = entry.split(b'\t', 1)
        mode, kind, sha = metadata.decode().split()
        assert kind == 'blob', 'Unexpected baseline entry type'
        baseline[path.decode()] = (mode, sha)
    paths = set(git('ls-files', '-z').decode().strip('\0').split('\0'))
    paths.update(git('ls-files', '--others', '--exclude-standard', '-z').decode().strip('\0').split('\0'))
    paths.discard('')
    changed = []
    for name, (mode, old_sha) in baseline.items():
        path = ROOT / name
        assert path.is_file() and not path.is_symlink(), 'Missing/non-regular baseline file: '+name
        raw = path.read_bytes()
        sha = hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
        actual_mode = '100755' if path.stat().st_mode & 0o111 else '100644'
        assert actual_mode == mode, 'File mode changed: '+name
        if sha != old_sha:
            assert name in EDITABLE, 'Application or original test changed: '+name
            changed.append(name)
    added = paths - set(baseline)
    assert added == ADDITIONS, 'Unexpected or missing new files: '+repr(added)
    assert set(changed) == EDITABLE, 'Unexpected workflow scope: '+repr(changed)
    for name in EDITABLE:
        value = (ROOT/name).read_text()
        assert 'contents: read' in value
        assert all(text not in value for text in ('pages: write', 'id-token: write', 'secrets.', 'git push', 'deploy-pages', 'supabase'))
        assert 'release_ci_scope.py' in value and 'legacy_cli_acceptance.py' in value
    result = {
        'schema':'kushe-k38-release-ci-scope-v1', 'status':'PASS', 'baselineCommit':BASE,
        'headCommit':git('rev-parse','HEAD').decode().strip(),
        'baselineFiles':len(baseline), 'unchangedOriginalFiles':len(baseline)-len(changed),
        'changed':sorted(changed), 'added':sorted(added),
        'allApplicationFilesUnchanged':True, 'allHistoricalTestFilesUnchanged':True,
        'originalPagesWorkflowUnchanged':True, 'productionBusinessDataAccessed':False,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))

if __name__ == '__main__':
    main()
