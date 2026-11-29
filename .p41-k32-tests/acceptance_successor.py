#!/usr/bin/env python3
"""Narrow, recorded K32 successor to frozen K31 formal browser/PDF suites."""
import argparse
import difflib
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import types

from acceptance_assertions import ASSERTION_ADAPTER, BASE, VERSION

PRIOR_PATH = '.p41-k31-formal-tests/successor_acceptance.py'


def load_successor(root):
    raw = (root / PRIOR_PATH).read_bytes()
    assert raw == subprocess.check_output(['git', '-C', str(root), 'show', BASE + ':' + PRIOR_PATH]), 'Historical K31 successor changed'
    original = raw.decode('utf-8')
    edits = [
        ('use expanded no-label and seal/date assertions while preserving all other formal requirements',
         'from formal_assertions import FORMAL_CSS, VERSION, check_formal_document, is_candidate',
         'from acceptance_assertions import FORMAL_CSS, VERSION, check_formal_document, is_candidate'),
        ('only current billing copies omit the company label; pinned historical comparison still requires it',
         "and text_key(document['publicNote']) in compact and '客戶簽章' in compact and '公司大小章' in compact)",
         "and text_key(document['publicNote']) in compact and '客戶簽章' in compact and ('公司大小章' in compact if version == 'before' else '公司大小章' not in compact))"),
    ]
    changed = original
    for reason, old, new in edits:
        assert changed.count(old) == 1, reason
        changed = changed.replace(old, new, 1)
    module = types.ModuleType('k32_frozen_formal_successor')
    module.__file__ = str(root / PRIOR_PATH)
    sys.modules[module.__name__] = module
    exec(compile(changed, module.__file__ + '::<K32-successor>', 'exec'), module.__dict__)
    module.EVIDENCE.update(schema='k32-explicit-seal-date-successor-v1', productionBase=BASE,
                          candidateVersion=VERSION, historicalFilesModified=False)
    module.EVIDENCE['k32SourceAdapters'] = [ASSERTION_ADAPTER, {
        'path': PRIOR_PATH, 'baseCommit': BASE, 'sha256': hashlib.sha256(raw).hexdigest(),
        'derivedSha256': hashlib.sha256(changed.encode()).hexdigest(),
        'authorizedChanges': [reason for reason, _, _ in edits],
        'diff': ''.join(difflib.unified_diff(original.splitlines(keepends=True), changed.splitlines(keepends=True),
                                          fromfile=PRIOR_PATH, tofile=PRIOR_PATH + ' (K32 successor)')),
    }]
    old_loader = module.load_derived

    def load_derived(base, relative, name, edits=()):
        additions = []
        if relative == '.p41-k29-tests/pdf_acceptance.py':
            old = "        report.check(name + ': full public note and both signature labels remain in the PDF', text_key(data['document']['note']) in compact_text and '客戶簽章' in compact_text and '公司大小章' in compact_text)"
            new = "        report.check(name + ': full public note and customer signature remain with requested company label state', text_key(data['document']['note']) in compact_text and '客戶簽章' in compact_text and ('公司大小章' in compact_text if version == 'before' else '公司大小章' not in compact_text))"
            additions.append(('current dense PDF removes only the requested company label; all original note and client signature checks remain', old, new))
        return old_loader(base, relative, name, [*edits, *additions])

    module.load_derived = load_derived
    return module


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--suite', choices=('adjusted', 'dense', 'quotations', 'assets'), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    module = load_successor(root)
    try:
        if args.suite == 'assets':
            return module.asset_independence(root, output)
        suite = getattr(module, args.suite)(root)
        sys.argv = [str(suite.__file__), '--root', str(root), '--output', str(output)]
        return suite.main() or 0
    finally:
        (output / 'PRESENTATION_SUCCESSOR.json').write_text(json.dumps(module.EVIDENCE, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    raise SystemExit(main())
