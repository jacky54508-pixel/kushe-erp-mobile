#!/usr/bin/env python3
"""Audit only: preserve every byte and mode of accepted K37."""
import argparse, hashlib, json, os, subprocess
from pathlib import Path
BASE = "b76d4b04fbc308ee934cc5f1948403ca90c789c4"
ROOT = Path(__file__).resolve().parents[1]
def main():
    p=argparse.ArgumentParser();p.add_argument("--output",type=Path,required=True);a=p.parse_args()
    entries=subprocess.check_output(["git","ls-tree","-r","-z",BASE],cwd=ROOT).split(b"\0")
    checks=[]
    for e in filter(None,entries):
        head,name=e.split(b"\t",1);mode,kind,oid=head.decode().split();rel=name.decode();path=ROOT/rel
        raw=path.read_bytes() if path.is_file() else b""
        actual=hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
        checks.append({"path":rel,"passed":path.is_file() and not path.is_symlink() and actual==oid and ("100755" if os.access(path,os.X_OK) else "100644")==mode,"expected":oid,"actual":actual})
    diff=subprocess.check_output(["git","diff","--name-status",BASE,"HEAD"],cwd=ROOT,text=True).splitlines()
    unexpected=[]
    for line in diff:
        status,rel=line.split("\t",1)
        if status!="A" or not (rel.startswith(".erp-audit-k37-tests/") or rel in (".github/workflows/erp-audit-k37-core.yml",".github/workflows/erp-audit-k37-probes.yml")):
            unexpected.append(line)
    passed=bool(checks) and all(c["passed"] for c in checks) and not unexpected
    report={"schema":"erp-k37-exact-audit-source-v1","base":BASE,"baseTree":"c774c370813357964d7969ef4bf4412e40109a0c","head":subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip(),"status":"PASS" if passed else "FAIL","originalFiles":len(checks),"unchangedOriginalFiles":sum(c["passed"] for c in checks),"unexpectedChanges":unexpected,"checks":checks,"businessDataAccessed":False,"applicationChanged":False}
    a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({k:report[k] for k in ("status","originalFiles","unchangedOriginalFiles","unexpectedChanges")}))
    return 0 if passed else 1
if __name__=="__main__":raise SystemExit(main())
