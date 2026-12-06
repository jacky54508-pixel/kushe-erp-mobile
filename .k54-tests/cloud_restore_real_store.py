#!/usr/bin/env python3
"""K54 isolated actual Store + CloudSync manual restore; synthetic records only.

Live application's erp-store.js and cloud-sync.js; real Chromium IndexedDB,
real backup download handoff, official restore/verify pipeline and reopening.
The only network stand-in is a reserved .invalid CloudSync HTTP transport.
Do not load user backup, production URLs, tokens, or Supabase services.
"""
import argparse
import json
import sys
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k28-tests'))
sys.path.insert(0,str(ROOT/'.k38-tests'))
import k28_browser_store as base
import device_mode as k38

SOURCES=('assets/js/erp-store.js','assets/js/cloud-sync.js','assets/js/settings.js')
REMOTE_NOTE='SYN-K54-RESTORED-REMOTE-CUSTOMER-NOTE'
REMOTE_TIME='2026-12-07T02:03:04.000Z'
SET_REMOTE=r'''() => {
 if(!location.hostname.includes('127.0.0.1'))throw Error('K54_LOOPBACK_REQUIRED');
 const remote=JSON.parse(JSON.stringify(window.__k38Remote.data));
 remote.customers[0].note='SYN-K54-RESTORED-REMOTE-CUSTOMER-NOTE';
 remote.meta.updatedAt='2026-12-07T02:03:04.000Z';
 window.__k38Remote.data=remote;
 window.__k38Remote.updated_at='2026-12-07T02:03:04.000Z';
 window.__k38Remote.sync_version=8;
 return {customer:remote.customers[0],revision:remote.meta.businessSnapshotRevision,
   collections:Object.fromEntries(['customers','projects','billings','receivables','payroll',
     'salaryPayments','bankTransactions','receipts','invoices'].map(key=>[key,remote[key]?.length||0]))};
}'''

def prepare(browser,server,report,name, trusted=True):
 ctx=browser.new_context(service_workers='block',accept_downloads=True,timezone_id='Asia/Taipei',locale='zh-TW')
 page,before_boot=base.boot(ctx,server,report,name)
 k38.mount(page,server,base.public(page),trusted=trusted)
 report.check(name+' mounts original Store+CloudSync without changing primary',base.raw(page)['idb']==before_boot['idb'])
 before=base.raw(page)
 expected=page.evaluate(SET_REMOTE)
 report.check(name+' remote fixture retains synthetic identity',expected['customer']['id'].startswith('SYN-K28-'))
 report.check(name+' CloudSync active mode matches test',page.evaluate('()=>KusheCloudSync.deviceSecurityStatus().trusted')==trusted)
 return ctx,page,before,expected

def start(page):
 page.evaluate("""() => {
  window.__k54RestoreDone=null;
  window.__k54RestoreError=null;
  void window.KusheCloudSync.restoreRemote().then(
    value=>{window.__k54RestoreDone=value},
    error=>{window.__k54RestoreError=String(error)}
  );
 }""")

def finished(page):
 page.wait_for_function('()=>window.__k54RestoreDone!==null || window.__k54RestoreError!==null',timeout=12000)
 return page.evaluate('()=>({done:window.__k54RestoreDone,error:window.__k54RestoreError})')

def check_durable_main(report,label,page,previous):
 current=base.raw(page)
 report.check(label+' preserves original durable primary',current['idb']['main']==previous['idb']['main'])
 for key in ['KuSheERP25_EMERGENCY','KuSheERP25_LOCAL_COMMIT_TOKEN','KuSheERP25_RECEIPT_COMMIT_VERSION']:
  report.check(label+' preserves '+key,current['local'].get(key)==previous['local'].get(key))

def trusted_restore(browser,server,report):
 name='trusted-remote-newer-two-step-restore'
 ctx,page,before,expected=prepare(browser,server,report,name)
 try:
  status=page.evaluate('()=>KusheCloudSync.inspect()')
  report.check(name+' remote newer classified as restorable',status['code']=='REMOTE_NEWER' and status['canRestore'],status)
  start(page)
  confirmation=page.locator('#cloudRestoreConfirmLayer [data-cloud-restore-confirm]')
  confirmation.wait_for(state='visible',timeout=9000)
  with page.expect_download(timeout=14000) as download:
   confirmation.click()
  d=download.value
  result=finished(page)
  report.check(name+' starts only a safety-backup handoff, no immediate overwrite',
    result['error'] is None and result['done']['backupReady'] is True and
    result['done']['code']=='REMOTE_NEWER',result)
  report.check(name+' pre-restore backup filename is dedicated',
    d.suggested_filename.startswith('KusheERP_pre_cloud_restore_') and d.suggested_filename.endswith('.json'))
  downloaded=json.loads(Path(d.path()).read_text(encoding='utf-8'))
  report.check(name+' backup file contains original complete synthetic business state',
    downloaded.get('customers')==before['idb']['main']['customers'] and
    downloaded.get('billings')==before['idb']['main']['billings'] and
    downloaded.get('salaryPayments')==before['idb']['main']['salaryPayments'])
  check_durable_main(report,name+' handoff',page,before)
  report.check(name+' remote transport was read-only',page.evaluate('()=>__k38Requests.every(r=>r.method==="GET")'))

  # Second explicit action: the production code rechecks remote and local
  # fingerprints, performs real Store.replaceSnapshot, then reloads the page.
  start(page)
  confirmation.wait_for(state='visible',timeout=9000)
  report.check(name+' second confirmation explicitly requires backup completion',
      page.locator('#cloudRestoreConfirmTitle').inner_text()=='確認雲端覆蓋')
  with page.expect_navigation(wait_until='load',timeout=18000):
   confirmation.click()
  saved=base.raw(page)
  state=saved['idb'].get('main') or {}
  report.check(name+' actual IndexedDB replaced with verified remote customer',
    state.get('customers',[{}])[0].get('note')==REMOTE_NOTE)
  for key,count in expected['collections'].items():
   report.check(name+' restored business collection '+key+' preserves record count',
     len(state.get(key,[]))==count,{'expected':count,'observed':len(state.get(key,[]))})
  report.check(name+' restore creates single auditable source action',
    state.get('audit',[{}])[0].get('action')=='使用者確認雲端快照還原')
  report.check(name+' new primary and emergency mirror agree',
    json.loads(saved['local']['KuSheERP25_EMERGENCY'])==state)
  report.check(name+' no uncommitted cloud apply fence remains',
    page.evaluate("()=>localStorage.getItem('kushe_erp_cloud_apply_pending_v1')") is None)
  page.add_script_tag(url=server.origin+'/assets/js/erp-store.js')
  reloaded=base.call(page,'load')
  report.check(name+' original Store reloads restored IndexedDB without exception',reloaded['ok'],reloaded if not reloaded['ok'] else None)
  report.check(name+' reopened Store still has remote customer and all billings',
    base.public(page)['customers'][0]['note']==REMOTE_NOTE and
    base.public(page)['billings']==state['billings'])
  report.case(name)
 finally:
  ctx.close()

