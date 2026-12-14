#!/usr/bin/env python3
"""K66-02: actual settings.js download path with fake Store, no external network or ERP data."""
import copy
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "assets/js/settings.js"
source = SCRIPT.read_text(encoding="utf-8")
assert "async function downloadBackup()" in source
assert "await store.readCommittedSnapshot()" in source

# All records, accounts, customer names, prices and secrets are fabricated.
seed = {
    "settings": {
        "company": "SYN-虛構建材公司",
        "taxId": "SYN-TAX",
        "owner": "SYN-OWNER",
        "defaultTax": 5,
        "quotationUnitPresets": ["面", "式"],
        "quotationPublicNotePresets": ["SYN-NOTE"],
        "username": "SYN-SECRET-USER",
        "Password": "SYN-SECRET-PASSWORD",
        "Cloud_URL": "SYN-SECRET-URL",
        "supabasePublishableKey": "SYN-SECRET-KEY",
    },
    "customers": [{"id": "SYN-C-1", "name": "SYN-建商"}],
    "projects": [{"id": "SYN-P-1", "name": "SYN-案場", "customer": "SYN-C-1"}],
    "dailyLogs": [{"id": "SYN-D-1", "house": "3E", "qty": 5, "price": 1000}],
    "billings": [{"id": "SYN-B-1", "grossTotal": 5000}],
    "receivables": [{"id": "SYN-R-1", "amount": 5000, "received": 0}],
    "receipts": [],
    "bankTransactions": [],
    "commissions": [{"id": "SYN-K-1", "commission": 1500}],
    "payroll": [{"id": "SYN-S-1", "total": 2000}],
    "meta": {"updatedAt": "2026-12-14T00:00:00.000Z", "syncVersion": 3},
    "accessToken": "SYN-TOKEN",
    "Refresh_Token": "SYN-REFRESH",
    "session": {"access_token": "SYN-TOKEN"},
    "authSession": {"token": "SYN-TOKEN"},
    "localCommitToken": "SYN-LOCAL-TOKEN",
    "recoveryMarker": "SYN-RECOVERY",
    "transactionJournal": {"operation": "SYN-OP"},
}

def sanitized(data):
    output = copy.deepcopy(data)
    blocked = {
        "username", "password", "loginusername", "loginpassword", "cloudurl",
        "cloudpublishablekey", "supabaseurl", "supabasepublishablekey",
        "servicerolekey", "secretkey", "jwtsecret",
    }
    def normalize(value):
        return re.sub(r"[^a-z0-9]", "", value.lower())
    for key in list(output.get("settings", {})):
        if normalize(key) in blocked:
            del output["settings"][key]
    for key in list(output):
        if normalize(key) in {"accesstoken", "refreshtoken", "session", "authsession"}:
            del output[key]
    for key in ("localCommitToken", "recoveryMarker", "transactionJournal"):
        output.pop(key, None)
    return output

def new_page(browser, width, mobile, trusted):
    context = browser.new_context(
        viewport={"width": width, "height": 844 if mobile else 900},
        is_mobile=mobile, has_touch=mobile, accept_downloads=True,
        locale="zh-TW", timezone_id="Asia/Taipei", service_workers="block",
    )
    external = []
    context.route("**/*", lambda route: (external.append(route.request.url), route.abort()))
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_content(
        '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '</head><body><div id="appShell"><main id="settingsApp"></main></div></body></html>'
    )
    page.evaluate("""args => {
      const initial=args.fixture;
      window.__fixture=initial;
      window.__baseline=JSON.stringify(initial);
      window.__trusted=args.trusted;
      window.__reads=0;
      window.__writes=0;
      window.__toasts=[];
      window.__failRead=false;
      window.__holdRead=false;
      window.KuSheERPStore={
        getState:()=>window.__fixture,
        load:async()=>window.__fixture,
        num:input=>Number(input)||0,
        readCommittedSnapshot:async()=>{
          window.__reads++;
          if(window.__failRead)throw Error('SYN-READ-FAILED');
          if(window.__holdRead)return new Promise(resolve=>{
            window.__releaseSnapshot=()=>resolve({data:structuredClone(window.__fixture)});
          });
          return {data:structuredClone(window.__fixture)};
        },
        saveSystemSettings:async()=>{
          window.__writes++;
          throw Error('SYN-WRITE-BLOCKED');
        }
      };
      window.KusheCloudSync={
        deviceSecurityStatus:()=>({trusted:window.__trusted,
          mode:window.__trusted?'trusted':'temporary',explicit:true}),
        autoStatus:()=>({message:'SYN-OFFLINE'}),
        setDeviceMode:async()=>{throw Error('SYN-DEVICE-WRITE-BLOCKED')}
      };
      window.KusheAuthGate={
        user:()=>({email:'synthetic@example.invalid'}),
        companyContext:()=>({companyName:'SYN-虛構公司',role:'owner',
                              employeeId:'',shadowVerified:false})
      };
      window.KusheKpi={register:()=>{}};
      window.KusheIcons={render:()=>{}};
      window.KushePhase1={toast:msg=>window.__toasts.push(String(msg)),navigate:()=>{}};
    }""", {"fixture": seed, "trusted": trusted})
    page.add_script_tag(path=str(SCRIPT))
    page.evaluate("async()=>{await window.KusheSettings.activate()}")
    page.wait_for_selector("#settingsBackup")
    return context, page, errors, external

