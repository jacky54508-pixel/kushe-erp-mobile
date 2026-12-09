#!/usr/bin/env python3
"""K64-F3.14 CI ONLY: install a SHA-256 verified pinned pglast wheel.

ONLY permitted outbound HTTP request targets: official pypi.org JSON and
files.pythonhosted.org wheel; no redirects; no DB, GitHub API or secrets.
Run from an ephemeral GitHub Actions Python venv, not production ERP.
"""
from __future__ import annotations
import hashlib
import json
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

VERSION = '7.25'
JSON_URL = f'https://pypi.org/pypi/pglast/{VERSION}/json'
# Runner fixed to ubuntu-24.04 x64 and python3.12; do not silently fall back to sdist.
WHEEL = ('pglast-7.25-cp312-cp312-manylinux2014_x86_64.'
         'manylinux_2_17_x86_64.manylinux_2_28_x86_64.whl')
MAX_WHEEL_BYTES = 10 * 1024 * 1024
MAX_METADATA_BYTES = 1024 * 1024

class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        raise ValueError('REDIRECT_DENIED')

def require_official(url: str, allowed_host: str):
    u=urllib.parse.urlsplit(url)
    if (u.scheme!='https' or u.hostname!=allowed_host or u.username or u.password or
            u.port not in (None,443) or u.fragment):
        raise ValueError('UNTRUSTED_REMOTE_URL')
    return url

def fetch_limited(url: str, host: str, limit: int):
    require_official(url, host)
    req=urllib.request.Request(url, headers={'User-Agent':'KusheK64-F314-OfflineSQLGrammar'})
    with urllib.request.build_opener(NoRedirects()).open(req,timeout=25) as r:
        require_official(r.geturl(),host)
        raw=r.read(limit+1)
    if len(raw)>limit:
        raise ValueError('RESPONSE_SIZE_LIMIT')
    return raw

def choose_wheel(meta):
    info=meta.get('info') or {}
    if str(info.get('name','')).lower()!='pglast' or str(info.get('version',''))!=VERSION:
        raise ValueError('PYPI_METADATA_MISMATCH')
    candidates=[u for u in (meta.get('urls') or [])
                if u.get('filename')==WHEEL and u.get('packagetype')=='bdist_wheel'
                and not u.get('yanked',False)]
    if len(candidates)!=1:
        raise ValueError('EXPECTED_PINNED_WHEEL_NOT_FOUND')
    c=candidates[0]
    require_official(c.get('url',''), 'files.pythonhosted.org')
    sha=(c.get('digests') or {}).get('sha256','')
    if len(sha)!=64 or any(ch not in '0123456789abcdef' for ch in sha.lower()):
        raise ValueError('SHA256_NOT_GIVEN_BY_PROVIDER')
    size=c.get('size')
    if not isinstance(size,int) or size<=0 or size>MAX_WHEEL_BYTES:
        raise ValueError('PINNED_WHEEL_SIZE_INVALID')
    return c['url'], sha.lower(), size

def main():
    if sys.version_info[:2]!=(3,12) or sys.platform!='linux':
        raise ValueError('RUNNER_PYTHON_OR_PLATFORM_MISMATCH')
    meta=json.loads(fetch_limited(JSON_URL,'pypi.org',MAX_METADATA_BYTES))
    url,sha,size=choose_wheel(meta)
    data=fetch_limited(url,'files.pythonhosted.org',MAX_WHEEL_BYTES)
    if len(data)!=size or hashlib.sha256(data).hexdigest()!=sha:
        raise ValueError('DOWNLOADED_WHEEL_SHA_OR_SIZE_MISMATCH')
    with tempfile.TemporaryDirectory(prefix='k64f314-wheel-') as tmp:
        p=Path(tmp)/WHEEL
        p.write_bytes(data)
        # Wheel already verified against metadata; offline local install only.
        subprocess.run([sys.executable,'-m','pip','install','--no-index','--no-deps',
                        '--disable-pip-version-check',str(p)],check=True)
    print(json.dumps({'wheel':WHEEL,'version':VERSION,'wheel_sha256_verified':sha,
                      'network_hosts':['pypi.org','files.pythonhosted.org'],
                      'database_connections':0,'release_authorized':False}))

if __name__=='__main__':
    raise SystemExit(main())
