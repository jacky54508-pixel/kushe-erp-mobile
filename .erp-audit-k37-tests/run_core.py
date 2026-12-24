#!/usr/bin/env python3
"""Run existing assertions unchanged and preserve all outcomes, including defects."""
import argparse, json, os, subprocess, sys, time, traceback
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def main():
    p=argparse.ArgumentParser();p.add_argument("--group",choices=("interface","finance","sync","documents","postgres","ui-probe","recovery"),required=True);p.add_argument("--output",type=Path,required=True);a=p.parse_args()
    output=a.output.resolve();output.mkdir(parents=True,exist_ok=True)
    py=sys.executable
    def test(name,script,*args,node=False,outfile=False):
        return (name,["node" if node else py,script,*args,"--output",str(output/name/("RESULT.json" if outfile else ""))])
    groups={
      "interface":[test("all-modules",".p41-k35-tests/interface_acceptance.py"),test("project-history",".p41-k36-tests/interface_acceptance.py"),test("history-model",".p41-k36-tests/model_test.cjs",node=True,outfile=True)],
      "finance":[test("receivables-finance",".p41-k34-tests/acceptance.py"),test("allowance-store",".p41-k30-tests/k30_browser_store.py"),test("financial-defect-probe",".erp-audit-k37-tests/finance_probe.py")],
      "sync":[test("cloud-contract",".p41-k30-tests/cloud_allowance_contract.cjs",node=True,outfile=True),test("editor-contract",".p41-k30-tests/sync_editor_contract.cjs","--mode","candidate",node=True,outfile=True),test("editor-browser",".p41-k29-tests/sync_browser.py","--mode","candidate"),("permission-recovery",[py,".p41-k35-tests/legacy_regression.py"]),test("security-probe",".erp-audit-k37-tests/security_probe.js",node=True,outfile=True)],
      "documents":[test("formal-documents",".p41-k31-formal-tests/run_acceptance.py"),test("retention-planning",".p41-k33-tests/run_acceptance.py","--node-only")],
      "postgres":[test("allowance-postgres",".p41-k30-tests/postgres_guard.py"),test("policy-postgres",".p41-k30-tests/k30_policy_postgres_guard.py")],
      "ui-probe":[test("usability",".erp-audit-k37-tests/ui_probe.py")],
      "recovery":[test("recovery-retry",".p41-k24-tests/k24_browser_recovery.py","--baseline-store",str(output/"baseline-erp-store.js"),"--candidate-store","assets/js/erp-store.js","--candidate-sha256","651dec26486512a14bd3462f2881d70cdc9f56926591fa1437fef706b718f013","--evidence",".p41-k24-tests/fixtures")]
    }
    if a.group=="recovery":
        (output/"baseline-erp-store.js").write_bytes(subprocess.check_output(["git","show","edf1c1886aac09958caa9e4b304502cca44f6937:assets/js/erp-store.js"],cwd=ROOT))
    results=[]
    for name,command in groups[a.group]:
        started=time.monotonic();print("RUN "+name,flush=True)
        try:
            proc=subprocess.run(command,cwd=ROOT,env={**os.environ,"PYTHONDONTWRITEBYTECODE":"1","PYTHONUTF8":"1"},stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace",timeout=1000)
            log,code=proc.stdout,proc.returncode
        except subprocess.TimeoutExpired as e:
            log=e.stdout or "";log=log.decode("utf-8",errors="replace") if isinstance(log,bytes) else log;log+="\nTIMEOUT after 1000 seconds\n";code=124
        except Exception:
            log=traceback.format_exc();code=125
        (output/(name+".log")).write_text(log,encoding="utf-8")
        row={"name":name,"exitCode":code,"passed":code==0,"seconds":round(time.monotonic()-started,2),"command":command}
        results.append(row);print(json.dumps(row),flush=True)
        if code:print("\n".join(log.splitlines()[-35:]),flush=True)
    if a.group=="recovery":(output/"baseline-erp-store.js").unlink(missing_ok=True)
    report={"schema":"erp-k37-readonly-audit-suite-v1","group":a.group,"status":"PASS" if all(x["passed"] for x in results) else "FINDINGS_OR_TEST_FAILURE","releaseBase":"b76d4b04fbc308ee934cc5f1948403ca90c789c4","applicationChanges":False,"productionBusinessDataAccessed":False,"tests":results}
    (output/"AUDIT_SUITE_RESULT.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"group":a.group,"status":report["status"],"tests":len(results)}))
    return 0 if report["status"]=="PASS" else 1
if __name__=="__main__":raise SystemExit(main())
