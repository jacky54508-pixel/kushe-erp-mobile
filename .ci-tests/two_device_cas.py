#!/usr/bin/env python3
"""K55: two wholly independent Chromium profiles with the real Store/CloudSync.

Both share ONE synthetic atomic CAS cloud backend through a Python exposed
browser binding, not a real HTTPS destination. No business method is replaced.
No real credentials, real user backup, or production host is opened.
"""
import argparse
import copy
import json
import sys
import threading
import traceback
from datetime import datetime,timezone,timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k28-tests'))
sys.path.insert(0,str(ROOT/'.k38-tests'))
import k28_browser_store as base
import device_mode as device

APP_JS=('assets/js/erp-store.js','assets/js/cloud-sync.js','assets/js/settings.js')
A_NOTE='SYN-K55-DEVICE-A-NEWER'
B_NOTE='SYN-K55-DEVICE-B-STALE'
BRIDGE=r'''() => {
 window.__k55Requested=[];
 window.fetch=async (url, options={}) => {
  const value=String(url);
  if(!value.startsWith('https://synthetic-k38.invalid/rest/v1/'))
   throw Error('SYN_K55_NETWORK_BLOCKED');
  const method=options.method||'GET';
  const body=options.body ? JSON.parse(options.body) : null;
  window.__k55Requested.push({method,path:new URL(value).pathname});
  const result=await window.__k55SharedBackend({url:value,method,body});
  return new Response(JSON.stringify(result.payload),{
    status:result.status||200,headers:{'Content-Type':'application/json'}
  });
 };
}'''

class SharedCAS:
 def __init__(self,data):
  self.row={'data':copy.deepcopy(data),'sync_version':7,
            'updated_at':'2026-12-02T00:00:00.000Z',
            'last_writer_mode':'trusted','last_base_sync_version':6}
  self.lock=threading.Lock()
  self.requests=[]
 def handle(self,request):
  with self.lock:
   method=request.get('method')
   path=request.get('url','').split('rest/v1/',1)[-1].split('?',1)[0]
   if method=='GET' and path=='erp_states':
    self.requests.append({'method':'GET','version':self.row['sync_version']})
    return {'payload':[copy.deepcopy(self.row)]}
   if method=='POST' and path in ('rpc/erp_state_cas_write_v2','rpc/erp_state_cas_write_v3'):
    body=request.get('body') or {}
    expected=body.get('expected_sync_version')
    before=self.row['sync_version']
    if str(expected)!=str(before):
     self.requests.append({'method':'POST','status':'CONFLICT','expected':expected,'actual':before})
     return {'payload':[{'status':'CONFLICT','sync_version':before,
           'updated_at':self.row['updated_at'],
           'last_writer_mode':self.row['last_writer_mode'],
           'last_base_sync_version':self.row['last_base_sync_version']}]}
    if body.get('writer_mode') not in ('trusted','temporary'):
     raise RuntimeError('SYN_K55_WRITER_MODE_INVALID')
    version=before+1
    stamp=(datetime(2026,12,7,tzinfo=timezone.utc)+timedelta(seconds=version)).isoformat().replace('+00:00','Z')
    self.row={'data':copy.deepcopy(body.get('new_data')),
      'sync_version':version,'updated_at':stamp,
      'last_writer_mode':body['writer_mode'],'last_base_sync_version':before}
    self.requests.append({'method':'POST','status':'APPLIED','expected':expected,'actual':version})
    return {'payload':[{'status':'APPLIED','sync_version':version,'updated_at':stamp,
      'last_writer_mode':body['writer_mode'],'last_base_sync_version':before}]}
   raise RuntimeError('SYN_K55_UNEXPECTED_METHOD '+str(method)+' '+path)

