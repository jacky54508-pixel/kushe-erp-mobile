#!/usr/bin/env python3
"""F3.15 zero-I/O-to-services synthetic protocol and source-contract tests.
Runs ONLY against local review files. No network, SQL driver or credentials.
"""
from __future__ import annotations
import copy, hashlib, json, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SQL = (HERE / 'K64_F315_REVIEW_ONLY_trusted_rpc.sql').read_text('utf-8')
LEGACY = (HERE / 'K64_F34_REVIEW_ONLY_candidate.sql').read_text('utf-8')
COUNT = 0

def check(cond, message):
    global COUNT
    if not cond:
        raise AssertionError(message)
    COUNT += 1

def source_check(src):
    # Inspect executable SQL, not comments: a commented-out REVOKE must fail.
    original = src
    src = "\n".join(line.split("--", 1)[0] for line in src.splitlines())
    block_pos = src.find("RAISE EXCEPTION 'K64_F315_REVIEW_ONLY_NO_SQL_AUTHORIZATION'")
    def_pos = src.find('CREATE FUNCTION public.k64_f315_append_contact(')
    check(0 <= src.find('BEGIN;') < block_pos < def_pos, 'fail-closed abort precedes public function')
    check(src.rstrip().endswith('ROLLBACK;'), 'trailing rollback present')
    check('crekxqasgshghjaltvyh' in original and 'jimcybsztnwfzrnvexsp' in original and 'ldktrfgzzzmklhsnfrol' in original,'sandbox and protected refs documented')
    for endpoint in ['append_contact', 'list_contacts']:
        m=re.search(r'CREATE FUNCTION public\.k64_f315_'+endpoint+r'\s*\((.*?)\)\s*RETURNS',src,re.S)
        check(m is not None,'present '+endpoint)
        sig=m.group(1).lower()
        check('actor_uid' not in sig and 'session_id' not in sig and 'created_by' not in sig,'trusted signature '+endpoint)
        body=re.search(r'CREATE FUNCTION public\.k64_f315_'+endpoint+r'.*?AS \$k64_body\$(.*?)\$k64_body\$;',src,re.S)
        check(body is not None, 'body '+endpoint)
        text=body.group(1)
        check('auth.uid()' in text and 'auth.jwt()' in text and 'session_id' in text,'derives auth context '+endpoint)
        check("K64_F315_AUTH_REQUIRED" in text,'fail closed '+endpoint)
        check('SECURITY DEFINER SET search_path' in src,'fixed search_path '+endpoint)
        check('REVOKE ALL ON FUNCTION public.k64_f315_'+endpoint in src,'atomic revoke '+endpoint)
    check('CREATE ROLE k64_f315_bridge_owner NOLOGIN' in src and 'NOBYPASSRLS' in src,'restricted bridge owner')
    check('GRANT EXECUTE ON FUNCTION k64_private.append_contact' in src and 'GRANT EXECUTE ON FUNCTION k64_private.list_contacts' in src,'only internal RPC bridging')
    check('public.k64_f315_admin' not in src, 'no public admin API')
    check('GRANT EXECUTE ON FUNCTION public.k64_f315_append_contact' in src, 'authenticated grant append')
    check('GRANT EXECUTE ON FUNCTION public.k64_f315_list_contacts' in src, 'authenticated grant list')
    check('GRANT SELECT ON k64_private' not in src and 'GRANT INSERT ON k64_private' not in src, 'no direct private table grants')
    check('NO SQL AUTHORIZATION' in original or 'NO_SQL_AUTHORIZATION' in src,'do not execute notice')
    check('CREATE EXTENSION' not in src and 'DROP TABLE' not in src and 'TRUNCATE' not in src,'no schema destruction')
    check('RAISE EXCEPTION' in LEGACY and LEGACY.rstrip().endswith('ROLLBACK;'), 'original review SQL remains blocked')
    check('IF NOT EXISTS (SELECT 1 FROM k64_private.test_memberships' not in src, 'membership must stay in inner RPC')

class Refusal(Exception): pass

