#!/usr/bin/env python3
"""K57.1 source-authentic preview with fake examples only.

Uses exact candidate payment-calendar-k50.js, payment-reality-k57.js and
payment-reality-k57.css. Generates a STATIC, self-contained no-script HTML and
PNG screenshots for 1440/390/320 widths. No auth, Store, Supabase, real data.
"""
import argparse
import copy
import html
import json
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
DATES_JS=(ROOT/'assets/js/payment-calendar-k50.js').read_text(encoding='utf-8')
REALITY_JS=(ROOT/'assets/js/payment-reality-k57.js').read_text(encoding='utf-8')
REALITY_CSS=(ROOT/'assets/css/payment-reality-k57.css').read_text(encoding='utf-8')

FAKE={
 'meta': {'updatedAt':'2026-12-06T00:00:00.000Z','k57Synthetic':True},
 'customers':[{
  'id':'SYN-C','name':'範例建設（虛構）',
  'paymentCalendar':{
    'schema':'kushe-payment-calendar-v1','enabled':True,
    'cutoffs':'5,25','payments':'15,30','monthOffset':1,
    'weekend':'none','reminderDays':3,'note':'僅限 K57.1 虛構預覽'
  }
 }],
 'projects':[
  {'id':'SYN-L','name':'範例 L 區（虛構）','customer':'SYN-C',
   'paymentCalendarMode':'inherit','status':'進行中'},
  {'id':'SYN-M','name':'範例 M 區（虛構）','customer':'SYN-C',
   'paymentCalendarMode':'inherit','status':'進行中'}
 ],
 'billings':[
  {'id':'SYN-B1','number':'SYN-B20261105','receivableId':'SYN-AR1',
   'project':'SYN-L','customer':'SYN-C','date':'2026-11-05','retentionAmount':1000},
  {'id':'SYN-B2','number':'SYN-B20261125','receivableId':'SYN-AR2',
   'project':'SYN-L','customer':'SYN-C','date':'2026-11-25','dueDate':'2026-12-30',
   'retentionAmount':0},
  {'id':'SYN-B3','number':'SYN-B20261205','receivableId':'SYN-AR3',
   'project':'SYN-M','customer':'SYN-C','date':'2026-12-05','retentionAmount':0},
  {'id':'SYN-B4','number':'SYN-B20261225','receivableId':'SYN-AR4',
   'project':'SYN-M','customer':'SYN-C','date':'2026-12-25','dueDate':'2027-01-30','retentionAmount':0}
 ],
 'receivables':[
  {'id':'SYN-AR1','billingId':'SYN-B1','project':'SYN-L','customer':'SYN-C',
   'sourceNo':'SYN-B20261105','date':'2026-11-05','amount':9000,
   'received':5000,'retention':1000,'retentionReceived':200},
  {'id':'SYN-AR2','billingId':'SYN-B2','project':'SYN-L','customer':'SYN-C',
   'sourceNo':'SYN-B20261125','date':'2026-11-25','dueDate':'2026-12-30',
   'amount':6000,'received':6000,'retention':0,'retentionReceived':0},
  {'id':'SYN-AR3','billingId':'SYN-B3','project':'SYN-M','customer':'SYN-C',
   'sourceNo':'SYN-B20261205','date':'2026-12-05',
   'amount':14000,'received':2500,'retention':0,'retentionReceived':0},
  {'id':'SYN-AR4','billingId':'SYN-B4','project':'SYN-M','customer':'SYN-C',
   'sourceNo':'SYN-B20261225','date':'2026-12-25','dueDate':'2027-01-30',
   'amount':7000,'received':0,'retention':0,'retentionReceived':0}
 ],
 'receipts':[
  {'id':'SYN-R1','receivableId':'SYN-AR1','date':'2026-12-03',
   'amount':5000,'fee':0,'netAmount':5000,'bankTransactionId':'SYN-T1'},
  {'id':'SYN-R2','receivableId':'SYN-AR2','date':'2026-12-04',
   'amount':6000,'fee':0,'netAmount':6000,'bankTransactionId':'SYN-T2'},
  # Missing bank source for SYN-AR3 must display WAITING FOR REVIEW, not cash received.
  {'id':'SYN-R3','receivableId':'SYN-AR3','date':'2026-12-05',
   'amount':2500,'fee':0,'netAmount':2500}
 ],
 'retentionReceipts':[
  {'id':'SYN-RET1','receivableId':'SYN-AR1','date':'2026-12-04',
   'amount':200,'fee':0,'netAmount':200,'bankTransactionId':'SYN-TR1'}
 ],
 'bankTransactions':[
  {'id':'SYN-T1','sourceType':'receipt','sourceId':'SYN-R1',
   'receiptId':'SYN-R1','direction':'in','amount':5000},
  {'id':'SYN-T2','sourceType':'receipt','sourceId':'SYN-R2',
   'receiptId':'SYN-R2','direction':'in','amount':6000},
  {'id':'SYN-TR1','sourceType':'retention_receipt','sourceId':'SYN-RET1',
   'retentionReceiptId':'SYN-RET1','direction':'in','amount':200}
 ]
}
BASE_STYLE="""
*,*::before,*::after{box-sizing:border-box}
body{margin:0;padding:20px;background:#f1f5fb;color:#173455;
 font-family:system-ui,-apple-system,'Noto Sans TC','Microsoft JhengHei',sans-serif}
.preview-banner{margin:0 auto 14px;max-width:1220px;background:#fff;
 border:1px solid #dce6f1;border-radius:10px;padding:14px 16px}
.preview-banner h1{margin:0 0 7px;font-size:1.14rem}
.preview-banner p{margin:0;color:#65788f;font-size:.85rem;line-height:1.7}
#dashboard{max-width:1220px;margin:auto}
#dashboard>.k57-panel{background:#fff;border:1px solid #dce6f1;
 border-radius:12px;box-shadow:0 1px 3px #0c24410a}
.commission-secondary{background:#f6f9fc;border:1px solid #b9cee3;
 border-radius:8px;padding:9px 13px;font-weight:650;font:inherit;color:#225779}
.commission-secondary:disabled{opacity:.56;cursor:not-allowed}
@media(max-width:480px){body{padding:7px}.preview-banner{padding:12px}}
"""
TEMPLATE='''<!doctype html><html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>K57.1｜建商放款追蹤預覽（全部虛構）</title>
<style>__BASE__\n__REALITY__</style></head>
<body><header class="preview-banner"><h1>K57.1｜建商放款與實際收款（候選預覽）</h1>
<p><strong>全部為虛構資料</strong>：非正式站、非真實請款或銀行餘額；本頁不含任何程式碼、登入、同步或儲存功能。可展開或收合案場卡片。</p>
</header><section id="dashboard">__CONTENT__</section></body></html>'''

