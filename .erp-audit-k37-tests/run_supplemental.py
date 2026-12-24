#!/usr/bin/env python3
"""Run current published K32 document successor and a new narrow security probe."""
import argparse,json,os,subprocess,sys,time
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def main():
 p=argparse.ArgumentParser();p.add_argument("--group",choices=("security-browser","documents"),required=True);p.add_argument("--output",type=Path,required=True);a=p.parse_args()
 out=a.output.resolve();out.mkdir(parents=True,exist_ok=True);tests=[]
 if a.group=="security-browser":tests=[("device-mode",[sys.executable,".erp-audit-k37-tests/security_probe.py","--output",str(out/"device-mode")])]
 else:tests=[(n,[sys.executable,".p41-k32-tests/acceptance_successor.py","--suite",n,"--output",str(out/n)]) for n in ("adjusted","dense","quotations","assets")]
 results=[]
 for name,command in tests:
  start=time.monotonic();print("RUN "+name,flush=True)
  try:
   r=subprocess.run(command,cwd=ROOT,env={**os.environ,"PYTHONDONTWRITEBYTECODE":"1","PYTHONUTF8":"1"},stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace",timeout=900);log,code=r.stdout,r.returncode
  except subprocess.TimeoutExpired as e:
   log=e.stdout or "";log=log.decode("utf-8",errors="replace") if isinstance(log,bytes) else log;log+="\nTIMEOUT\n";code=124
  (out/(name+".log")).write_text(log,encoding="utf-8");item={"name":name,"passed":code==0,"exitCode":code,"seconds":round(time.monotonic()-start,2),"command":command};results.append(item);print(json.dumps(item),flush=True)
  if code:print("\n".join(log.splitlines()[-40:]),flush=True)
 report={"schema":"erp-k37-supplemental-audit-v1","group":a.group,"status":"PASS" if all(r["passed"] for r in results) else "FINDINGS_OR_TEST_FAILURE","productionBusinessDataAccessed":False,"applicationChanged":False,"tests":results}
 (out/"AUDIT_SUITE_RESULT.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
 return 0 if report["status"]=="PASS" else 1
if __name__=="__main__":raise SystemExit(main())
