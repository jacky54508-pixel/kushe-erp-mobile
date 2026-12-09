#!/usr/bin/env python3
"""Always fails while unresolved identity/auth issues remain. NOT a deployment gate."""
from pathlib import Path
import json
import re
import sys

sql=(Path(__file__).parent/'K64_F34_REVIEW_ONLY_candidate.sql').read_text('utf8')
blocked=[]
for fun in ('append_contact','list_contacts'):
    m=re.search(r'CREATE\s+FUNCTION\s+k64_private\.'+fun+r'\s*\((.*?)\)\s*RETURNS',sql,re.I|re.S)
    if not m or ('p_actor_uid' in m.group(1) and 'p_session_id' in m.group(1)):
        blocked.append(f'UNTRUSTED_CALLER_IDENTITY_IN_{fun.upper()}')
blocked += ['POSTGREST_AUTH_RLS_ACL_CAS_NOT_VERIFIED','REAL_DB_TESTS_NOT_AUTHORIZED']
print(json.dumps({'status':'EXPECTED_NO_GO','blocked_reasons':blocked,
                  'k64_f4':'NO_GO','github_merge_authorized':False,
                  'supabase_sql_authorized':False},ensure_ascii=False,indent=2))
sys.exit(2)