def temporary_refusal(browser,server,report):
 name='temporary-device-must-refuse-restore'
 ctx,page,before,expected=prepare(browser,server,report,name,trusted=False)
 try:
  result=page.evaluate('()=>KusheCloudSync.restoreRemote()')
  report.check(name+' actual CloudSync rejects restore without trust',
    result['code']=='DEVICE_TRUST_REQUIRED',result)
  check_durable_main(report,name,page,before)
  report.check(name+' no cloud POST',page.evaluate('()=>__k38Requests.every(x=>x.method==="GET")'))
  report.case(name)
 finally:ctx.close()

def remote_race_refusal(browser,server,report):
 name='remote-change-during-second-step-fail-closed'
 ctx,page,before,expected=prepare(browser,server,report,name)
 try:
  first=page.evaluate('()=>KusheCloudSync.inspect()')
  report.check(name+' initial preflight restorable',first['code']=='REMOTE_NEWER')
  start(page)
  button=page.locator('#cloudRestoreConfirmLayer [data-cloud-restore-confirm]')
  button.wait_for(state='visible',timeout=9000)
  with page.expect_download(timeout=14000):button.click()
  result=finished(page)
  report.check(name+' backup handoff required before any overwrite',
               result['done']['backupReady'] is True,result)
  check_durable_main(report,name+' before race',page,before)
  # Begin second explicit confirmation while original remote version still matches.
  # Mutate the synthetic remote *after* preflight but *before* user approval,
  # so the real app's post-confirmation CAS/version check must reject it.
  start(page)
  button.wait_for(state='visible',timeout=9000)
  report.check(name+' second step requires explicit confirmation',page.locator('#cloudRestoreConfirmTitle').inner_text()=='確認雲端覆蓋')
  page.evaluate("()=>{__k38Remote.sync_version+=1;__k38Remote.data.customers[0].note='SYN-K54-RACE-NEWER';__k38Remote.data.meta.updatedAt='2026-12-07T03:03:04.000Z';__k38Remote.updated_at='2026-12-07T03:03:04.000Z'}")
  button.click()
  result=finished(page)
  report.check(name+' detects changed remote and stops without writes',
    result['error'] is None and result['done']['code'] in ('RESTORE_RACE_BLOCKED','RESTORE_BLOCKED'),result)
  check_durable_main(report,name,page,before)
  report.check(name+' no cloud writes',page.evaluate('()=>__k38Requests.every(x=>x.method==="GET")'))
  report.case(name)
 finally:ctx.close()

def main():
 args=argparse.ArgumentParser()
 args.add_argument('--output',type=Path,required=True)
 args.add_argument('--only',choices=['all','trusted','temporary','race'],default='all')
 opts=args.parse_args()
 report=base.Report(opts.output)
 report.data.update(schema='kushe-k54-cloud-restore-exact-source-v1',sourceMain='53afe54dc22b7bfadf9124f18220bb9711704c28',
    productionDataTouched=False,productionServicesConnected=False,realUserBackupUsed=False,
    publishGate='BLOCKED',runner='Playwright isolated Chromium with original Store and CloudSync code')
 try:
  with base.Server((ROOT/SOURCES[0]).read_bytes(),ROOT,extra=list(SOURCES[1:])) as server, sync_playwright() as runtime:
   browser=runtime.chromium.launch(headless=True)
   try:
    if opts.only in ('all','temporary'):temporary_refusal(browser,server,report)
    if opts.only in ('all','race'):remote_race_refusal(browser,server,report)
    if opts.only in ('all','trusted'):trusted_restore(browser,server,report)
   finally:browser.close()
  report.check('all browser requests restricted to isolated local fixture',not report.data['externalRequests'],report.data['externalRequests'])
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

if __name__=='__main__':
 raise SystemExit(main())
