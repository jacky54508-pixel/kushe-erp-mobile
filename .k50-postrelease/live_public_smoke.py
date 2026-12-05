#!/usr/bin/env python3
"""K50 public static site post-release audit — no login, cookies or ERP writes."""
import hashlib
import json
import os
import pathlib
import urllib.error
import urllib.request

ROOT=pathlib.Path(__file__).resolve().parents[1]
BASE="https://jacky54508-pixel.github.io/kushe-erp-mobile/"
RELEASE_SHA="54be9fd8c2fa2291b2055a2fc50beb3b0846cb95"
FILES=[
    "index.html",
    "assets/js/payment-calendar-k50.js",
    "assets/css/payment-calendar-k50.css",
    "assets/js/projects.js",
    "assets/js/dashboard.js",
    "assets/js/erp-store.js",
]
def sha256(b):
    return hashlib.sha256(b).hexdigest()
def fetch(path):
    url=BASE+(path if path!="index.html" else "")+"?k50_public_verify="+RELEASE_SHA[:16]
    req=urllib.request.Request(url,headers={
        "User-Agent":"KuSheERP-K50-read-only-release-verification/1.0",
        "Cache-Control":"no-cache",
        "Accept":"text/html,application/javascript,text/css,*/*",
    })
    with urllib.request.urlopen(req,timeout=25) as response:
        assert response.status==200, f"{path} HTTP {response.status}"
        assert response.url.startswith(BASE), f"{path} redirected outside expected site"
        body=response.read(4000000)
        assert body, f"{path} returned empty body"
        return body
def main():
    result={"schema":"k50-public-post-release-smoke-v1","release":RELEASE_SHA,
            "base":BASE,"remoteWrites":0,"authenticated":False,"results":[],"status":"FAIL"}
    all_pass=True
    site={}
    for path in FILES:
        expected=(ROOT/path).read_bytes()
        try:
            actual=fetch(path)
            same=sha256(expected)==sha256(actual)
            all_pass=all_pass and same
            result["results"].append({"file":path,"http":200,"byteExact":same,
                "checkedBytes":len(actual),"remoteSha256":sha256(actual)})
            site[path]=actual
            print(("PASS" if same else "FAIL")+" deployed static file matches K50 main: "+path,flush=True)
        except Exception as e:
            all_pass=False
            result["results"].append({"file":path,"passed":False,"error":str(e)})
            print("FAIL deployed static file: "+path+": "+str(e),flush=True)
    html=site.get("index.html",b"").decode("utf-8","replace")
    required=["assets/js/payment-calendar-k50.js","assets/css/payment-calendar-k50.css",
              "assets/js/projects.js","assets/js/dashboard.js"]
    referenced=all(x in html for x in required)
    ordered=(html.find("assets/js/payment-calendar-k50.js")>=0
             and html.find("assets/js/payment-calendar-k50.js")<html.find("assets/js/projects.js"))
    result["indexReferencesAllK50Assets"]=referenced
    result["scriptLoadOrderValid"]=ordered
    all_pass=all_pass and referenced and ordered
    # This test deliberately avoids login and does not assert authenticated UI behavior.
    result["scope"]="public static files only; login, client cache and live synced UI not tested"
    result["status"]="PASS" if all_pass else "FAIL"
    out=pathlib.Path(os.environ.get("K50_AUDIT_OUTPUT","/tmp/k50-public-smoke.json"))
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n")
    print(result["status"]+" K50 public static site verified",flush=True)
    return 0 if all_pass else 1
if __name__=="__main__":
    raise SystemExit(main())
