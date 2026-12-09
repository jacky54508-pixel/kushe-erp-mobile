#!/usr/bin/env python3
"""Local and GitHub-only read-only scope check. This never executes any SQL."""
from __future__ import annotations
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

BASE_COMMIT='0972dc677cc50d087162585e7028440690a2310e'
SHA={
  'K64_F34_REVIEW_ONLY_candidate.sql':'aeba6f63cf931dd99684c5487ffb153702809e618d1ae5b8f598ffb178273a21',
  'K64_F38_REVIEW_ONLY_identity_delta.sql':'8f4ba03ba298dae9f4f23f459f15eae7248f209a71eee3f7c337ae9e9e216dea',
}
ALLOW={'.github/workflows/k64f314-pg17-offline-grammar.yml',
       '.k64f314/K64_F310_PG17_NATIVE_GATE.py',
       '.k64f314/K64_F34_REVIEW_ONLY_candidate.sql',
       '.k64f314/K64_F38_REVIEW_ONLY_identity_delta.sql',
       '.k64f314/install_verified_pglast.py',
       '.k64f314/strict_scope.py',
       '.k64f314/K64_F314_README.md',
       '.k64f314/verify_release_block.py',
       '.k64f314/local_self_test.py'}

def verify(folder: Path, with_git: bool=False):
    tests={}
    for name,sha in SHA.items():
        p=folder/name
        tests['sha256:'+name]=p.is_file() and hashlib.sha256(p.read_bytes()).hexdigest()==sha
    sql=(folder/'K64_F34_REVIEW_ONLY_candidate.sql').read_text(encoding='utf8')
    delta=(folder/'K64_F38_REVIEW_ONLY_identity_delta.sql').read_text(encoding='utf8')
    tests['F34_forced_abort_present']='K64_F34_REVIEW_ONLY_NO_SQL_AUTHORIZATION' in sql
    tests['F38_forced_abort_present']='K64_F38_NO_SQL_AUTHORIZATION_REVIEW_ONLY' in delta
    tests['F34_final_rollback']=sql.rstrip().endswith('ROLLBACK;')
    tests['F38_final_rollback']=delta.rstrip().endswith('ROLLBACK;')
    tests['F34_insecure_rpc_is_still_blocked']=all(re.search(r'CREATE\s+FUNCTION\s+k64_private\.'+fn+r'\s*\([^)]*p_actor_uid[^)]*p_session_id',sql,re.I|re.S) for fn in ('append_contact','list_contacts'))
    tests['F38_is_review_only']='all proposed statements below are comments' in delta.lower()
    if with_git:
        subprocess.run(['git','merge-base','--is-ancestor',BASE_COMMIT,'HEAD'],check=True)
        files=subprocess.check_output(['git','diff','--name-only',BASE_COMMIT,'HEAD'],text=True).splitlines()
        tests['candidate_only_changes']=set(files)==ALLOW
        tests['no_ERP_or_migrations_changed']=all(f.startswith('.k64f314/') or f=='.github/workflows/k64f314-pg17-offline-grammar.yml' for f in files)
    return tests

if __name__=='__main__':
    here=Path(__file__).resolve().parent
    tests=verify(here,'--git' in sys.argv)
    print(json.dumps({'pass':all(tests.values()),'checks':tests,'release_authorized':False},indent=2))
    sys.exit(0 if all(tests.values()) else 2)
