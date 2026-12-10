#!/usr/bin/env python3
"""K64-F3.18: offline synthetic company/role/contact permission model.

No network, database, SQL client, GitHub writes, or real ERP records.
This checks intended rules only; it CANNOT prove Supabase/Auth/RLS correctness.
"""
from __future__ import annotations
from dataclasses import dataclass
from threading import Barrier, RLock
from concurrent.futures import ThreadPoolExecutor
import copy, hashlib, json

ELIGIBLE = {
    "owner": frozenset({"contact:read", "contact:append"}),
    "admin": frozenset({"contact:read", "contact:append"}),
    "accounting": frozenset({"contact:read", "contact:append"}),
    "employee": frozenset(),
}

class Denied(Exception):
    pass

@dataclass(frozen=True)
class VerifiedContext:
    # A trusted gateway, not the browser, MUST verify a JWT/session in production.
    verified: bool
    user_id: str
    session_id: str
    aal2: bool = True
    anonymous: bool = False

class SyntheticContactService:
    """Company-scoped event append/read model. All data is deliberately fictional."""
    def __init__(self):
        self._lock = RLock()
        self.companies = {"SYN-COMPANY-A": {"active": True, "feature": True},
                          "SYN-COMPANY-B": {"active": True, "feature": True}}
        self.members = [
            {"company":"SYN-COMPANY-A", "user":"SYN-OWNER-A", "role":"owner", "status":"active"},
            {"company":"SYN-COMPANY-A", "user":"SYN-ADMIN-A", "role":"admin", "status":"active"},
            {"company":"SYN-COMPANY-A", "user":"SYN-ACC-A", "role":"accounting", "status":"active"},
            {"company":"SYN-COMPANY-A", "user":"SYN-EMP-A", "role":"employee", "status":"active"},
            {"company":"SYN-COMPANY-B", "user":"SYN-OWNER-B", "role":"owner", "status":"active"},
        ]
        self.sessions = {
            "SYN-SESSION-OWNER-A": ("SYN-OWNER-A", True),
            "SYN-SESSION-OWNER-A-PHONE": ("SYN-OWNER-A", True),
            "SYN-SESSION-ADMIN-A": ("SYN-ADMIN-A", True),
            "SYN-SESSION-ACC-A": ("SYN-ACC-A", True),
            "SYN-SESSION-EMP-A": ("SYN-EMP-A", True),
            "SYN-SESSION-OWNER-B": ("SYN-OWNER-B", True),
        }
        self.grants = {}
        self.sources = {"SYN-AR-A": "SYN-COMPANY-A", "SYN-AR-B": "SYN-COMPANY-B"}
        self.events = {"SYN-COMPANY-A": [], "SYN-COMPANY-B": []}
        self.revisions = {"SYN-COMPANY-A": 0, "SYN-COMPANY-B": 0}

    def context(self, user="SYN-OWNER-A", session="SYN-SESSION-OWNER-A", **kwargs):
        return VerifiedContext(True, user, session, **kwargs)

    def _require(self, ctx, requested_company, permission):
        if not isinstance(ctx, VerifiedContext) or not ctx.verified or not ctx.aal2 or ctx.anonymous:
            raise Denied("AUTH_REQUIRED")
        s=self.sessions.get(ctx.session_id)
        if not s or s != (ctx.user_id, True):
            raise Denied("SESSION_INVALID_OR_REVOKED")
        active=[m for m in self.members if m["user"]==ctx.user_id and m["status"]=="active"]
        if len(active)!=1:
            raise Denied("COMPANY_MEMBERSHIP_INVALID_OR_AMBIGUOUS")
        m=active[0]
        if m["company"]!=requested_company:
            raise Denied("CROSS_COMPANY_DENIED")
        co=self.companies.get(requested_company)
        if not co or not co["active"] or not co["feature"]:
            raise Denied("COMPANY_OR_FEATURE_DISABLED")
        # Role belongs to the authoritative membership, not client-supplied JWT metadata.
        if permission not in ELIGIBLE.get(m["role"], frozenset()):
            raise Denied("ROLE_INELIGIBLE")
        if permission not in self.grants.get((requested_company,ctx.user_id),set()):
            raise Denied("EXPLICIT_GRANT_REQUIRED")
        return m

    def grant_for_offline_test(self, company, user, *permissions):
        # Test fixture setup, not a user-facing/admin API and NOT a production grant.
        with self._lock:
            assert set(permissions) <= {"contact:read", "contact:append"}
            self.grants[(company,user)] = set(permissions)

    def revoke_session_for_offline_test(self, sid):
        with self._lock: # same lock as append/read in this model
            u,_=self.sessions[sid]
            self.sessions[sid]=(u,False)

    def append(self, ctx, company, source, event_id, expected_revision, payload):
        with self._lock:
            self._require(ctx,company,"contact:append")
            if not isinstance(source,str) or not source.startswith("SYN-") or self.sources.get(source)!=company:
                raise Denied("ORIGINAL_SOURCE_NOT_OWNED")
            if not isinstance(payload,dict) or set(payload)!={"memo"} or not isinstance(payload["memo"],str):
                raise Denied("CONTACT_ONLY_PAYLOAD_REQUIRED")
            # Never accept purported author, paid amount, due date, or bank transaction from caller.
            raw=json.dumps({"company":company,"actor":ctx.user_id,"source":source,"payload":payload},sort_keys=True)
            fingerprint=hashlib.sha256(raw.encode()).hexdigest()
            for e in self.events[company]:
                if e["event_id"]==event_id:
                    if e["hash"]!=fingerprint: raise Denied("IDEMPOTENCY_CONFLICT")
                    return {"replayed":True,"revision":self.revisions[company]}
            if self.revisions[company]!=expected_revision:
                raise Denied("CAS_CONFLICT")
            self.revisions[company]+=1
            self.events[company].append({"event_id":event_id,"hash":fingerprint,
                                         "source":source,"created_by":ctx.user_id,
                                         "memo":payload["memo"],"seq":self.revisions[company]})
            return {"replayed":False,"revision":self.revisions[company]}

    def read(self,ctx,company):
        with self._lock:
            self._require(ctx,company,"contact:read")
            return copy.deepcopy(self.events[company])


