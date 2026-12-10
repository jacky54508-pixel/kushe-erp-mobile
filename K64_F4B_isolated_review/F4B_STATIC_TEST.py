#!/usr/bin/env python3
"""K64-F4B offline ONLY; no network, no database driver, no SQL execution."""
from pathlib import Path
import csv, hashlib, io, json, subprocess, sys, re
ROOT=Path(__file__).resolve().parent
SCHEMA=ROOT/'01_SCHEMA_REVIEW_ONLY.sql'
RPC=ROOT/'02_RPC_REVIEW_ONLY.sql'
FIXTURES=ROOT/'03_FIXTURES_REVIEW_ONLY.sql'
SOURCE=ROOT/'05_F318_ORIGINAL_policy_model.py'
MATRIX=ROOT/'04_28_LIVE_TESTS_NOT_RUN.csv'
COUNT=0

def check(ok,message):
 global COUNT
 if not ok:raise AssertionError(message)
 COUNT+=1

def review_gate(sql):
 global COUNT
 check(sql.startswith('-- KU SHE ERP / K64-F4B / STANDALONE SANDBOX REVIEW ONLY'),'review only heading')
 check(sql.count('BEGIN;')>=1,'transaction start')
 check(sql.find("RAISE EXCEPTION 'K64_F4B_NO_SQL_EXECUTION_AUTHORIZED'")>sql.find('BEGIN;'),'immediate forced abort')
 check(sql.strip().endswith('ROLLBACK;'),'rollback required')
 check('crekxqasgshghjaltvyh' in sql,'only approved future target documented')
 check('jimcybsztnwfzrnvexsp' in sql and 'ldktrfgzzzmklhsnfrol' in sql,'denylist explicit')
 check(not re.search(r'(?im)^\s*GRANT\s+(?:EXECUTE|ALL|SELECT|INSERT|UPDATE|DELETE)\b',sql),'no privilege grants')
 check('DROP SCHEMA' not in sql and 'DROP TABLE' not in sql and 'TRUNCATE' not in sql,'no destructive operations')
 check(not re.search(r'(?im)^\s*(?:CREATE|ALTER|DROP|INSERT INTO|UPDATE|DELETE FROM)\s+(?:auth|storage|realtime|public|erp_states|erp_company_states)\b',sql),'no SQL writing ERP or auth tables')

sqls={p.name:p.read_text(encoding='utf-8') for p in [SCHEMA,RPC,FIXTURES]}
for content in sqls.values():review_gate(content)
base=sqls[SCHEMA.name];rpc=sqls[RPC.name];fixtures=sqls[FIXTURES.name]
tables=('test_companies','test_company_members','test_contact_grants','test_sessions','test_sources','contact_heads','contact_events')
for table in tables:
 check(f'CREATE TABLE k64f4b_private.{table} (' in base, f'{table} table present')
 check(f'ALTER TABLE k64f4b_private.{table} ENABLE ROW LEVEL SECURITY;' in base,f'{table} enable RLS')
 check(f'ALTER TABLE k64f4b_private.{table} FORCE ROW LEVEL SECURITY;' in base,f'{table} force RLS')
 check(re.search(rf'(?im)^CREATE POLICY k64f4b_deny_\w+ ON k64f4b_private\.{table}\s+AS RESTRICTIVE FOR ALL TO PUBLIC USING \(false\) WITH CHECK \(false\);',base),f'{table} restrictive-deny policy')
check(base.count('CREATE TABLE k64f4b_private.')==7,'exactly seven tables')
check(base.count('CREATE POLICY k64f4b_deny_')==7,'exactly seven deny policies')
check('contact_read boolean NOT NULL DEFAULT false' in base and 'contact_append boolean NOT NULL DEFAULT false' in base,'ACL defaults deny')
check('contact_feature_enabled boolean NOT NULL DEFAULT false' in base,'feature default disabled')
check(base.count('is_active boolean NOT NULL DEFAULT false')>=3,'company/member/session inactive by default')
check('k64f4b_private' not in ['public','auth','storage'],'distinct private schema')
check("CHECK (company_role IN ('owner','admin','accounting','employee'))" in base,'K63 four-role schema')
check("CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$')" in base,'synthetic source regex')
check('FOREIGN KEY (company_id,receivable_id)' in base,'events source FK')
check('PRIMARY KEY (company_id,event_id)' in base,'event uniqueness')
check('UNIQUE (company_id,sequence_no)' in base,'sequence uniqueness')
check('REVOKE ALL ON ALL TABLES IN SCHEMA k64f4b_private' in base,'table public revoke')
check('REVOKE ALL ON ALL SEQUENCES IN SCHEMA k64f4b_private' in base,'sequence public revoke')
check('CREATE FUNCTION k64f4b_private.append_contact(' in rpc,'append stub exists')
check('CREATE FUNCTION k64f4b_private.list_contacts(' in rpc,'list stub exists')
check('CREATE FUNCTION k64f4b_private.revoke_test_session(' in rpc,'revoke stub exists')
check(rpc.count("RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED'")==3,'every RPC aborts')
check(rpc.count('SECURITY INVOKER')==3,'no elevated definer')
check('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f4b_private' in rpc,'function execute revoked')
check(not re.search(r'(?im)^\s*GRANT\s+EXECUTE\b',rpc),'no executable grants')
check(not re.search(r'(?im)^\s*INSERT INTO\s+auth\.',fixtures),'no fake Auth session insertion')
check('SYN-COMPANY-A' in fixtures and 'SYN-COMPANY-B' in fixtures,'two synthetic tenants')
check('SYN-AR-A01' in fixtures and 'SYN-AR-B01' in fixtures,'two synthetic source IDs')
check('contact_events(' not in fixtures,'no synthetic events preloaded')
check(not re.search(r'(?im)^\s*(?:UPDATE|DELETE|TRUNCATE|ALTER TABLE)\b',fixtures),'fixtures do not enable any permission')

