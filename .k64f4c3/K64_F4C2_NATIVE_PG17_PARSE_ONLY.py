#!/usr/bin/env python3
"""K64-F4C.2: immutable review-only PostgreSQL 17 SQL parser. NEVER calls a database.

Requires locally provisioned, separately authenticated pglast==7.25.
Refuses to parse when the required native parser is not available. This is not
an authorization to execute any SQL, access Supabase, or change GitHub.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import zipfile
from pathlib import Path

FILES=('01_PREBUILD_CATALOG_SELECT_ONLY.sql', '02_POSTBUILD_CATALOG_SELECT_ONLY.sql')
COUNTS={FILES[0]:10, FILES[1]:16}
EXPECTED_PACKAGE_SHA='da30d9a1692d0dd065d54edfe771edabfdcc85cd9ffd0f7d66c85b0a59c06cba'
EXPECTED_SQL_SHA={
 FILES[0]:'5bbe7879b5531f1e8b8ce2357d3ad91d26c5bcc25f8ed2b1831685d0a66b7bab',
 FILES[1]:'6c6cf3b41502249a5c34a683c170133d4e2424294ac6a7a19058d0e297d46910'
}
DANGEROUS_NODES={
 'InsertStmt','UpdateStmt','DeleteStmt','MergeStmt','CreateStmt','CreateTableAsStmt',
 'IntoClause','DropStmt','AlterTableStmt','GrantStmt','GrantRoleStmt','RevokeRoleStmt',
 'DoStmt','CallStmt','CopyStmt','TransactionStmt','VariableSetStmt','TruncateStmt',
 'LockStmt','VacuumStmt','RefreshMatViewStmt','IndexStmt','ReindexStmt',
 'CreateFunctionStmt','ExecuteStmt','ExplainStmt','PrepareStmt','DeallocateStmt',
 'CreateSchemaStmt','CreatePolicyStmt','AlterPolicyStmt','CreateTrigStmt',
}

def walk(x):
    if x is None or isinstance(x,(str,int,float,bool,bytes)):
        return
    if isinstance(x,(tuple,list)):
        for y in x: yield from walk(y)
        return
    name=type(x).__name__
    yield name, x
    for attr in getattr(type(x),'__slots__',()):
        if attr.startswith('_'):continue
        try: value=getattr(x,attr)
        except (AttributeError,TypeError):continue
        yield from walk(value)

def extract_original(path):
    blob=Path(path).read_bytes()
    digest=hashlib.sha256(blob).hexdigest()
    if digest!=EXPECTED_PACKAGE_SHA: raise ValueError('ORIGINAL_ZIP_SHA_MISMATCH:'+digest)
    with zipfile.ZipFile(path) as z:
        if z.testzip() is not None:raise ValueError('ZIP_CRC_FAIL')
        paths=[name for name in z.namelist() if name.endswith('SHA256_MANIFEST.json')]
        if len(paths)!=1:raise ValueError('ORIGINAL_MANIFEST_NOT_UNIQUE')
        root=paths[0].removesuffix('SHA256_MANIFEST.json')
        man=json.loads(z.read(paths[0]))
        if len(man.get('files',[]))!=11:raise ValueError('PINNED_MANIFEST_COUNT')
        for item in man['files']:
            data=z.read(root+item['path'])
            if len(data)!=item['size_bytes'] or hashlib.sha256(data).hexdigest()!=item['sha256']:
                raise ValueError('PINNED_SOURCE_MISMATCH:'+item['path'])
        sql={}
        for name in FILES:
            data=z.read(root+name)
            if hashlib.sha256(data).hexdigest()!=EXPECTED_SQL_SHA[name]:
                raise ValueError('SOURCE_SQL_SHA_MISMATCH:'+name)
            sql[name]=data.decode('utf-8','strict')
        return sql

def main():
    ap=argparse.ArgumentParser(description='Offline AST parse only; no DB connections')
    ap.add_argument('--source-zip',default='K64_F4C1_建置前後唯讀權限審核套件.zip')
    args=ap.parse_args()
    sql=extract_original(args.source_zip)
    try: import pglast
    except ImportError as e: raise SystemExit('BLOCKED: PG17 native parser pglast==7.25 unavailable; NOT_RUN') from e
    major=pglast.get_postgresql_version()[0]
    if int(major)!=17 or str(pglast.__version__).lstrip('v')!='7.25':
        raise ValueError('PARSER_VERSION_NOT_PINNED: '+str(pglast.__version__)+', PostgreSQL='+str(major))
    details=[]
    for name in FILES:
        stmt=pglast.parse_sql(sql[name])
        if len(stmt)!=COUNTS[name]: raise ValueError('STATEMENT_COUNT_MISMATCH:'+name)
        for index,entry in enumerate(stmt,1):
            if type(entry.stmt).__name__!='SelectStmt':
                raise ValueError('NON_SELECT_AST:'+name+':'+str(index))
            for node_name,node in walk(entry.stmt):
                if node_name in DANGEROUS_NODES:
                    raise ValueError('DANGEROUS_AST:'+name+':'+str(index)+':'+node_name)
                if node_name=='SelectStmt':
                    if getattr(node,'intoClause',None) is not None or getattr(node,'lockingClause',None):
                        raise ValueError('SIDE_EFFECT_SELECT:'+name+':'+str(index))
                    if getattr(node,'withClause',None) is not None:
                        raise ValueError('CTE_NOT_REVIEWED:'+name+':'+str(index))
                if node_name=='FuncCall':
                    parts=getattr(node,'funcname',()) or ()
                    names=[]
                    for p in parts:
                        names.append(str(getattr(p,'s','')).lower())
                    if any(x in {'pg_sleep','set_config','nextval','setval','pg_read_file',
                                 'pg_write_file','lo_import','lo_export','dblink',
                                 'pg_terminate_backend','pg_cancel_backend'} for x in names):
                        raise ValueError('SIDE_EFFECT_FUNCTION:'+name+':'+str(index))
        details.append({'file':name,'count':len(stmt),'sha256':EXPECTED_SQL_SHA[name],
                        'ast':'PASS_SELECT_ONLY'})
    print(json.dumps({'stage':'K64-F4C.2','result':'PASS_NATIVE_PG17_PARSE_ONLY',
          'parser_version':str(pglast.__version__),'postgres_major':17,
          'statements':sum(COUNTS.values()),'files':details,'sql_executions':0,
          'db_connections':0,'github_writes':0,'release_gate':'NO_GO'},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
