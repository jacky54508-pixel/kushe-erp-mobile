#!/usr/bin/env python3
"""PG17/pglast AST and PLpgSQL *parse only*. No SQL execution or DB connection."""
from pathlib import Path
import hashlib, json

ROOT=Path(__file__).resolve().parent

def main():
    import pglast
    if int(pglast.get_postgresql_version()[0])!=17 or not pglast.__version__.removeprefix('v').startswith('7.'):
        raise ValueError('K64_F4B2_PG17_NATIVE_VERSION_INCORRECT')
    if not callable(getattr(pglast,'parse_plpgsql',None)):
        raise ValueError('K64_F4B2_PLPGSQL_PARSER_UNAVAILABLE')
    manifest=json.loads((ROOT/'SHA256_MANIFEST.json').read_text('utf-8'))
    entries={x['path']:x for x in manifest['files']}
    names=[
      '00_PREFLIGHT_CATALOG_SELECT_ONLY.sql',
      '01_BOOTSTRAP_DENY_ALL.sql',
      '02_RPC_STUBS_DENIED.sql',
      '03_DISABLED_SYNTHETIC_FIXTURES.sql',
      '04_VERIFY_CATALOG_SELECT_ONLY.sql']
    files={}
    for name in names:
        expected=entries.get(name)
        if expected is None:raise ValueError('MISSING_PINNED_SQL:'+name)
        raw=(ROOT/name).read_bytes()
        if hashlib.sha256(raw).hexdigest()!=expected['sha256'] or len(raw)!=expected['size_bytes']:
            raise ValueError('IMMUTABLE_SQL_CHANGED:'+name)
        sql=raw.decode('utf-8','strict')
        stmts=pglast.parse_sql(sql)
        kinds=[type(stmt.stmt).__name__ for stmt in stmts]
        if name in ('00_PREFLIGHT_CATALOG_SELECT_ONLY.sql','04_VERIFY_CATALOG_SELECT_ONLY.sql'):
            if kinds!=['SelectStmt']:raise ValueError('NOT_READ_ONLY_QUERY:'+name)
        else:
            if not kinds or kinds[0]!='TransactionStmt' or kinds[-1]!='TransactionStmt':
                raise ValueError('TRANSACTION_ENVELOPE_MISSING:'+name)
        functions=[node for node in stmts if type(node.stmt).__name__=='CreateFunctionStmt']
        expected_fn={'01_BOOTSTRAP_DENY_ALL.sql':1,'02_RPC_STUBS_DENIED.sql':3}.get(name,0)
        if len(functions)!=expected_fn:raise ValueError('FUNCTION_COUNT_MISMATCH:'+name)
        for node in functions:
            start=node.stmt_location
            length=node.stmt_len
            if not isinstance(start,int) or not isinstance(length,int) or start<0 or length<=0:
                raise ValueError('INVALID_SQL_BYTE_RANGE')
            pglast.parse_plpgsql(raw[start:start+length].decode('utf-8','strict'))
        files[name]={'statements':len(stmts),'functions_plpgsql_parsed':len(functions),'sql_ast':'PASS'}
    print(json.dumps({'result':'PASS_GRAMMAR_ONLY','parser':pglast.__version__,
         'pg_major':17,'files':files,'sql_executions':0,'db_connections':0,
         'no_go':'K64_F4_NO_GO'},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
