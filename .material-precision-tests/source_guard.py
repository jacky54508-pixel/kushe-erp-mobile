#!/usr/bin/env python3
"""Bound the quantity fix to accepted K40 source, without opening any ERP data."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
MAIN = 'e9f27066efd6df27e4e48f485a8706ef08dd186c'
TREE = '1a17b8fabbcf9a5286b71863e7a6f6455cf789ea'
PRODUCT = {'assets/js/erp-store.js', 'assets/js/projects.js',
           'assets/js/materials.js', 'index.html'}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def mask_functions(text, names):
    starts = list(re.finditer(r'^  (?:async )?function ([A-Za-z0-9_$]+)\(', text, re.M))
    found = {m.group(1) for m in starts}
    assert names <= found, sorted(names - found)
    spans = []
    for i, match in enumerate(starts):
        if match.group(1) in names:
            end = starts[i + 1].start() if i + 1 < len(starts) else len(text)
            spans.append((match.start(), end, '\n<QUANTITY_FUNCTION:' + match.group(1) + '>\n'))
    for start, end, replacement in reversed(spans):
        text = text[:start] + replacement + text[end:]
    return text


def quantity_attributes(text):
    pattern = r'(name="(?:quantity|purchaseQuantity|openingStock)" type="number" min=")(?:0|0\.01)(" step=")(?:any|0\.01)(")'
    return re.subn(pattern, r'\g<1>QUANTITY_MIN\g<2>QUANTITY_STEP\g<3>', text)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base-ref', default=MAIN)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    rows = []

    def check(name, passed, details=None):
        rows.append({'name': name, 'passed': bool(passed), **({'details': details} if details is not None else {})})

    check('base source tree is the exact accepted K40 tree', git('rev-parse', args.base_ref + '^{tree}').decode().strip() == TREE)
    entries = [row.split('\t', 1) for row in git('ls-tree', '-r', args.base_ref).decode().splitlines()]
    changed = []
    for metadata, path in entries:
        mode, kind, sha = metadata.split()
        p = ROOT / path
        check('original path remains a regular file: ' + path, kind == 'blob' and p.is_file() and not p.is_symlink())
        if not p.is_file():
            continue
        blob = git('hash-object', path).decode().strip()
        if blob != sha:
            changed.append(path)
    check('exactly the four approved product files differ', set(changed) == PRODUCT, changed)
    originals = {path for metadata, path in entries}
    tracked = set(git('ls-files').decode().splitlines())
    added = sorted(tracked - originals)
    check('added tracked paths are limited to isolated QA', all(path.startswith('.material-precision-tests/') or path == '.github/workflows/material-precision.yml' for path in added), added)

    def original(path):
        return git('show', args.base_ref + ':' + path).decode()

    old = original('assets/js/erp-store.js')
    new = (ROOT / 'assets/js/erp-store.js').read_text()
    begin = new.index('  // Material quantities keep the existing Number/JSON format.')
    end = new.index('  function materialInventorySummary(', begin)
    helpers = new[begin:end]
    check('new quantity helpers have no storage, transport or writer side effects',
          not any(word in helpers for word in ['localStorage', 'sessionStorage', 'indexedDB', 'fetch(', 'persist(', 'runStoreWriter(', '.stock=']))
    new = new[:begin] + new[end:]
    new = new.replace('  rawStore.materialUsageInventoryPreview=materialUsageInventoryPreview;\n', '')
    scoped = {'materialInventorySummary', 'setMaterialOpeningStock', 'addInventoryReceipt',
              'saveMaterial', 'saveMaterialUsage', 'deleteMaterialUsage'}
    check('all Store code outside the six inventory functions and pure helpers is byte-identical',
          mask_functions(old, scoped) == mask_functions(new, scoped))

    old, new = original('assets/js/projects.js'), (ROOT / 'assets/js/projects.js').read_text()
    pattern = r'(?<=,syncInventory=\(\)=>\{).*?(?=\} ,syncMaterial=\(\)=>)'
    old, old_count = re.subn(pattern, '<READ_ONLY_QUANTITY_PREVIEW>', old, flags=re.S)
    new, new_count = re.subn(pattern, '<READ_ONLY_QUANTITY_PREVIEW>', new, flags=re.S)
    old, old_attrs = quantity_attributes(old)
    new, new_attrs = quantity_attributes(new)
    check('project changes are only the quantity preview and one quantity input',
          old_count == new_count == 1 and old_attrs == new_attrs == 1 and old == new)

    old, old_count = quantity_attributes(original('assets/js/materials.js'))
    new, new_count = quantity_attributes((ROOT / 'assets/js/materials.js').read_text())
    check('material changes are only the four quantity input constraints', old_count == new_count == 4 and old == new)

    old, new = original('index.html'), (ROOT / 'index.html').read_text()
    for module in ['erp-store', 'materials', 'projects']:
        pattern = rf'assets/js/{module}\.js\?v=[^"<>]+'
        old, a = re.subn(pattern, f'assets/js/{module}.js?QUANTITY_CACHE', old)
        new, b = re.subn(pattern, f'assets/js/{module}.js?QUANTITY_CACHE', new)
        check('one existing script cache key updated: ' + module, a == b == 1)
    check('index markup and all other asset dependencies are unchanged', old == new)

    status = git('status', '--porcelain', '--untracked-files=all').decode().splitlines()
    untracked = [line[3:] for line in status if line.startswith('?? ')]
    check('untracked files are limited to isolated QA', all(path.startswith('.material-precision-tests/') or path == '.github/workflows/material-precision.yml' for path in untracked), untracked)
    hashes = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in sorted(PRODUCT)}
    report = {'schema': 'kushe-material-precision-source-v1', 'acceptedMain': MAIN,
              'acceptedTree': TREE, 'baseRefUsed': args.base_ref,
              'productionDataTouched': False, 'checks': rows,
              'productSha256': hashes, 'originalFileCount': len(entries),
              'unchangedOriginalFiles': len(entries) - len(changed),
              'passCount': sum(row['passed'] for row in rows),
              'failCount': sum(not row['passed'] for row in rows)}
    report['status'] = 'PASS' if report['failCount'] == 0 else 'FAIL'
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: report[key] for key in ['status', 'passCount', 'failCount', 'originalFileCount', 'unchangedOriginalFiles']}, ensure_ascii=False))
    for row in rows:
        if not row['passed']:
            print(json.dumps(row, ensure_ascii=False))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
