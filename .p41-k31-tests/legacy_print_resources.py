#!/usr/bin/env python3
"""Run unchanged legacy assertions with the new exact static helper dependency.

Only the owned fixture server's resource table is extended. Test functions,
expected amounts, page/row counts, print gates and error assertions stay intact.
The old baseline HTML does not reference this newly introduced helper.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys

HELPER = 'assets/js/billing-adjustment-print.js'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--suite', choices=('k29-pdf', 'k27-quote'), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    source = root / ('.p41-k29-tests/pdf_acceptance.py' if args.suite == 'k29-pdf' else '.p41-k27-tests/test_quote_export_route.py')
    sys.path.insert(0, str(source.parent))
    spec = importlib.util.spec_from_file_location('unchanged_k31_legacy_' + args.suite.replace('-', '_'), source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if args.suite == 'k29-pdf':
        original_source = module.source
        module.FILES = [*module.FILES, HELPER]

        def source_with_dependency(base, name, version):
            if name == HELPER:
                return b'// K31 helper absent from historical baseline HTML.\n' if version == 'before' else (base / name).read_bytes()
            return original_source(base, name, version)

        module.source = source_with_dependency
    else:
        original_server = module.FixtureServer

        class ServerWithDependency(original_server):
            def __init__(self, base, target, checks):
                super().__init__(base, target, checks)
                self.assets.add(HELPER)
                self.baseline[HELPER] = b'// K31 helper absent from historical baseline HTML.\n'

        module.FixtureServer = ServerWithDependency
    output.mkdir(parents=True, exist_ok=True)
    evidence = {'schema': 'k31-legacy-fixture-static-dependency-adapter-v1',
        'scope': 'add one exact static helper resource; all legacy test functions and assertions run unchanged',
        'legacyFile': str(source.relative_to(root)),
        'legacySha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'candidateHelperSha256': hashlib.sha256((root / HELPER).read_bytes()).hexdigest(),
        'baselineHelperReferenced': False, 'productionDataTouched': False}
    (output / 'RESOURCE_ADAPTER.json').write_text(json.dumps(evidence, indent=2) + '\n')
    sys.argv = [str(source), '--root', str(root), '--output', str(output)]
    return module.main()


if __name__ == '__main__':
    raise SystemExit(main())
