#!/usr/bin/env python3
"""PG17 *parse-only* check of immutable K64-F3.19 review SQL.
No SQL, migrations, Supabase clients, or external credentials are used.
"""
from __future__ import annotations
import hashlib, json
from pathlib import Path

SQL_FILE=Path(__file__).with_name('K64_F319_REVIEW_ONLY_company_contact.sql')
EXPECTED_SHA='30116b9d59ee2b2d4f8df50274fd24fc1c0f3929190044956e6e1136195353ee'
EXPECTED_PG_MAJOR=17
EXPECTED_FUNCTIONS=4


def main():
    import pglast
    major=int(pglast.get_postgresql_version()[0])
    version=pglast.__version__.removeprefix('v')
    if major!=EXPECTED_PG_MAJOR or not version.startswith('7.'):
        raise RuntimeError('PG17_PGLAST_PARSER_VERSION_MISMATCH')
    pl_parser=getattr(pglast,'parse_plpgsql',None)
    if not callable(pl_parser): raise RuntimeError('PG17_PLPGSQL_PARSER_MISSING')
    data=SQL_FILE.read_bytes()
    if hashlib.sha256(data).hexdigest()!=EXPECTED_SHA:
        raise RuntimeError('K64F319_SQL_SHA_MISMATCH')
    source=data.decode('utf-8',errors='strict')
    ast=pglast.parse_sql(source)
    kinds=[type(stmt.stmt).__name__ for stmt in ast]
    if len(kinds)<12 or kinds[:2]!=['TransactionStmt','DoStmt'] or kinds[-1]!='TransactionStmt':
        raise RuntimeError('REVIEW_ONLY_AST_ENVELOPE_FAILED')
    if 'K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION' not in source:
        raise RuntimeError('MISSING_BLOCKING_EXCEPTION')
    funcs=[stmt for stmt in ast if type(stmt.stmt).__name__=='CreateFunctionStmt']
    if len(funcs)!=EXPECTED_FUNCTIONS:
        raise RuntimeError(f'FUNCTION_COUNT_WRONG:{len(funcs)}')
    for node in funcs:
        pos,length=node.stmt_location,node.stmt_len
        if not isinstance(pos,int) or not isinstance(length,int) or pos<0 or length<=0:
            raise RuntimeError('INVALID_FUNCTION_BYTE_OFFSET')
        fragment=data[pos:pos+length].decode('utf-8',errors='strict')
        pl_parser(fragment)
    print(json.dumps({'stage':'K64-F3.19','result':'PASS_PG17_GRAMMAR_ONLY',
                      'parser':'pglast '+pglast.__version__,'pg_major':major,
                      'sql_statements':len(ast),'plpgsql_functions_parsed':len(funcs),
                      'sql_executed':0,'supabase_connected':False,'f4_gate':'NO_GO'},ensure_ascii=False))

if __name__=='__main__':main()