def install_second(context,server,report,source_raw):
 # A committed Store snapshot is backed by more than the 'main' key. Copy
 # the COMPLETE synthetic IndexedDB / Emergency / transaction-token layers
 # from the owned first profile into a fresh second profile, before Store JS
 # loads, rather than constructing an internally inconsistent half-clone.
 base.restrict(context,server,report,'device-B')
 page=base.open_page(context,server)
 cloned=page.evaluate(r'''async src=>{
   if(location.hostname!=='127.0.0.1'||!src?.idb?.main?.meta?.k28Synthetic)
     throw Error('K55_SYNTHETIC_RAW_ONLY');
   if(localStorage.length||sessionStorage.length||(await indexedDB.databases()).length)
     throw Error('K55_FRESH_SECOND_PROFILE_REQUIRED');
   const db=await new Promise((resolve,reject)=>{
     const q=indexedDB.open('KuSheERP25_Core34_DB',1);
     q.onupgradeneeded=()=>q.result.createObjectStore('erp');
     q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
   });
   try {
     await new Promise((resolve,reject)=>{
       const tx=db.transaction('erp','readwrite'),store=tx.objectStore('erp');
       for(const [key,value] of Object.entries(src.idb)){
         if(value!==null&&value!==undefined)store.put(value,key);
       }
       tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
     });
   }finally{db.close();}
   for(const [key,value] of Object.entries(src.local)){
     if(value!==null&&value!==undefined)localStorage.setItem(key,value);
   }
   for(const [key,value] of Object.entries(src.session)){
     if(value!==null&&value!==undefined)sessionStorage.setItem(key,value);
   }
   return true;
 }''',source_raw)
 report.check('device B clones all committed synthetic storage layers into fresh independent context',cloned is True)
 page.add_script_tag(url=server.origin+'/assets/js/erp-store.js')
 loaded=base.call(page,'load')
 report.check('device B actual Store loads byte-consistent committed snapshot',loaded['ok'],loaded if not loaded['ok'] else None)
 report.check('two independent IndexedDB stores hold identical starting record sets',
  base.public(page)==source_raw['idb']['main'])
 return page

def apply_bridge(page,shared):
 page.expose_function('__k55SharedBackend',shared.handle)
 page.evaluate(BRIDGE)
 # k38.mount already owns the single native confirmation handler.
 # Do not register a second handler or Chromium may report dialog double-accept.

def change_customer(page,note):
 out=base.call(page,'saveCustomer',{'name':base.CUSTOMER,'note':note},base.CUSTOMER)
 if not out['ok']:raise RuntimeError('synthetic Store write failed: '+str(out))
 return page.evaluate("()=>KuSheERPStore.getState().customers.find(c=>c.id==='SYN-K28-CUSTOMER')?.note")