cases = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    for mode, width, mobile in [("desktop-trusted", 1440, False),
                                ("mobile-chromium-trusted", 390, True),
                                ("small-mobile-chromium-trusted", 320, True)]:
        context, page, errors, external = new_page(browser, width, mobile, True)
        assert not page.locator("#settingsBackup").is_disabled(), mode
        with page.expect_download(timeout=12000) as pending:
            page.locator("#settingsBackup").click()
        file = pending.value
        assert re.fullmatch(r"KusheERP_safe_backup_\d{8}_\d{6}\.json",
                            file.suggested_filename), (mode,file.suggested_filename)
        local = Path(file.path())
        raw = local.read_text(encoding="utf-8")
        saved = json.loads(raw)
        assert saved == sanitized(seed), (mode, "payload mismatch")
        assert "SYN-SECRET" not in raw and "SYN-TOKEN" not in raw, mode
        assert page.evaluate("()=>window.__reads") == 1, mode
        assert page.evaluate("()=>window.__writes") == 0, mode
        assert page.evaluate("()=>JSON.stringify(window.__fixture)===window.__baseline"), mode
        assert page.evaluate("()=>window.__toasts.some(x=>x.includes('備份已建立'))"), mode
        assert not errors and not external, (mode, errors, external)
        cases.append({"case":mode,"result":"PASS","filename":file.suggested_filename,
                      "download_bytes":len(local.read_bytes()),"writes":0,"external":0})
        print("PASS "+mode+": actual downloaded JSON, redacted fields, no writes",flush=True)
        context.close()

    for mode, width, mobile in [("temporary-desktop-blocked", 1440, False),
                                ("temporary-mobile-blocked", 390, True)]:
        context, page, errors, external = new_page(browser, width, mobile, False)
        assert page.locator("#settingsBackup").is_disabled(), mode
        caught=[]
        page.on("download",lambda download:caught.append(download.suggested_filename))
        page.evaluate("()=>document.querySelector('#settingsBackup').click()")
        page.wait_for_timeout(200)
        assert not caught and page.evaluate("()=>window.__reads===0&&window.__writes===0")
        assert page.evaluate("()=>JSON.stringify(window.__fixture)===window.__baseline")
        assert not errors and not external,(mode,errors,external)
        cases.append({"case":mode,"result":"PASS","downloads":0,"writes":0,"external":0})
        print("PASS "+mode+": untrusted device cannot click backup",flush=True)
        context.close()

    context, page, errors, external = new_page(browser, 390, True, True)
    caught=[]
    page.on("download",lambda download:caught.append(download.suggested_filename))
    page.evaluate("()=>{window.__failRead=true}")
    page.locator("#settingsBackup").click()
    page.wait_for_function("()=>window.__toasts.some(x=>x.includes('SYN-READ-FAILED'))")
    assert not caught and page.evaluate("()=>window.__reads===1&&window.__writes===0")
    assert not page.locator("#settingsBackup").is_disabled()
    assert page.evaluate("()=>JSON.stringify(window.__fixture)===window.__baseline")
    assert not errors and not external
    cases.append({"case":"mobile-committed-read-rejects","result":"PASS",
                  "downloads":0,"writes":0,"external":0})
    print("PASS mobile-committed-read-rejects: no false file, clear warning",flush=True)
    context.close()

    context, page, errors, external = new_page(browser, 390, True, True)
    page.evaluate("()=>{window.__holdRead=true}")
    page.locator("#settingsBackup").click()
    page.wait_for_function("()=>window.__reads===1")
    assert page.locator("#settingsBackup").is_disabled()
    page.evaluate("()=>document.querySelector('#settingsBackup').click()")
    assert page.evaluate("()=>window.__reads===1")
    with page.expect_download(timeout=12000) as pending:
        page.evaluate("()=>window.__releaseSnapshot()")
    saved = json.loads(Path(pending.value.path()).read_text(encoding="utf-8"))
    assert saved == sanitized(seed)
    assert page.evaluate("()=>window.__writes===0")
    assert not errors and not external
    cases.append({"case":"mobile-inflight-double-click","result":"PASS","reads":1,
                  "downloads":1,"writes":0,"external":0})
    print("PASS mobile-inflight-double-click: only one committed read and file",flush=True)
    context.close()
    browser.close()

output=Path("/tmp/k66-02-backup")
output.mkdir(parents=True,exist_ok=True)
(output/"result.json").write_text(json.dumps({
 "status":"PASS","base_commit":"913804a1917244c6a57e61038ca3634af2ba67dd",
 "test_scope":"actual settings.js, synthetic fake Store in isolated Chromium; no real devices",
 "cases":cases
},ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
print("PASS K66-02 isolated synthetic download acceptance: "+str(len(cases))+"/"+str(len(cases)),flush=True)