class SyntheticAuthority:
    def __init__(self):
        self.owner='a17f7632-b937-48d0-aaf1-6ad8299ac84c'
        self.other='74033b8c-1bf0-46d4-ab4f-3f82f2c73533'
        self.writer='f90e6f8e-975a-4fab-992e-39e70fc92737'
        self.viewer='a27fb0d5-a9a1-4821-8f5a-2453c20a2401'
        self.other_writer='a2b2d59d-5960-4708-b738-ad1d1ab79a37'
        self.sessions={
            'b3d3e80d-78f8-4347-9562-cf8553a7fb53':(self.owner,self.writer,True),
            'a2b860e2-3cf9-45f7-bc92-853f4e68dff2':(self.owner,self.viewer,True),
            'd61dc593-4f30-4654-b66f-92546049665e':(self.other,self.other_writer,True),
        }
        self.members={(self.owner,self.writer):'editor',(self.owner,self.viewer):'viewer',(self.other,self.other_writer):'editor'}
        self.active={self.owner,self.other}
        self.enabled={self.owner,self.other}
        self.ledgers={self.owner:[],self.other:[]}
        self.revs={self.owner:0,self.other:0}
        self.sources={self.owner:'SYN-AR-01',self.other:'SYN-AR-02'}
    def context(self,actor=None,session=None,verified=True,role='authenticated',anonymous=False):
        return {'verified':verified,'role':role,'sub':actor or self.writer,'session_id':session or 'b3d3e80d-78f8-4347-9562-cf8553a7fb53', 'anonymous':anonymous}
    def authenticate(self, c, owner, write):
        if not c.get('verified') or c.get('role')!='authenticated' or c.get('anonymous'):
            raise Refusal('AUTH_REQUIRED')
        if owner not in self.active or owner not in self.enabled:raise Refusal('OWNER_DISABLED')
        s=self.sessions.get(c.get('session_id'))
        if s is None or s[0]!=owner or s[1]!=c.get('sub') or not s[2]:raise Refusal('REVOKED_SESSION')
        role=self.members.get((owner,c.get('sub')))
        if role not in ('viewer','editor') or (write and role!='editor'):raise Refusal('FORBIDDEN_ROLE')
    def append(self, c, owner, event, expected, source, payload):
        self.authenticate(c,owner,True)
        if not source.startswith('SYN-') or source!=self.sources[owner]:raise Refusal('INVALID_SOURCE')
        if any(k in payload for k in ('actor_uid','session_id','created_by','amount','dueDate')):raise Refusal('FORGED_FIELD')
        digest=hashlib.sha256(json.dumps({'source':source,'payload':payload,'actor':c['sub']},sort_keys=True).encode()).hexdigest()
        for item in self.ledgers[owner]:
            if item['id']==event:
                if item['digest']!=digest:raise Refusal('IDEMPOTENCY_MISMATCH')
                return {'replayed':True,'revision':self.revs[owner]}
        if self.revs[owner]!=expected:raise Refusal('CAS_CONFLICT')
        self.ledgers[owner].append({'id':event,'digest':digest,'actor':c['sub'],'payload':copy.deepcopy(payload)})
        self.revs[owner]+=1
        return {'replayed':False,'revision':self.revs[owner]}
    def list(self,c,owner):
        self.authenticate(c,owner,False)
        return copy.deepcopy(self.ledgers[owner])
    def revoke(self,session):
        o,a,_=self.sessions[session];self.sessions[session]=(o,a,False)

def must_deny(fn, error):
    global COUNT
    try: fn()
    except Refusal as e:
        if error not in str(e): raise AssertionError(f'Expected {error}, got {e}')
        COUNT+=1
        return
    raise AssertionError('Unexpected allow: '+error)

