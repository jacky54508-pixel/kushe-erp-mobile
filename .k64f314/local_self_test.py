#!/usr/bin/env python3
"""Validate candidate packaging and negative-control behavior. NO DB access."""
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from install_verified_pglast import choose_wheel, require_official, WHEEL
from strict_scope import verify
here=Path(__file__).resolve().parent
count=0

def check(ok,label):
    global count
    assert ok,label
    count+=1

for name,passed in verify(here).items():
    check(passed,name)
for url,host in [('http://pypi.org/test','pypi.org'),
                 ('https://pypi.org.evil.test/test','pypi.org'),
                 ('https://u:p@pypi.org/test','pypi.org'),
                 ('https://files.pythonhosted.org.evil.test/test','files.pythonhosted.org')]:
    try:require_official(url,host)
    except ValueError:check(True,'bad-url-blocked')
    else:check(False,'bad-url-accepted')
for meta in ({'info':{'name':'pglast','version':'WRONG'},'urls':[]},
             {'info':{'name':'pglast','version':'7.25'},'urls':[]}):
    try:choose_wheel(meta)
    except ValueError:check(True,'bad-wheel-blocked')
    else:check(False,'bad-wheel-accepted')
proc=subprocess.run([sys.executable,str(here/'verify_release_block.py')],capture_output=True,text=True)
check(proc.returncode==2,'release-gate-must-be-no-go')
check('EXPECTED_NO_GO' in proc.stdout,'release-gate-evidence')
print(json.dumps({'offline_self_tests':count,'passed':count,'native_parser_executed':False,
                  'supabase_sql_executed':0,'github_writes':0,'k64_f4':'NO_GO'}))
