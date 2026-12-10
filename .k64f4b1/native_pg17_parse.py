#!/usr/bin/env python3
"""K64-F4B.1 PG17 grammar-only gate. NEVER connects to PostgreSQL or executes SQL."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / 'K64_F4B_isolated_review'
MANIFEST_SHA = '38dd3e012b0fe0c64139dc1a86fc2633736569f990d029ace32af26aeea15f96'
EXPECTED = {
    '01_SCHEMA_REVIEW_ONLY.sql': {'functions': 0, 'tables': 7, 'policies': 7},
    '02_RPC_REVIEW_ONLY.sql': {'functions': 3, 'tables': 0, 'policies': 0},
    '03_FIXTURES_REVIEW_ONLY.sql': {'functions': 0, 'tables': 0, 'policies': 0},
}
ABORT = "RAISE EXCEPTION 'K64_F4B_NO_SQL_EXECUTION_AUTHORIZED'"


def require(condition: bool, reason: str):
    if not condition:
        raise RuntimeError('K64_F4B1_NO_GO:' + reason)


def verify_review_hashes():
    manifest_bytes = (REVIEW / 'SHA256_MANIFEST.json').read_bytes()
    require(hashlib.sha256(manifest_bytes).hexdigest() == MANIFEST_SHA,
            'SOURCE_MANIFEST_MISMATCH')
    manifest = json.loads(manifest_bytes)
    require(manifest.get('stage') == 'K64-F4B' and
            manifest.get('target_project_future_only') == 'crekxqasgshghjaltvyh' and
            manifest.get('execution') == 'NEVER_EXECUTED', 'MANIFEST_SCOPE')
    expected = {
        '01_SCHEMA_REVIEW_ONLY.sql', '02_RPC_REVIEW_ONLY.sql',
        '03_FIXTURES_REVIEW_ONLY.sql', '04_28_LIVE_TESTS_NOT_RUN.csv',
        '05_F318_ORIGINAL_policy_model.py', '06_ROLLBACK_AND_AUDIT_PLAN.md',
        'F4B_STATIC_TEST.py', 'F4B_TEST_RESULT.json',
        'K64_F4B_審查結果及下一階段准入.md', 'README.md'
    }
    records = manifest.get('files')
    require(isinstance(records, list) and
            {r['name'] for r in records} == expected and
            len(records) == len(expected), 'MANIFEST_FILE_SCOPE')
    for record in records:
        data = (REVIEW / record['name']).read_bytes()
        require(len(data) == record['size_bytes'] and
                hashlib.sha256(data).hexdigest() == record['sha256'],
                'FILE_SHA:' + record['name'])
    return {r['name']: r['sha256'] for r in records}


def main():
    pinned = verify_review_hashes()
    import pglast
    require(int(pglast.get_postgresql_version()[0]) == 17 and
            str(pglast.__version__).removeprefix('v') == '7.25', 'PG17_VERSION')
    require(callable(getattr(pglast, 'parse_plpgsql', None)), 'PLPGSQL_PARSER_MISSING')

    result = {'phase': 'K64-F4B.1', 'pg_major': 17,
              'parser': 'pglast ' + pglast.__version__, 'sql_executed': 0,
              'database_connected': False, 'release_gate': 'NO_GO', 'files': {}}
    for name, checks in EXPECTED.items():
        raw = (REVIEW / name).read_bytes()
        text = raw.decode('utf-8', errors='strict')
        require(text.startswith('-- KU SHE ERP / K64-F4B / STANDALONE SANDBOX REVIEW ONLY'),
                'REVIEW_HEADER:' + name)
        require(ABORT in text and text.rstrip().endswith('ROLLBACK;'),
                'FORCED_ABORT_OR_ROLLBACK_MISSING:' + name)
        ast = pglast.parse_sql(text)
        kinds = [type(stmt.stmt).__name__ for stmt in ast]
        require(len(ast) > 2 and kinds[:2] == ['TransactionStmt', 'DoStmt'] and
                kinds[-1] == 'TransactionStmt', 'FAIL_CLOSED_AST_ENVELOPE:' + name)
        functions = [node for node in ast if type(node.stmt).__name__ == 'CreateFunctionStmt']
        policies = [node for node in ast if type(node.stmt).__name__ == 'CreatePolicyStmt']
        tables = [node for node in ast if type(node.stmt).__name__ == 'CreateStmt']
        require(len(functions) == checks['functions'] and
                len(policies) == checks['policies'] and
                len(tables) == checks['tables'], 'AST_OBJECT_COUNT:' + name)
        if name == '02_RPC_REVIEW_ONLY.sql':
            require(text.count("RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED'") == 3 and
                    text.count('SECURITY INVOKER') == 3, 'DENIED_RPC_STUBS_CHANGED')
        for f in functions:
            offset, length = f.stmt_location, f.stmt_len
            require(isinstance(offset, int) and isinstance(length, int) and
                    offset >= 0 and length > 0, 'INVALID_FUNCTION_BYTE_RANGE')
            fragment = raw[offset:offset+length].decode('utf-8', errors='strict')
            pglast.parse_plpgsql(fragment)
        result['files'][name] = {'sha256': pinned[name],
                                  'sql_ast': 'PASS',
                                  'statements': len(ast),
                                  'plpgsql_functions_parsed': len(functions),
                                  'policy_count': len(policies),
                                  'table_count': len(tables)}
    print(json.dumps(result, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