def run(browser,server,report):
 ctx_a=browser.new_context(service_workers='block',timezone_id='Asia/Taipei',locale='zh-TW')
 ctx_b=browser.new_context(service_workers='block',timezone_id='Asia/Taipei',locale='zh-TW')
 try:
  page_a,before_a=base.boot(ctx_a,server,report,'device-A')
  original=base.public(page_a)
  page_b=install_second(ctx_b,server,report,base.raw(page_a))
  device.mount(page_a,server,original,trusted=True)
  device.mount(page_b,server,original,trusted=True)
  shared=SharedCAS(page_a.evaluate('()=>JSON.parse(JSON.stringify(__k38Remote.data))'))
  apply_bridge(page_a,shared);apply_bridge(page_b,shared)
  report.check('both original CloudSync instances explicitly trusted',
   all(p.evaluate('()=>KusheCloudSync.deviceSecurityStatus().trusted') for p in [page_a,page_b]))
  original_hashes=page_a.evaluate('()=>JSON.stringify({banks:KuSheERPStore.getState().banks,billings:KuSheERPStore.getState().billings,payroll:KuSheERPStore.getState().payroll})')
  for name,page in [('A',page_a),('B',page_b)]:
   baseline=page.evaluate('()=>KusheCloudSync.inspect()')
   report.check('device '+name+' initial data matches same remote snapshot',
    baseline['code']=='SYNCED',baseline)
   start=page.evaluate('()=>KusheCloudSync.startAutoBackup()')
   report.check('device '+name+' obtains independently verified auto CAS baseline',
    start['code'] in ('ARMED','AUTO_SYNCED'),start)

  report.check('device A writes only own local synthetic customer record',change_customer(page_a,A_NOTE)==A_NOTE)
  report.check('device B writes distinct local record independently',change_customer(page_b,B_NOTE)==B_NOTE)
  report.check('each device retains independent local record in memory',
   page_a.evaluate("()=>KuSheERPStore.getState().customers[0].note")==A_NOTE and
   page_b.evaluate("()=>KuSheERPStore.getState().customers[0].note")==B_NOTE)
  report.check('shared cloud before upload retains original customer',shared.row['data']['customers'][0]['note'] not in (A_NOTE,B_NOTE))

  # Device A explicitly confirms a manual upload. Device B was already
  # locally edited against the original version and must never auto-overwrite A.
  a_out=page_a.evaluate('()=>KusheCloudSync.uploadLocal()')
  report.check('device A first verified CAS upload completes',a_out['code']=='UPLOAD_COMPLETE',a_out)
  report.check('only A was applied to single shared remote copy',
   shared.row['sync_version']==8 and shared.row['data']['customers'][0]['note']==A_NOTE)
  report.check('device B originally stored draft remains untouched',
   page_b.evaluate("()=>KuSheERPStore.getState().customers[0].note")==B_NOTE)

  # The original auto-backup timer takes 8 s. Waiting for the real timer
  # deliberately exercises the original CloudSync autoBackupOperation checks.
  page_b.wait_for_function("()=>['CONFLICT','RACE_BLOCKED','TRUSTED_PRIORITY_AVAILABLE'].includes(KusheCloudSync.autoStatus().code)",timeout=18000)
  b_auto=page_b.evaluate('()=>KusheCloudSync.autoStatus()')
  report.check('stale device B auto upload stops on shared-version mismatch',
    b_auto['code'] in ('CONFLICT','RACE_BLOCKED'),b_auto)
  report.check('remote cloud still contains A and exactly one successful CAS',
   shared.row['data']['customers'][0]['note']==A_NOTE and
   sum(1 for req in shared.requests if req.get('status')=='APPLIED')==1)
  report.check('stale device B never emitted a successful overwrite request',
   not any(req.get('status')=='APPLIED' and req.get('expected')==8 for req in shared.requests))
  report.check('device B durable IndexedDB remains its own unsynced data',
   base.raw(page_b)['idb']['main']['customers'][0]['note']==B_NOTE)
  report.check('device A durable IndexedDB remains its own committed data',
   base.raw(page_a)['idb']['main']['customers'][0]['note']==A_NOTE)
  for name,page in [('A',page_a),('B',page_b)]:
   money=page.evaluate('()=>JSON.stringify({banks:KuSheERPStore.getState().banks,billings:KuSheERPStore.getState().billings,payroll:KuSheERPStore.getState().payroll})')
   report.check('device '+name+' bank/billing/payroll records remain byte identical',money==original_hashes)
  report.check('all browser cloud traffic went through shared offline backend',
   sum(len(p.evaluate('()=>__k55Requested')) for p in (page_a,page_b)) == len(shared.requests))
  report.save('SHARED_CAS_SUMMARY.json',{'schema':'k55-shared-cas-v1',
    'deviceStates':{'A':'UPLOAD_COMPLETE','B':b_auto['code']},
    'remoteVersion':shared.row['sync_version'],
    'successfulCAS':sum(1 for req in shared.requests if req.get('status')=='APPLIED'),
    'casRequests':[req for req in shared.requests if req['method']=='POST'],
    'productionTouched':False,'syntheticSource':True})
  report.case('two-distinct-Chromium-profiles-one-shared-atomic-CAS')
 finally:
  try:page_a.evaluate('()=>KusheCloudSync.stopAutoBackup()')
  except Exception:pass
  try:page_b.evaluate('()=>KusheCloudSync.stopAutoBackup()')
  except Exception:pass
  ctx_a.close();ctx_b.close()

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True)
 args=parser.parse_args()
 report=base.Report(args.output)
 report.data.update(schema='k55-real-two-browser-cas-v1',productionDataTouched=False,
    productionNetworkUsed=False,officialFilesModified=False,realUserBackupUsed=False,
    githubMain='53afe54dc22b7bfadf9124f18220bb9711704c28',
    publishGate='BLOCKED')
 try:
  with base.Server((ROOT/APP_JS[0]).read_bytes(),ROOT,extra=list(APP_JS[1:])) as server, sync_playwright() as runtime:
   browser=runtime.chromium.launch(headless=True)
   try:run(browser,server,report)
   finally:browser.close()
  report.check('all intercepted navigation and external browser requests were local loopback only',
    not report.data['externalRequests'],report.data['externalRequests'])
  report.check('no unhandled browser errors',not report.data['pageErrors'],report.data['pageErrors'])
  report.data['status']='PASS'
 except Exception:
  report.data['status']='FAIL'
  report.data['failures'].append(traceback.format_exc())
  traceback.print_exc()
 finally:
  report.flush()
  print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount','cases','failures')},ensure_ascii=False),flush=True)
 return 0 if report.data['status']=='PASS' else 1
if __name__=='__main__':raise SystemExit(main())