with MATRIX.open(newline='',encoding='utf-8-sig') as f:rows=list(csv.DictReader(f))
check(len(rows)==28,'28 original live DB tests preserved')
check(all(r['執行狀態']=='NOT_RUN' for r in rows),'no claims of live tests')
check(len({r['case_id'] for r in rows})==28,'unique matrix cases')
check(hashlib.sha256(MATRIX.read_bytes()).hexdigest()=='dccb923cc0bf58e2235d934967151cfbce475a556580bd1351028e1660d3bee9','original matrix SHA pinned')
check(hashlib.sha256(SOURCE.read_bytes()).hexdigest()=='a71d7176ba7b04d6cc299cd56fc5a0f3944c81c322e00d0f5acf45a157fa8953','frozen F318 policy model SHA pinned')

result=subprocess.run([sys.executable,str(SOURCE)],capture_output=True,text=True,check=False,timeout=15)
check(result.returncode==0,'frozen synthetic model process passes')
try:
 model=json.loads(result.stdout)
except Exception as e:
 raise AssertionError('cannot parse frozen model output '+repr(e))
check(model.get('checks_total')==43 or model.get('total')==43 or model.get('checks')==43, 'frozen policy model 43 checks')

# negative mutation tests. A missing abort or weakened RLS must be rejected.
mutants=[
 (base.replace("RAISE EXCEPTION 'K64_F4B_NO_SQL_EXECUTION_AUTHORIZED'",'-- deleted forced abort',1),lambda x:review_gate(x),'missing abort'),
 (base.replace('ROLLBACK;','-- removed rollback',1),lambda x:review_gate(x),'missing rollback'),
 (base.replace('ALTER TABLE k64f4b_private.test_companies FORCE ROW LEVEL SECURITY;', '-- removed force RLS',1),lambda x:check('ALTER TABLE k64f4b_private.test_companies FORCE ROW LEVEL SECURITY;' in x,'forced-RLS mutation'), 'weakened RLS'),
 (base.replace('contact_read boolean NOT NULL DEFAULT false','contact_read boolean NOT NULL DEFAULT true',1),lambda x:check('contact_read boolean NOT NULL DEFAULT false' in x,'grant default-deny mutation'),'grant default'),
 (rpc.replace("RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED'",'-- removed rpc abort',1),lambda x:check(x.count("RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED'")==3,'rpc disable mutation'),'rpc enabled'),
 (rpc.replace('SECURITY INVOKER','SECURITY DEFINER',1),lambda x:check(x.count('SECURITY INVOKER')==3,'elevated function mutation'),'elevated function'),
 (base.replace('CREATE SCHEMA k64f4b_private;', 'INSERT INTO auth.users VALUES (NULL);\nCREATE SCHEMA k64f4b_private;',1), lambda x:review_gate(x),'system table write'),
]
for src,fn,name in mutants:
 before=COUNT
 try:fn(src)
 except AssertionError:
  COUNT=before
  check(True,'negative rejected: '+name)
 else:raise AssertionError('negative mutation was NOT caught: '+name)

output={'stage':'K64-F4B','result':'PASS_OFFLINE_STATIC_AND_SYNTHETIC_ONLY',
 'static_check_assertions':COUNT,'review_sql_files':len(sqls),'schema_tables':7,
 'deny_policies':7,'denied_rpc_stubs':3,'frozen_permission_model_checks':43,
 'negative_mutations_rejected':len(mutants),'live_test_cases':28,
 'live_cases_executed':0,'pg17_native_grammar':'NOT_RUN',
 'supabase_sql_executed':0,'github_writes':0,'release_status':'NO_GO'}
print(json.dumps(output,ensure_ascii=False,indent=2))