def run_tests():
    checks=[]
    def ok(name,condition):
        if not condition: raise AssertionError(name)
        checks.append({"test":name,"result":"PASS"})
    def denied(name,fn,code):
        try: fn()
        except Denied as e:
            if str(e)!=code:raise AssertionError(f"{name}: expected {code}, got {e}")
            checks.append({"test":name,"result":"PASS","expected_denial":code})
            return
        raise AssertionError(f"{name}: unexpectedly allowed")

    s=SyntheticContactService()
    owner=s.context()
    denied("owner default deny read",lambda:s.read(owner,"SYN-COMPANY-A"),"EXPLICIT_GRANT_REQUIRED")
    denied("owner default deny append",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV1",0,{"memo":"hi"}),"EXPLICIT_GRANT_REQUIRED")
    s.grant_for_offline_test("SYN-COMPANY-A","SYN-OWNER-A","contact:read","contact:append")
    ok("owner read allowed after specific grant",s.read(owner,"SYN-COMPANY-A")==[])
    denied("false verified context",lambda:s.read(VerifiedContext(False,owner.user_id,owner.session_id),"SYN-COMPANY-A"),"AUTH_REQUIRED")
    denied("missing MFA",lambda:s.read(VerifiedContext(True,owner.user_id,owner.session_id,aal2=False),"SYN-COMPANY-A"),"AUTH_REQUIRED")
    denied("anonymous even if role authenticated",lambda:s.read(VerifiedContext(True,owner.user_id,owner.session_id,anonymous=True),"SYN-COMPANY-A"),"AUTH_REQUIRED")
    denied("unknown session",lambda:s.read(VerifiedContext(True,owner.user_id,"SYN-SESSION-FAKE"),"SYN-COMPANY-A"),"SESSION_INVALID_OR_REVOKED")
    denied("forged session actor",lambda:s.read(VerifiedContext(True,"SYN-ADMIN-A",owner.session_id),"SYN-COMPANY-A"),"SESSION_INVALID_OR_REVOKED")
    denied("unknown company",lambda:s.read(owner,"SYN-COMPANY-UNKNOWN"),"CROSS_COMPANY_DENIED")
    denied("cross-company read",lambda:s.read(owner,"SYN-COMPANY-B"),"CROSS_COMPANY_DENIED")
    denied("cross-company source",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-B","SYN-EV2",0,{"memo":"x"}),"ORIGINAL_SOURCE_NOT_OWNED")
    denied("unknown source",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-UNKNOWN","SYN-EV2",0,{"memo":"x"}),"ORIGINAL_SOURCE_NOT_OWNED")
    denied("non-synthetic source",lambda:s.append(owner,"SYN-COMPANY-A","REAL-AR-001","SYN-EV2",0,{"memo":"x"}),"ORIGINAL_SOURCE_NOT_OWNED")
    denied("bank field injection",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV2",0,{"memo":"x","bank_amount":500}),"CONTACT_ONLY_PAYLOAD_REQUIRED")
    denied("due date injection",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV2",0,{"memo":"x","dueDate":"2026-12-01"}),"CONTACT_ONLY_PAYLOAD_REQUIRED")
    ok("first append",s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV1",0,{"memo":"SYN call"})["revision"]==1)
    ok("idempotent retry",s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV1",0,{"memo":"SYN call"})["replayed"])
    denied("idempotent conflicting payload",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV1",1,{"memo":"new"}),"IDEMPOTENCY_CONFLICT")
    denied("stale version",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV2",0,{"memo":"new"}),"CAS_CONFLICT")
    ok("historical event unchanged",len(s.events["SYN-COMPANY-A"])==1 and s.events["SYN-COMPANY-A"][0]["memo"]=="SYN call")
    copy_out=s.read(owner,"SYN-COMPANY-A")
    copy_out[0]["memo"]="altered copy"
    ok("read returns a copy",s.read(owner,"SYN-COMPANY-A")[0]["memo"]=="SYN call")
    admin=s.context("SYN-ADMIN-A","SYN-SESSION-ADMIN-A")
    denied("admin without grant read",lambda:s.read(admin,"SYN-COMPANY-A"),"EXPLICIT_GRANT_REQUIRED")
    s.grant_for_offline_test("SYN-COMPANY-A","SYN-ADMIN-A","contact:read")
    ok("admin read only grant works",len(s.read(admin,"SYN-COMPANY-A"))==1)
    denied("admin cannot append on read grant",lambda:s.append(admin,"SYN-COMPANY-A","SYN-AR-A","SYN-EV3",1,{"memo":"x"}),"EXPLICIT_GRANT_REQUIRED")
    accountant=s.context("SYN-ACC-A","SYN-SESSION-ACC-A")
    denied("accounting no automatic privileges",lambda:s.read(accountant,"SYN-COMPANY-A"),"EXPLICIT_GRANT_REQUIRED")
    s.grant_for_offline_test("SYN-COMPANY-A","SYN-ACC-A","contact:read","contact:append")
    ok("accounting opt-in read",len(s.read(accountant,"SYN-COMPANY-A"))==1)
    ok("accounting opt-in append",s.append(accountant,"SYN-COMPANY-A","SYN-AR-A","SYN-EV3",1,{"memo":"SYN accounting"})["revision"]==2)
    employee=s.context("SYN-EMP-A","SYN-SESSION-EMP-A")
    s.grant_for_offline_test("SYN-COMPANY-A","SYN-EMP-A","contact:read","contact:append")
    denied("employee cannot read even with injected grant",lambda:s.read(employee,"SYN-COMPANY-A"),"ROLE_INELIGIBLE")
    denied("employee cannot append even with injected grant",lambda:s.append(employee,"SYN-COMPANY-A","SYN-AR-A","SYN-EV4",2,{"memo":"x"}),"ROLE_INELIGIBLE")
    # Revoke, role changes, multi-membership, feature off, company off.
    s.revoke_session_for_offline_test("SYN-SESSION-ADMIN-A")
    denied("revoked session read blocked",lambda:s.read(admin,"SYN-COMPANY-A"),"SESSION_INVALID_OR_REVOKED")
    denied("revoked session write blocked",lambda:s.append(admin,"SYN-COMPANY-A","SYN-AR-A","SYN-EV4",2,{"memo":"x"}),"SESSION_INVALID_OR_REVOKED")
    s.members.append({"company":"SYN-COMPANY-B","user":"SYN-OWNER-A","role":"owner","status":"active"})
    denied("ambiguous active memberships blocked",lambda:s.read(owner,"SYN-COMPANY-A"),"COMPANY_MEMBERSHIP_INVALID_OR_AMBIGUOUS")
    s.members.pop()
    s.members[0]["status"]="inactive"
    denied("former owner blocked",lambda:s.read(owner,"SYN-COMPANY-A"),"COMPANY_MEMBERSHIP_INVALID_OR_AMBIGUOUS")
    s.members[0]["status"]="active"
    s.members[0]["role"]="employee"
    denied("role demotion enforces current role",lambda:s.read(owner,"SYN-COMPANY-A"),"ROLE_INELIGIBLE")
    s.members[0]["role"]="owner"
    s.companies["SYN-COMPANY-A"]["feature"]=False
    denied("feature off blocks read",lambda:s.read(owner,"SYN-COMPANY-A"),"COMPANY_OR_FEATURE_DISABLED")
    denied("feature off blocks append",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV4",2,{"memo":"x"}),"COMPANY_OR_FEATURE_DISABLED")
    s.companies["SYN-COMPANY-A"]["feature"]=True
    s.companies["SYN-COMPANY-A"]["active"]=False
    denied("company inactive blocks read",lambda:s.read(owner,"SYN-COMPANY-A"),"COMPANY_OR_FEATURE_DISABLED")
    s.companies["SYN-COMPANY-A"]["active"]=True
    s.grants[("SYN-COMPANY-A","SYN-OWNER-A")].remove("contact:append")
    denied("append grant revoked immediately",lambda:s.append(owner,"SYN-COMPANY-A","SYN-AR-A","SYN-EV4",2,{"memo":"x"}),"EXPLICIT_GRANT_REQUIRED")
    s.grant_for_offline_test("SYN-COMPANY-A","SYN-OWNER-A","contact:read","contact:append")
    ok("prior events remain after revocation tests",len(s.events["SYN-COMPANY-A"])==2)
    ok("other company still empty",len(s.events["SYN-COMPANY-B"])==0)
    # Concurrent stale revision - only 1 succeeds.
    newService=SyntheticContactService()
    newService.grant_for_offline_test("SYN-COMPANY-A","SYN-OWNER-A","contact:read","contact:append")
    barrier=Barrier(2)
    def worker(i):
        barrier.wait(timeout=5)
        try: return newService.append(newService.context(),"SYN-COMPANY-A","SYN-AR-A",f"SYN-C-EV-{i}",0,{"memo":f"SYN-{i}"})
        except Denied as e: return str(e)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures=[pool.submit(worker,i) for i in [1,2]]
        outcomes=[x.result(timeout=10) for x in futures]
    ok("two threads one winner one CAS conflict",sum(isinstance(r,dict) for r in outcomes)==1 and outcomes.count("CAS_CONFLICT")==1)
    ok("concurrency no lost update",newService.revisions["SYN-COMPANY-A"]==1 and len(newService.events["SYN-COMPANY-A"])==1)
    ok("no business record write methods",not any(hasattr(newService,n) for n in ("update_erp","update_bank","delete_event","write_invoice","write_salary")))
    return checks

if __name__=="__main__":
    result=run_tests()
    print(json.dumps({"stage":"K64-F3.18","outcome":"PASS_OFFLINE_SYNTHETIC_ONLY","checks":len(result),
       "real_sql_executions":0,"github_writes":0,"production_data_writes":0,
       "live_session_or_rls_tests":"NOT_RUN","f4_release":"NO_GO", "details":result},ensure_ascii=False,indent=2))