def model_tests():
    a=SyntheticAuthority(); o=a.owner; valid=a.context(); p={'memo':'SYN fake contact'}; ev='de7d96e3-2981-4a3a-a464-efc116ee9b72'
    must_deny(lambda:a.append(a.context(verified=False),o,ev,0,'SYN-AR-01',p),'AUTH_REQUIRED')
    must_deny(lambda:a.append(a.context(role='anon'),o,ev,0,'SYN-AR-01',p),'AUTH_REQUIRED')
    must_deny(lambda:a.append(a.context(anonymous=True),o,ev,0,'SYN-AR-01',p),'AUTH_REQUIRED')
    must_deny(lambda:a.append(a.context(actor=a.other_writer),o,ev,0,'SYN-AR-01',p),'REVOKED_SESSION')
    must_deny(lambda:a.append(a.context(session='d61dc593-4f30-4654-b66f-92546049665e'),o,ev,0,'SYN-AR-01',p),'REVOKED_SESSION')
    must_deny(lambda:a.append(a.context(actor=a.viewer,session='a2b860e2-3cf9-45f7-bc92-853f4e68dff2'),o,ev,0,'SYN-AR-01',p),'FORBIDDEN_ROLE')
    must_deny(lambda:a.append(valid,a.other,ev,0,'SYN-AR-02',p),'REVOKED_SESSION')
    must_deny(lambda:a.append(valid,o,ev,0,'NOT-SYN',p),'INVALID_SOURCE')
    for field in ['actor_uid','session_id','created_by','amount','dueDate']:
        must_deny(lambda f=field:a.append(valid,o,ev,0,'SYN-AR-01',{**p,f:'forge'}),'FORGED_FIELD')
    check(a.append(valid,o,ev,0,'SYN-AR-01',p)['revision']==1,'append genuine synthetic event')
    check(a.append(valid,o,ev,0,'SYN-AR-01',p)['replayed'],'same event idempotent replay')
    must_deny(lambda:a.append(valid,o,ev,1,'SYN-AR-01',{'memo':'changed'}),'IDEMPOTENCY_MISMATCH')
    must_deny(lambda:a.append(valid,o,'8ad1a003-2999-43d0-8726-3fb74a401d88',0,'SYN-AR-01',p),'CAS_CONFLICT')
    check(len(a.list(valid,o))==1,'one event remains')
    viewer=a.context(actor=a.viewer,session='a2b860e2-3cf9-45f7-bc92-853f4e68dff2')
    check(len(a.list(viewer,o))==1,'viewer read allowed')
    check(len(a.ledgers[a.other])==0,'other tenant remains empty')
    a.revoke(valid['session_id'])
    must_deny(lambda:a.list(valid,o),'REVOKED_SESSION')
    must_deny(lambda:a.append(valid,o,'8ad1a003-2999-43d0-8726-3fb74a401d88',1,'SYN-AR-01',p),'REVOKED_SESSION')
    check(a.revs[o]==1,'revoked session cannot change revision')
    a.enabled.remove(o)
    must_deny(lambda:a.list(viewer,o),'OWNER_DISABLED')
    check(a.sources[o]=='SYN-AR-01','source never modified')

def negative_mutation_tests():
    variants=[
       ("missing abort",SQL.replace("RAISE EXCEPTION 'K64_F315_REVIEW_ONLY_NO_SQL_AUTHORIZATION';", "-- deleted",1), 'fail-closed abort'),
       ("caller actor id",SQL.replace('p_expected_revision bigint,','p_actor_uid uuid, p_expected_revision bigint,',1),'trusted signature append_contact'),
       ("caller session",SQL.replace('CREATE FUNCTION public.k64_f315_list_contacts(\n  p_owner_user_id uuid\n','CREATE FUNCTION public.k64_f315_list_contacts(\n  p_owner_user_id uuid,p_session_id uuid\n',1),'trusted signature list_contacts'),
       ("missing revoke",SQL.replace('REVOKE ALL ON FUNCTION public.k64_f315_list_contacts(uuid)','--REVOKE ALL ON FUNCTION public.k64_f315_list_contacts(uuid)',1),'atomic revoke list_contacts'),
       ("no rollback",SQL.replace('ROLLBACK;','-- deleted rollback;',1),'trailing rollback'),
    ]
    global COUNT
    for name, mutated, expected in variants:
       before=COUNT
       try: source_check(mutated)
       except AssertionError as e:
           COUNT=before  # failed source_check performed partial checks; don't count them
           if expected not in str(e): raise AssertionError(f'{name}: failed for wrong reason {e}')
           COUNT+=1
       else:raise AssertionError(f'{name} mutation not detected')

if __name__=='__main__':
    source_check(SQL)
    structure=COUNT
    model_tests()
    synthetic=COUNT-structure
    negative_mutation_tests()
    negative=COUNT-structure-synthetic
    print(json.dumps({'result':'PASS','source_contract_checks':structure,'synthetic_protocol_checks':synthetic,'negative_mutation_checks':negative,'checks_total':COUNT,'real_postgresql_sql_executions':0,'test_type':'offline_source_contract_and_synthetic_model_only','pg17_native_syntax_of_this_new_candidate':'NOT_TESTED','f4_release_gate':'NO_GO'},ensure_ascii=False,indent=2))