def main():
 parser=argparse.ArgumentParser()
 parser.add_argument('--output',type=Path,required=True)
 args=parser.parse_args()
 out=args.output.resolve()
 out.mkdir(parents=True,exist_ok=True)
 evidence={'status':'RUNNING','checks':[],'failures':[],
  'synthetic':True,'realUserBackupRead':False,'externalRequests':[],
  'applicationWriteCount':0,'source':'K57 actual JS/CSS, static mock HTML'}
 def check(label,actual):
  evidence['checks'].append({'name':label,'passed':bool(actual)})
  if not actual:evidence['failures'].append(label)
 with sync_playwright() as runtime:
  browser=runtime.chromium.launch(headless=True)
  try:
   for label,(width,height) in {
    'desktop':(1440,900),'mobile':(390,844),'mobile-narrow':(320,640)
   }.items():
    context=browser.new_context(viewport={'width':width,'height':height},
      locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
    try:
     page=context.new_page()
     page.route('**/*',lambda route: evidence['externalRequests'].append(route.request.url) or route.abort())
     page.set_content(TEMPLATE.replace('__BASE__',BASE_STYLE)
       .replace('__REALITY__',REALITY_CSS).replace('__CONTENT__',''),wait_until='load')
     page.add_script_tag(content=DATES_JS)
     page.add_script_tag(content=REALITY_JS)
     before=copy.deepcopy(FAKE)
     results=page.evaluate('d=>KushePaymentReality.project(d,KushePaymentCalendar,{today:"2026-12-06"})',FAKE)
     by_id={item['id']:item for item in results}
     check(label+' four distinct original invoices',len(results)==4 and len(by_id)==4)
     check(label+' inferred builder due is tagged estimated',
       by_id['SYN-AR1']['dueDate']=='2026-12-15' and by_id['SYN-AR1']['dueKind']=='建商週期預估')
     check(label+' partial receipt & retention remain separate',
       by_id['SYN-AR1']['outstanding']==4000 and by_id['SYN-AR1']['retentionDue']==800)
     check(label+' verified bank credit is exact',
       by_id['SYN-AR1']['bankCredit']==5000 and by_id['SYN-AR1']['retentionCredit']==200)
     check(label+' paid original is settled without affecting other invoice',
       by_id['SYN-AR2']['status']=='本期已沖銷' and by_id['SYN-AR2']['outstanding']==0)
     check(label+' missing bank source remains a REVIEW',
       by_id['SYN-AR3']['status']=='待核對' and by_id['SYN-AR3']['bankCredit']==0)
     check(label+' future original date follows explicitly saved AR due',
       by_id['SYN-AR4']['dueDate']=='2027-01-30' and by_id['SYN-AR4']['dueConfirmed'])
     check(label+' input synthetic snapshot unchanged',FAKE==before)
     page.evaluate('''data=>{
       const host=document.querySelector('#dashboard');
       KushePaymentReality.mount(host,data,{calendar:KushePaymentCalendar,today:'2026-12-06'});
       host.querySelectorAll('details.k57-project-group').forEach(x=>x.open=true);
       const btn=host.querySelector('[data-k57-ar-open]');
       if(btn){btn.disabled=true;btn.title='僅預覽，非正式系統';}
     }''',FAKE)
     panel=page.locator('#dashboard > .k57-panel')
     check(label+' all four document cards visible',panel.locator('[data-k57-ar]').count()==4)
     check(label+' grouped as 2 job sites',panel.locator('details.k57-project-group').count()==2)
     measure=page.evaluate('''()=>{
       const p=document.querySelector('#dashboard > .k57-panel');
       const r=p.getBoundingClientRect();
       return {screenWidth:innerWidth,scrollWidth:document.documentElement.scrollWidth,
         panelLeft:r.left,panelRight:r.right,
         badgeCount:p.querySelectorAll('.k57-status').length};
     }''')
     check(label+' no horizontal overflow at target width',
       measure['scrollWidth']<=width+1 and measure['panelLeft']>=-1
         and measure['panelRight']<=width+1)
     file=out/('k57-1-'+label+'-all-fake-cases.png')
     panel.screenshot(path=str(file),animations='disabled',timeout=20000)
     evidence.setdefault('screenshots',[]).append({
       'name':file.name,'width':width,'height':height,'layout':measure})
     if label=='desktop':
      rendered=panel.evaluate('el=>el.outerHTML')
      content=TEMPLATE.replace('__BASE__',BASE_STYLE).replace('__REALITY__',REALITY_CSS).replace('__CONTENT__',rendered)
      htmlfile=out/'K57_1_FAKE_DATA_OFFLINE_PREVIEW.html'
      htmlfile.write_text(content,encoding='utf-8')
      check('self-contained offline preview has no executable JavaScript nor remote resources',
        '<script' not in content.lower() and '<iframe' not in content.lower() and
        'https://' not in content and 'SYN-B20261105' in content)
    finally:
     context.close()
  finally:browser.close()
 evidence['passCount']=sum(x['passed'] for x in evidence['checks'])
 evidence['failCount']=len(evidence['failures'])
 evidence['status']='PASS' if evidence['failCount']==0 and not evidence['externalRequests'] else 'FAIL'
 (out/'K57_1_PREVIEW_RESULT.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
 print(json.dumps({k:evidence[k] for k in ['status','passCount','failCount','failures','externalRequests','screenshots']},ensure_ascii=False,indent=2),flush=True)
 return 0 if evidence['status']=='PASS' else 1

if __name__=='__main__':
 raise SystemExit(main())
