"""Verify the K35 candidate only adds screen styles to the official entry point."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '4ab01f819b3d84b6cf478ed46e29c5a638b394b9'
STYLES = ('enterprise-shell-k35.css', 'enterprise-modules-k35.css')


def blob(data: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def screen_only_css(text: str, path: str) -> None:
    """All top-level rules must be screen media groups; reject external resources."""
    clean = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    assert not re.search(r'@import\b|url\s*\(', clean, re.I), f'{path}: external CSS resources'
    assert not re.search(r'\bdisplay\s*:\s*none\b|\bvisibility\s*:\s*hidden\b', clean, re.I), f'{path}: hiding existing UI'
    depth = 0
    start = 0
    quote = None
    escaped = False
    groups = 0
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
                assert re.fullmatch(r'@media\s+screen(?:\s+and\s+.+)?', header, flags=re.S), f'{path}: non-screen rule {header[:100]}'
                groups += 1
            depth += 1
        elif char == '}':
            depth -= 1
            assert depth >= 0, f'{path}: unmatched close brace'
            if depth == 0:
                start = offset + 1
    assert depth == 0 and quote is None and groups and not clean[start:].strip(), f'{path}: incomplete CSS'


def run(git_base: str | None = None) -> dict:
    baseline = json.loads((ROOT / '.p41-k35-tests/BASELINE.json').read_text())
    assert baseline['base'] == BASE
    files = baseline['files']
    assert len(files) == 260 and len({x['path'] for x in files}) == 260
    index = (ROOT / 'index.html').read_bytes()
    original_index = index
    for filename in STYLES:
        tag = f'  <link rel="stylesheet" href="assets/css/{filename}?v=k35-1">\n'.encode()
        assert index.count(tag) == 1, f'{filename}: missing/duplicated stylesheet link'
        original_index = original_index.replace(tag, b'')
        screen_only_css((ROOT / 'assets/css' / filename).read_text(), filename)
    unchanged = []
    for item in files:
        path = ROOT / item['path']
        assert path.is_file(), f'Missing original file: {item["path"]}'
        data = original_index if item['path'] == 'index.html' else path.read_bytes()
        assert blob(data) == item['sha'], f'Protected source changed: {item["path"]}'
        unchanged.append(item['path'])
    if git_base:
        assert git_base == BASE
        subprocess.run(['git', 'merge-base', '--is-ancestor', git_base, 'HEAD'], cwd=ROOT, check=True)
        subprocess.run(['git', 'diff', '--check', git_base, 'HEAD'], cwd=ROOT, check=True)
        changed = subprocess.check_output(['git', 'diff', '--name-only', git_base, 'HEAD'], cwd=ROOT, text=True).splitlines()
        exact = {'index.html', *(f'assets/css/{x}' for x in STYLES), '.github/workflows/k35-enterprise-interface.yml'}
        assert all(x in exact or x.startswith('.p41-k35-tests/') for x in changed), changed
        original_tree = subprocess.check_output(['git', 'ls-tree', '-r', git_base], cwd=ROOT, text=True)
        actual = {line.split('\t', 1)[1]: line.split()[2] for line in original_tree.splitlines()}
        assert actual == {x['path']: x['sha'] for x in files}, 'Baseline differs from official Git tree'
    return {
        'status': 'PASS', 'base': BASE, 'originalFilesVerified': len(unchanged),
        'unchangedJavaScriptFiles': sum(x.endswith('.js') for x in unchanged),
        'unchangedOriginalStylesheets': sum(x.endswith('.css') for x in unchanged),
        'entryPointChange': 'Two screen-only CSS links; all original markup and scripts preserved',
        'productionDataAccess': 'none', 'newScreenStylesheets': list(STYLES)
    }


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
