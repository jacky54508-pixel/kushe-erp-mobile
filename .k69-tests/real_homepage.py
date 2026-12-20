#!/usr/bin/env python3
"""K79: exercise the real ERP index, line layout, filters and source details in an isolated browser.

The server is localhost-only, requests to all other hosts are blocked and
no real ERP credentials, IndexedDB contents or Supabase data are supplied.
Only synthetic in-memory records are passed to the existing read-only sources.
"""
from __future__ import annotations
import functools
import http.server
import json
import threading
import traceback
from pathlib import Path
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=Path('/tmp/k79-collection-layout')
OUT.mkdir(parents=True,exist_ok=True)
KEYS=['banks','receivables','payables','billings','receipts','payroll','salaryPayments',
      'projects','customers','vendors','dailyLogs','employees','materials',
      'attendance','quotations','commissions','invoices','materialUsages',
      'bankTransactions','retentionReceipts','projectCosts']

def fixture(case):
    data={key:[] for key in KEYS}
    data['settings']={}
    data['meta']={'billingAllowances':[],'updatedAt':'2026-12-17T00:00:00.000Z'}
    if case=='orphan':
        data['receivables']=[{
            'id':'FAKE-AR-01','billingId':'FAKE-BILL-01','customer':'FAKE-CUSTOMER',
            'project':'FAKE-PROJECT','amount':2000,'received':0,'outstanding':2000
        }]
    if case=='mixed':
        today=datetime.now(ZoneInfo('Asia/Taipei')).date()
        prior=(today.replace(day=1)-timedelta(days=1)).replace(day=1)
        issued=prior.isoformat()
        data['customers']=[
            {'id':'SYN-C-A','name':'虛構建商甲','paymentCalendar':{
                'enabled':True,'cutoffs':'10','payments':'30','monthOffset':0,
                'weekend':'none','reminderDays':3}},
            {'id':'SYN-C-B','name':'虛構建商乙'},
            {'id':'SYN-C-C','name':'虛構建商乙'}]
        data['projects']=[
            {'id':'SYN-P-A','name':'虛構案場甲','customer':'SYN-C-A','status':'進行中'},
            {'id':'SYN-P-B','name':'虛構案場乙','customer':'SYN-C-B','status':'進行中'},
            {'id':'SYN-P-D','name':'虛構案場丁','customer':'SYN-C-B','status':'進行中',
             'paymentCalendarMode':'disabled'},
            {'id':'SYN-P-C','name':'虛構案場丙','customer':'SYN-C-C','status':'進行中'}]
        def add(no,project,amount,due=None,retention=0,released=0):
            b,r='SYN-B-'+no,'SYN-AR-'+no
            c=next(p['customer'] for p in data['projects'] if p['id']==project)
            bill={'id':b,'number':no,'receivableId':r,'customer':c,'project':project,
                  'date':issued,'retentionAmount':retention}
            if retention:
                bill.update(total=amount,grossTotal=amount+retention,retentionReceived=released,
                            remainingRetention=retention-released)
            if due:bill['dueDate']=due
            data['billings'].append(bill)
            data['receivables'].append({'id':r,'billingId':b,'sourceNo':no,
                'customer':c,'project':project,'date':issued,'amount':amount,
                'received':0,'retention':retention,'retentionReceived':released})
            if retention:
                data['receivables'][-1].update(retentionAmount=retention,remainingRetention=retention-released,
                                                grossTotal=amount+retention)
            return data['receivables'][-1]
        add('SYN-CONFIRMED-1','SYN-P-A',30000,(today-timedelta(days=5)).isoformat(),retention=500)
        data['billings'][-1]['lines']=[{'house':1208,'item':'虛構修補 <A>','unit':'處',
                                       'qty':6,'price':5000,'subtotal':30000}]
        add('SYN-CONFIRMED-2','SYN-P-B',8100,(today-timedelta(days=3)).isoformat())
        add('SYN-ESTIMATED','SYN-P-A',550200)
        add('SYN-MISSING','SYN-P-B',20000)
        add('SYN-MISSING-2','SYN-P-D',3000)
        add('SYN-MISSING-3','SYN-P-C',7000)
        # Identical customer names must not cross-link invoice evidence.
        # The third bill has no linked output invoice.
        for no,number,amount in [('SYN-MISSING','SYN12345',20000),('SYN-MISSING-2','',3000)]:
            bill=next(b for b in data['billings'] if b['number']==no)
            bill.update(invoiceStatus='invoiced' if number else 'invoice_pending',
                        hasInvoice=True,invoiceNo=number,total=amount,grossTotal=amount)
            data['invoices'].append({
                'id':'SYN-I-'+no,'invoiceType':'output','type':'銷項','billingId':bill['id'],
                'sourceType':'billing','sourceId':bill['id'],'sourceNo':no,'number':number,
                'customerId':bill['customer'],'projectId':bill['project'],'grossAmount':amount,
                'status':'issued' if number else 'pending'})
        add('SYN-SOON','SYN-P-A',4000,(today+timedelta(days=3)).isoformat())
        # One open and one fully settled principal have unreleased retention.
        # Their outstanding retention is 500 + (1000 - 200), separate from overdue.
        paid=add('SYN-RETAINED','SYN-P-C',7900,retention=1000,released=200)
        paid['received']=7900
        for key,kind,rid,amount in [('receipts','receivable_receipt','SYN-CURRENT',7900),
                                   ('retentionReceipts','retention_receipt','SYN-RELEASE',200)]:
            data[key].append({'id':rid,'receivableId':paid['id'],'billingId':paid['billingId'],
                              'bankTransactionId':'T-'+rid,'amount':amount,'fee':0,
                              'feePayer':'company','netAmount':amount,'date':issued})
            data['bankTransactions'].append({'id':'T-'+rid,'sourceType':kind,'sourceId':rid,
                'direction':'in','type':'收入','receivableId':paid['id'],'date':issued,'amount':amount})
        # Book status alone must never add an amount to the review row.
        partial=add('SYN-PARTIAL','SYN-P-A',12000)
        partial.update(received=3500,legacyReceived=3500)
        data['receivables'].append({
            'id':'SYN-AR-SETTLED','sourceNo':'SYN-SETTLED','customer':'SYN-C-A',
            'project':'SYN-P-A','date':issued,'amount':9100,'received':9100,
            'retention':0,'retentionReceived':0})
        data['receipts'].append({
            'id':'SYN-R-1','receivableId':'SYN-AR-SETTLED','bankTransactionId':'SYN-T-1',
            'amount':9100,'netAmount':9100,'fee':0})
        data['bankTransactions'].append({
            'id':'SYN-T-1','sourceType':'receivable_receipt','sourceId':'SYN-R-1',
            'direction':'in','receivableId':'SYN-AR-SETTLED','amount':9100})
        data['receivables'].append({
            'id':'SYN-AR-ORPHAN','billingId':'SYN-B-ABSENT','customer':'SYN-C-A',
            'project':'SYN-P-A','amount':2000,'received':0,'outstanding':2000})
    return data

def check(cond,msg,details=None):
    if not cond:raise AssertionError(msg+(': '+str(details)[:700] if details is not None else ''))

def expected_groups(case,key):
    if key=='review':
        if case=='orphan':return {'unknown':['原單編號待核對']}
        if case=='mixed':return {'settled':['SYN-SETTLED'],'partial':['SYN-PARTIAL'],'unknown':['原單編號待核對']}
    if key=='missing' and case=='mixed':
        return {'SYN-C-B':['SYN-MISSING','SYN-MISSING-2'],'SYN-C-C':['SYN-MISSING-3']}
    return {}

def check_groups(page,case,key):
    state=page.locator('#dashboard #k69-inline-'+key).evaluate(r"""(slot,key) => {
      const review=key==='review', attr=review?'k70Review':'k70Customer';
      const groups=[...slot.querySelectorAll('.k70-group')];
      const items=[...slot.querySelectorAll('details.k62-item')];
      const info=groups.map(section=>{
        const id=section.dataset.k70Group;
        const title=section.querySelector('.k70-group-title');
        const count=section.querySelector('.k70-group-count');
        const members=[...section.querySelectorAll('details.k62-item')];
        const label=review?{settled:'帳列已收',partial:'帳列部分收款',unknown:'收款狀態待核對'}[id]:
          members[0]?.dataset.k70CustomerName;
        const hint={settled:'避免重複催收',partial:'核對剩餘款項',unknown:'先核對原單'}[id];
        return {
          id, title:title?.textContent, count:count?.textContent,
          sources:members.map(item=>item.querySelector('summary small').textContent.replace(/^原單 /,'')).sort(),
          valid:!!id&&!!label&&title?.textContent.includes(label)&&title.offsetHeight>0&&
            count?.offsetHeight>0&&Number(count.textContent.match(/\d+/)?.[0])===members.length&&
            (review&&id==='settled'?section.matches('details[open]')&&
              !section.parentElement.closest('details'):!section.closest('details'))&&
            !section.querySelector('button:not(.k77-action),[aria-expanded]')&&
            [...section.querySelectorAll('button')].every(b=>!review&&b.closest('.k62-facts'))&&
            members.every(item=>item.dataset[attr]===id&&item.querySelector('summary').offsetHeight>0)&&
            (!review||section.innerText.includes(hint))&&section.scrollWidth<=section.clientWidth+2
        };
      });
      return {groups:info,items:items.length,
        noDuplicates:new Set(items.map(x=>x.querySelector('summary small').textContent)).size===items.length,
        noMoney:!review||(!/NT\$|已入帳|銀行已核對|FAKE-AR-01|SYN-AR-ORPHAN/.test(slot.textContent)&&
          (!items.length||slot.textContent.includes('未確認銀行入帳'))),
        emptyOK:items.length>0||!!slot.querySelector('.k62-empty')?.offsetHeight};
    }""",key)
    expected=expected_groups(case,key)
    groups=state['groups']
    check(state['items']==sum(map(len,expected.values())) and len(groups)==len(expected) and
          state['noDuplicates'] and state['noMoney'] and state['emptyOK'] and
          all(group.get('valid') for group in groups) and
          {group['id']:group['sources'] for group in groups}==expected,
          'K70 incorrect grouped source, amount, disclosure or count '+key,state)
    return state

def viewport_shot(page,button,name):
    # Anchor the selected button below the sticky toolbar. Capture the real
    # viewport with the panel start, even for panels taller than the screen.
    visible=button.evaluate("""async el => {
      const frame=document.querySelector('#appShell .page-frame');
      const bar=document.querySelector('#appShell .topbar');
      const panel=el.nextElementSibling;
      el.scrollIntoView({block:'center',behavior:'instant'});
      const top=()=>Math.max(0,bar.getBoundingClientRect().bottom,frame.getBoundingClientRect().top);
      frame.scrollBy({top:el.getBoundingClientRect().top-top()-16,behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const button=el.getBoundingClientRect(), start=panel.getBoundingClientRect();
      const bottom=Math.min(innerHeight,frame.getBoundingClientRect().bottom);
      const hit=document.elementFromPoint(button.left+button.width/2,button.top+button.height/2);
      return {buttonTop:button.top,panelTop:start.top,bottom,
        readable:button.top>=top()-1&&el.contains(hit)&&button.left>=-2&&button.right<=innerWidth+2&&
          start.top>=button.bottom-1&&start.height>0&&start.top+Math.min(start.height,70)<=bottom+1};
    }""")
    check(visible['readable'],'K70 viewport clipped selected button or panel '+name,visible)
    page.screenshot(path=str(OUT/(name+'.png')))

def click_centered(locator):
    locator.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    locator.click()

def check_source_dialog(page,item,no,project,amount,prefix,*,escape=False,refresh=False):
    """Use the button on this precise row, then require a return to the same row."""
    action=item.locator('button.k77-action')
    check(action.count()==1 and action.is_visible(),'K77 missing or duplicated action '+no)
    before=action.evaluate("""async b=>{
      b.scrollIntoView({block:'center',behavior:'instant'});
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const r=b.getBoundingClientRect();
      return {scroll:document.querySelector('#appShell .page-frame').scrollTop,top:r.top,
        fits:b.scrollWidth<=b.clientWidth+2&&r.left>=-2&&r.right<=innerWidth+2&&
          b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
    }""")
    check(before['fits'],'K77 clipped source button '+no,before)
    action.click()
    dialog=page.locator('dialog.k77-dialog[open]')
    dialog.wait_for(state='visible',timeout=4000)
    content=dialog.inner_text()
    customer='虛構建商甲' if no=='SYN-CONFIRMED-1' else '虛構建商乙'
    check(all(token in content for token in (no,customer,project,amount,'已收','未收','應收')) and
          all(name not in content for name in ('虛構案場甲','虛構案場乙','虛構案場丙','虛構案場丁') if name!=project),
          'K77 original, paid/unpaid balances or same-name project confused '+no,content)
    check(dialog.evaluate("""d=>{
      const r=d.getBoundingClientRect();
      return d.matches(':modal')&&d.contains(document.activeElement)&&
        !d.querySelector('input,textarea,select,form,[contenteditable=true],button:not(.k77-close)')&&
        r.left>=-2&&r.right<=innerWidth+2&&r.top>=-2&&r.bottom<=innerHeight+2&&
        d.scrollWidth<=d.clientWidth+2&&[...d.querySelectorAll('.k77-close,.k77-receipt-current,.k77-receipt-retention')]
          .every(el=>el.scrollWidth<=el.clientWidth+2);
    }"""),'K77 modal focus, read-only or overflow failure '+no)
    current=dialog.locator('.k77-receipt-current')
    retention=dialog.locator('.k77-receipt-retention')
    if no=='SYN-RETAINED':
        check(current.count()==retention.count()==1 and
              all(s in current.inner_text() for s in ('本期收款','NT$7,900')) and
              all(s in retention.inner_text() for s in ('保留款收回','NT$200')) and
              'NT$800' in content and 'NT$1,000' in content,
              'K77 missing or commingled principal and retention receipts',content)
    else:
        check(current.count()==retention.count()==0,'K77 unrelated receipts attached '+no)
    if no=='SYN-CONFIRMED-1':
        dialog.locator('.k77-lines summary').click()
        detail=dialog.locator('.k77-lines[open]')
        check(all(x in detail.inner_text() for x in ('1208','虛構修補 <A>','6處','NT$30,000')) and
              not detail.locator('a').count() and
              detail.evaluate('el=>el.scrollWidth<=el.clientWidth+2'),
              'K77 original house, quantity, line amount, escaping or overflow')
    if no=='SYN-RETAINED':
        check('保留款返還日' in content and '待補日期依據' not in content,'K77 retention due-date confusion')
    page.screenshot(path=str(OUT/(prefix+'source-'+no+'.png')))
    if refresh:
        page.evaluate('() => window.KusheDashboard.refresh()')
    if dialog.count():
        if escape:page.keyboard.press('Escape')
        else:dialog.locator('.k77-close').click()
    dialog.wait_for(state='hidden',timeout=4000)
    after=action.evaluate("""async b=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      return {focused:b===document.activeElement,open:!!b.closest('details[open]'),
        scroll:document.querySelector('#appShell .page-frame').scrollTop,top:b.getBoundingClientRect().top};
    }""")
    check(after['focused'] and after['open'] and action.is_visible() and
          all(abs(before[k]-after[k])<=2 for k in ('scroll','top')),
          'K77 lost origin, scroll, disclosure or focus '+no,[before,after])

def check_source_permissions(page,fake,prefix):
    before=inspect(page)
    button=page.locator('#k69-task-missing')
    if button.get_attribute('aria-expanded')!='true':click_centered(button)
    item=page.locator('#k69-inline-missing .k62-item').filter(has_text='SYN-MISSING-3')
    if item.get_attribute('open') is None:click_centered(item.locator('summary'))
    action=item.locator('button.k77-action')
    check(action.is_visible(),'K77 authorized missing-date action absent')
    page.evaluate("() => {window.k77DeniedView='billings'}")
    click_centered(action)
    check(not page.locator('dialog.k77-dialog[open]').count(),'K77 stale action ignored revoked access')
    page.evaluate('() => window.KusheDashboard.refresh()')
    check(not page.locator('#dashboard .k77-action').count(),'K77 revoked access exposed source actions')
    page.evaluate("() => {window.k77DeniedView='';window.KusheDashboard.refresh()}")
    check_source_dialog(page,item,'SYN-MISSING-3','虛構案場丙','NT$7,000',prefix+'remount-',refresh=True)
    click_centered(item.locator('summary'))
    click_centered(button)
    after=inspect(page)
    check(before['metrics']==after['metrics'] and before['tasks']==after['tasks'] and
          page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
          'K77 source actions changed metrics, tasks or original records')
    print('PASS K77 source details, permissions, focus and scroll',prefix,flush=True)

def check_followup(page,case,key,button,prefix):
    slot=page.locator('#k69-inline-'+key)
    if key=='missing':
        if case!='mixed':
            check(not slot.locator('.k78-filters,.k78-result,[data-k78-filter]').count(),
                  'K78 empty list invented date filters')
            check(not slot.locator('.k74-invoice,.k74-reason,.k74-subtotal').count(),
                  'K74 empty source invented invoice or balance')
            return
        labels={'SYN-MISSING':'已登錄發票號碼','SYN-MISSING-2':'待開票','SYN-MISSING-3':'未連結銷項'}
        evidence=slot.locator('details.k62-item').evaluate_all("""items=>items.map(item=>({
            no:item.querySelector('summary small').textContent.replace(/^原單 /,''),
            invoice:item.querySelector('.k74-invoice')?.textContent.trim(),
            reason:item.querySelector('.k74-reason')?.textContent,
            visible:item.querySelector('.k74-invoice')?.offsetHeight>0&&item.querySelector('.k74-reason')?.offsetHeight>0,
            fits:item.scrollWidth<=item.clientWidth+2
        }))""")
        check({r['no']:r.get('invoice') for r in evidence}==labels and
              all(r['visible'] and r['fits'] and '到期日' in r.get('reason','') for r in evidence),
              'K74 missing-date invoice evidence mixed up or omitted',evidence)
        for customer,total in [('SYN-C-B','NT$23,000'),('SYN-C-C','NT$7,000')]:
            subtotal=slot.locator(f'[data-k70-group="{customer}"] .k74-subtotal')
            check(subtotal.is_visible() and total in subtotal.inner_text(),
                  'K74 same-name customer subtotal incorrect '+customer)
        return
    history=slot.locator('details[data-k70-group="settled"]')
    check(('差額待核對' in button.inner_text())==(case=='mixed') and
          history.count()==int(case=='mixed'),'K74 false or absent review reminder')
    if case!='mixed':return
    partial=slot.locator('[data-k70-group="partial"]')
    check('差額待核對' in partial.locator('.k70-group-head').inner_text() and
          history.get_attribute('open') is None and not history.locator('.k62-item').is_visible() and
          not slot.locator('[data-k70-group="unknown"] .k74-gap').count() and
          not history.locator('.k74-gap').count(),'K74 review types not separated')
    viewport_shot(page,button,prefix+'history-collapsed')
    click_centered(history.locator(':scope > summary'))
    check(history.get_attribute('open') is not None and history.locator('.k62-item').is_visible(),
          'K74 history did not open')

def check_line_layout(page,key,width):
    """Measure the rendered text itself, not just the width of the amount column."""
    expected={
        'missing':{'SYN-MISSING':'NT$20,000','SYN-MISSING-2':'NT$3,000','SYN-MISSING-3':'NT$7,000'},
        'confirmedPast':{'SYN-CONFIRMED-1':'NT$30,000','SYN-CONFIRMED-2':'NT$8,100'},
        'estimatedPast':{'SYN-ESTIMATED':'NT$550,200'},
        'soon':{'SYN-SOON':'NT$4,000'}
    }[key]
    slot=page.locator('#k69-inline-'+key)
    measured=slot.evaluate(r"""async (slot,key)=>{
      await document.fonts.ready;
      const items=[...slot.querySelectorAll('details.k62-item')];
      const textBox=el=>{
        const range=document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      };
      const measure=item=>{
        const line=item.querySelector(':scope > summary.k79-line');
        if(!line)return {error:'missing summary.k79-line'};
        const origin=line.querySelector(':scope > .k79-origin'),terms=line.querySelector(':scope > .k79-terms');
        const evidence=line.querySelector(':scope > .k74-evidence');
        const title=origin?.querySelector('strong'),no=origin?.querySelector('small');
        const date=terms?.querySelector('.k79-date'),amount=terms?.querySelector('.k79-amount');
        const invoice=evidence?.querySelector('.k74-invoice');
        const fields=[title,no,date,amount];
        if(key==='missing')fields.push(invoice,evidence?.querySelector('.k74-reason'));
        if(fields.some(el=>!el?.textContent.trim()))return {error:'missing line content'};
        if(key==='missing'?date.textContent!=='日期待確認':!/^\d{4}-\d{2}-\d{2}$/.test(date.textContent))
          return {error:'incorrect date',date:date.textContent};
        const bounds=line.getBoundingClientRect(),price=textBox(amount),when=textBox(date);
        const reason=evidence?.querySelector('.k74-reason');
        const fits=el=>{
          const r=textBox(el);
          return r.width>0&&r.height>0&&r.left>=bounds.left-2&&r.right<=bounds.right+2&&
            r.top>=bounds.top-2&&r.bottom<=bounds.bottom+2&&
            el.scrollWidth<=el.clientWidth+2&&el.scrollHeight<=el.clientHeight+2;
        };
        return {
          no:no.textContent.replace(/^原單 /,''),amount:amount.textContent.replace(/\s/g,''),
          right:price.right,inset:bounds.right-price.right,dateLeft:when.left,
          invoiceLeft:invoice?.getBoundingClientRect().left,
          reasonLines:reason?Math.round(reason.getBoundingClientRect().height/
            parseFloat(getComputedStyle(reason).lineHeight)):null,
          separate:price.left>=when.right-1||when.left>=price.right-1||
            price.top>=when.bottom-1||when.top>=price.bottom-1,
          fits:bounds.left>=-2&&bounds.right<=innerWidth+2&&fields.every(fits)&&
            [item,line,origin,terms,evidence,slot].every(el=>!el||el.scrollWidth<=el.clientWidth+2)&&
            line.querySelectorAll('.k79-amount').length===1&&line.querySelectorAll('.k79-date').length===1
        };
      };
      const rows=items.map(measure);
      let stress=null;
      if(key==='missing'&&rows.length&&rows.every(r=>!r.error)){
        // Test only a temporary copy of a mirror, never edit the source panel or the store.
        const copy=items[0].cloneNode(false);
        const summary=items[0].querySelector('summary').cloneNode(true);
        summary.querySelector('.k79-origin strong').textContent=
          '虛構長名稱建設股份有限公司'.repeat(3)+'｜'+'虛構高樓住宅工程分區'.repeat(3);
        summary.querySelector('.k79-origin small').textContent='原單 SYN-'+'ABC12345'.repeat(10);
        summary.querySelector('.k79-amount').textContent='NT$123,456,789,012';
        copy.append(summary);
        items[0].after(copy);
        try{stress=measure(copy)}finally{copy.remove()}
      }
      return {rows,stress};
    }""",key)
    rows=measured['rows']
    check(len(rows)==len(expected) and all(r.get('fits') and r['separate'] for r in rows) and
          {r['no']:r['amount'] for r in rows}==expected,
          'K79 missing, clipped, overlapping or mismatched source line '+key,rows)
    if key=='missing':
        def aligned(field):
            values=[r[field] for r in rows]
            return max(values)-min(values)<=2
        check(all(-1<=r['inset']<=45 for r in rows) and aligned('right'),
              'K79 amount text must align at the far right',rows)
        if width in (1440,780):
            check(aligned('invoiceLeft') and aligned('dateLeft'),
                  'K79 desktop invoice or date columns displaced',rows)
            check(all(r['reasonLines']==1 for r in rows),
                  'K79 standard calendar explanations should fit on one line',rows)
        stress=measured['stress']
        check(stress and stress.get('fits') and stress['separate'] and
              slot.locator('details.k62-item').count()==3,
              'K79 long company, project, source or large balance overflow',stress)
    return measured

def check_date_filters(page,fake,button,prefix):
    # The two customers have the same name. One has jobs with different
    # reasons, so a group total must change without affecting the other.
    slot=page.locator('#k69-inline-missing')
    source=page.locator('#dashboard > .k62-panel [data-k62-view="missing"]')
    original=source.text_content()
    before=inspect(page)
    expected={
        'all':('NT$30,000',{'SYN-C-B':(['SYN-MISSING','SYN-MISSING-2'],'NT$23,000'),
                           'SYN-C-C':(['SYN-MISSING-3'],'NT$7,000')}),
        'unset':('NT$27,000',{'SYN-C-B':(['SYN-MISSING'],'NT$20,000'),
                             'SYN-C-C':(['SYN-MISSING-3'],'NT$7,000')}),
        'disabled':('NT$3,000',{'SYN-C-B':(['SYN-MISSING-2'],'NT$3,000')})}
    def verify(selected):
        total,groups=expected[selected]
        count=sum(len(rows) for rows,_ in groups.values())
        state=slot.evaluate(r"""slot=>{
          const buttons=[...slot.querySelectorAll('.k78-filters button[data-k78-filter]')];
          const result=slot.querySelector('.k78-result');
          const groups=[...slot.querySelectorAll('.k70-group')];
          const items=[...slot.querySelectorAll('details.k62-item')];
          const shown=el=>el.offsetHeight>0;
          const fits=el=>shown(el)&&el.scrollWidth<=el.clientWidth+2&&
            el.getBoundingClientRect().left>=-2&&el.getBoundingClientRect().right<=innerWidth+2;
          return {
            controls:buttons.map(b=>[b.dataset.k78Filter,b.getAttribute('aria-pressed')]),
            summary:result?.innerText.replace(/\s/g,''),
            layout:slot.querySelectorAll('.k78-filters').length===1&&
              slot.querySelectorAll('.k78-result').length===1&&
              [slot,result,...buttons].every(fits)&&groups.length===2&&items.length===3&&
              groups.every(g=>shown(g)===!g.hidden)&&
              items.every(el=>shown(el)===!el.closest('[hidden]')),
            visible:groups.filter(shown).map(g=>({
              customer:g.dataset.k70Group,
              count:g.querySelector('.k70-group-count').innerText.replace(/\s/g,''),
              subtotal:g.querySelector('.k74-subtotal').innerText.replace(/\s/g,''),
              rows:[...g.querySelectorAll('details.k62-item')].filter(shown).map(el=>
                el.querySelector('summary small').textContent.replace(/^原單 /,'')).sort()
            }))
          };
        }""")
        check(state['layout'] and sorted(state['controls'])==
              sorted([[key,str(key==selected).lower()] for key in expected]) and
              f'共{count}張' in state['summary'] and total in state['summary'],
              'K78 incorrect controls, selection, summary or width '+selected,state)
        visible=state['visible']
        check(len(visible)==len(groups) and
              {g['customer']:(g['rows'],g['subtotal']) for g in visible}==groups and
              all(g['count']==f"{len(g['rows'])}張" for g in visible),
              'K78 incorrect same-name customer split, count or subtotal '+selected,state)
        after=inspect(page)
        check(after['tasks']==before['tasks'] and after['metrics']==before['metrics'] and
              source.text_content()==original and not source.locator('details[hidden]').count() and
              page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
              'K78 filter changed source, task totals, KPIs or Store '+selected)
        return state
    def choose(key):
        click_centered(slot.locator(f'.k78-filters button[data-k78-filter="{key}"]'))
        return verify(key)
    states={'all':verify('all')}
    states['unset']=choose('unset')
    viewport_shot(page,button,prefix+'reasons-unset')
    states['disabled']=choose('disabled')
    page.evaluate('() => window.KusheDashboard.refresh()')
    verify('disabled')
    viewport_shot(page,button,prefix+'reasons-disabled')
    item=slot.locator('details.k62-item').filter(has_text='SYN-MISSING-2')
    click_centered(item.locator('summary'))
    check_source_dialog(page,item,'SYN-MISSING-2','虛構案場丁','NT$3,000',prefix+'filtered-')
    verify('disabled')
    click_centered(item.locator('summary'))
    page.wait_for_function("""()=>!document.querySelector(
      '#dashboard > .k62-panel [data-k62-view="missing"] details[open]')""",timeout=4000)
    check(choose('all')==states['all'] and not slot.locator('details[open]').count() and
          button.get_attribute('aria-expanded')=='true','K78 could not restore original all view')
    print('PASS K78 missing-date filters, original balances and source return',prefix,flush=True)
    return states

def check_gap(page,button,prefix):
    # Preserve the no-money review test until this one deliberate disclosure.
    before=inspect(page)
    slot=page.locator('#k69-inline-review')
    item=slot.locator('[data-k70-group="partial"] details.k62-item')
    trigger=item.locator('summary')
    click_centered(trigger)
    gap=item.locator('.k74-gap')
    gap.wait_for(state='visible',timeout=4000)
    check(slot.locator('.k74-gap:visible').count()==1 and '帳列差額 NT$8,500' in gap.inner_text() and
          '不列計' in gap.inner_text() and '應催收' not in gap.inner_text() and
          'NT$' not in page.locator('#dashboard > .k62-panel [data-k62-view="review"]').text_content() and
          'NT$' not in button.inner_text() and
          slot.evaluate('el=>el.scrollWidth<=el.clientWidth+2'),'K74 difference escaped disclosure')
    opened=inspect(page)
    check(opened['metrics']==before['metrics'] and opened['tasks']==before['tasks'],
          'K74 review disclosure changed task or KPI amounts')
    viewport_shot(page,button,prefix+'difference')
    click_centered(trigger)
    page.wait_for_function("""()=>!document.querySelector('#k69-inline-review').textContent.includes('NT$')&&
        !document.querySelector('#dashboard > .k62-panel [data-k62-view="review"] details[open]')""",
        timeout=4000)
    check(not gap.is_visible() and item.get_attribute('open') is None,
          'K74 difference remained visible after collapse')

def check_task_colors(page,case,prefix):
    rows=page.locator('#dashboard .k69-list > .k69-task-row').evaluate_all("""buttons=>buttons.map(b=>{
      const label=b.querySelector('.k76-category');
      const cells=[b,...b.children,...b.querySelectorAll('.k69-task-title > span')];
      return {key:b.dataset.k69Task||'retention',name:label?.textContent,
        color:label&&getComputedStyle(label).color,
        empty:b.querySelector('.k69-task-count').textContent.startsWith('0 '),
        fits:b.querySelectorAll('.k76-category').length===1&&cells.every(el=>
          el.offsetHeight>0&&el.scrollWidth<=el.clientWidth+2&&el.getBoundingClientRect().left>=-2&&
          el.getBoundingClientRect().right<=innerWidth+2),
        extra:!!b.querySelector('.k76-today-count')};
    })""")
    expected={
      'confirmedPast':('原單到期日已過','rgb(160, 33, 49)'),
      'estimatedPast':('預估日已過','rgb(145, 68, 0)'),
      'missing':('待補日期依據','rgb(71, 85, 105)'),
      'review':('來源待核對','rgb(71, 85, 105)'),
      'soon':('未來 7 日到期','rgb(17, 100, 72)'),
      'retention':('保留款待收','rgb(24, 94, 105)')}
    for r in rows:
        name,color=expected[r['key']]
        if r['empty']:color='rgb(85, 103, 119)'
        check(r['name']==name and r['color']==color and not r['extra'] and r['fits'],
              'K76 task label, color, false today or overflow',r)
    if case=='mixed':
        check(all(not r['empty'] for r in rows),'K76 missing active task')
        page.locator('#dashboard .k69-list').screenshot(path=str(OUT/(prefix+'task-colors.png')))
    return rows

def check_task_days(page,fake,prefix):
    # The same source may move from upcoming to today and then to past.
    # Use the verified K74 dates without moving the clock or editing any bill.
    panel=page.locator('#dashboard #k74-customers')
    def due(no):
        row=panel.locator('.k74-original').filter(has_text=no)
        return datetime.strptime(row.locator('.k74-balance small').text_content().split()[-1],'%Y-%m-%d').date()
    day,forecast=due('SYN-CONFIRMED-2'),due('SYN-ESTIMATED')
    before=inspect(page)
    button=page.locator('#dashboard [data-k69-task="soon"]')
    slot=page.locator('#k69-inline-soon')
    for today,source,label in (
        (day,'SYN-CONFIRMED-2','今日到期'),
        (forecast-timedelta(days=1),'SYN-ESTIMATED','預估日未到'),
        (forecast,'SYN-ESTIMATED','今日預估放款'),
        (due('SYN-SOON'),'SYN-SOON','今日到期')):
        check(page.evaluate("""today=>{
          const host=document.getElementById('dashboard');
          window.KushePaymentReviewK62.mount(host,window.KuSheERPStore.getState(),{today});
          return window.KusheCollectionsK69.mount(host);
        }""",today.isoformat()),'K76 isolated remount failed')
        click_centered(button)
        check(slot.is_visible() and slot.evaluate("""el=>{
              const copy=el.cloneNode(true);
              copy.querySelectorAll('button.k77-action').forEach(b=>b.remove());
              return copy.textContent;
            }""")==page.locator(
              '#dashboard > .k62-panel [data-k62-view="soon"]').text_content(),
              'K76 original dates, text or amounts lost')
        items=slot.locator('details.k62-item')
        check(items.filter(has_text=source).locator('.k76-due').inner_text()==label,
              'K76 confirmed/forecast mix-up '+source)
        blue=slot.locator('.k76-due.k75-today').count()
        note=button.locator('.k76-today-count')
        qty=items.count()
        check(button.locator('.k69-task-count').inner_text()==f'{qty} 張' and
              button.locator('.k69-task-amount').inner_text()==page.locator(
                  '#dashboard > .k62-panel [data-k62-select="soon"] strong').inner_text() and
              note.count()==int(blue>0) and (not blue or note.inner_text()==f'含今日 {blue} 張') and
              button.locator('.k76-category').evaluate("el=>getComputedStyle(el).color")==
                ('rgb(23, 85, 138)' if blue==qty else 'rgb(17, 100, 72)'),
              'K76 today was double-counted or changed the seven-day amount')
        check(slot.locator('.k76-due').count()==qty and page.evaluate("""()=>{
          const nodes=document.querySelectorAll('#k69-task-soon,#k69-task-soon .k69-task-title,#k69-inline-soon,#k69-inline-soon summary,#k69-inline-soon .k76-due');
          return [...nodes].every(el=>el.offsetHeight>0&&el.scrollWidth<=el.clientWidth+2&&
            el.getBoundingClientRect().right<=innerWidth+2&&el.getBoundingClientRect().left>=-2);
        }"""),'K76 date chips overflow')
        if source=='SYN-CONFIRMED-2':
            check(items.filter(has_text='SYN-SOON').locator('.k76-due.k75-upcoming').inner_text()=='尚未到期'
                  and 0<blue<qty,'K76 same-list today and future not separated')
            viewport_shot(page,button,prefix+'task-today')
        click_centered(button)
        check(not slot.is_visible(),'K76 reclick did not collapse')
    page.evaluate("() => window.KusheDashboard.refresh()")
    after=inspect(page)
    check(after['metrics']==before['metrics'] and after['tasks']==before['tasks'] and
          not button.locator('.k76-today-count').count() and
          page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
          'K76 stale today, modified totals or data after refresh')
    print('PASS K76 task date cases',prefix,flush=True)

def check_date_badges(group,records):
    rows=group.locator('.k74-original').evaluate_all("""rows=>rows.map(row=>{
      const tag=row.querySelector('.k75-date-state');
      return {
        no:row.querySelector('.k74-origin small').textContent.split(' ')[1],
        label:tag?.textContent,ink:tag&&getComputedStyle(tag).color,
        when:row.querySelector('.k74-balance small')?.textContent||'',
        fits:row.querySelectorAll('.k75-date-state').length===1&&tag.offsetHeight>0&&
          tag.scrollWidth<=tag.clientWidth+1&&tag.getBoundingClientRect().right<=innerWidth+1
      };
    })""")
    expected={
        'SYN-CONFIRMED-1':('約定日已過','rgb(160, 33, 49)','約定到期 '),
        'SYN-CONFIRMED-2':('約定日已過','rgb(160, 33, 49)','約定到期 '),
        'SYN-ESTIMATED':('預估日已過','rgb(145, 68, 0)','週期預估 '),
        'SYN-SOON':('尚未到期','rgb(17, 100, 72)','約定到期 ')}
    check({r['no'] for r in rows}==set(records),'K75 original identity changed',rows)
    for row in rows:
        label,ink,kind=expected.get(row['no'],('待補日期依據','rgb(71, 85, 105)',''))
        check(row['fits'] and row['label']==label and row['ink']==ink and
              (row['when'].startswith(kind) and len(row['when'])==len(kind)+10 if kind else not row['when']),
              'K75 date status, source, color or width mismatch',row)

def check_date_boundaries(page,group,prefix):
    # Reuse the same immutable fixture. Supply only the as-of day to the real
    # K62 projection and remount K69, without changing any original date.
    before=inspect(page)
    for source,labels in (
        ('SYN-ESTIMATED',('預估日未到','今日預估放款','預估日已過')),
        ('SYN-SOON',('尚未到期','今日到期','約定日已過'))):
        row=group.locator('.k74-original').filter(has_text=source)
        date_text=row.locator('.k74-balance small').inner_text()
        due=datetime.strptime(date_text.split()[-1],'%Y-%m-%d').date()
        for delta,label in zip((-1,0,1),labels):
            check(page.evaluate("""today=>{
              const host=document.getElementById('dashboard');
              window.KushePaymentReviewK62.mount(host,window.KuSheERPStore.getState(),{today});
              return window.KusheCollectionsK69.mount(host);
            }""",(due+timedelta(days=delta)).isoformat()),'K75 date remount failed')
            badge=row.locator('.k75-date-state')
            check(badge.is_visible() and badge.inner_text()==label and
                  row.locator('.k74-balance small').inner_text()==date_text and
                  page.locator('#k74-customers .k74-total').inner_text()=='NT$622,300' and
                  group.evaluate("el=>el.scrollWidth<=el.clientWidth+2"),
                  'K75 incorrect date boundary or changed balance '+source+' '+str(delta))
            if delta==0:
                check(badge.evaluate("el=>getComputedStyle(el).color")=='rgb(23, 85, 138)',
                      'K75 today color missing')
                group.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
                page.screenshot(path=str(OUT/(prefix+'today-'+source+'.png')))
    page.evaluate("() => window.KusheDashboard.refresh()")
    after=inspect(page)
    check(after['metrics']==before['metrics'] and after['tasks']==before['tasks'],
          'K75 original tasks or totals changed after date checks')
    print('PASS K75 date boundaries',prefix,flush=True)

def check_customers(page,case,prefix):
    panel=page.locator('#dashboard #k74-customers')
    by_customer=page.locator('#dashboard #k74-customers-toggle')
    by_task=page.locator('#dashboard #k74-tasks-toggle')
    tasks=page.locator('#dashboard #k69-collection-workbench .k69-list')
    if case!='mixed':
        check(not panel.is_visible() and not by_customer.is_visible() and tasks.is_visible(),
              'K74 unexpected customer amounts without verified outstanding bills')
        return []
    def mode(customers):
        check(by_customer.get_attribute('aria-pressed')==str(customers).lower() and
              by_task.get_attribute('aria-pressed')==str(not customers).lower() and
              panel.is_visible()==customers and tasks.is_visible()!=customers and
              inspect(page)['noHorizontalOverflow'],'K74 wrong list mode or viewport overflow')
    mode(False)
    click_centered(by_customer)
    mode(True)
    groups=panel.locator('details.k74-customer')
    # Three customer IDs including two identical names, with future amounts,
    # overdue amounts and undated bills included once, and retention excluded.
    expected=[
      ('NT$584,200',{'SYN-CONFIRMED-1':'NT$30,000','SYN-ESTIMATED':'NT$550,200','SYN-SOON':'NT$4,000'}),
      ('NT$31,100',{'SYN-CONFIRMED-2':'NT$8,100','SYN-MISSING':'NT$20,000','SYN-MISSING-2':'NT$3,000'}),
      ('NT$7,000',{'SYN-MISSING-3':'NT$7,000'})]
    check(groups.count()==3 and panel.locator('.k74-total').is_visible() and
          'NT$622,300' in panel.locator('.k74-total').inner_text() and
          not any(n in panel.text_content() for n in ('SYN-SETTLED','SYN-PARTIAL','SYN-RETAINED','SYN-AR-ORPHAN')),
          'K74 wrong overall balance or unverified/closed bill counted')
    def verify_group(index):
        group=groups.nth(index)
        summary=group.locator(':scope > summary')
        total,records=expected[index]
        check(summary.locator('.k74-amount').inner_text().strip()==total and
              group.get_attribute('open') is not None and
              group.evaluate("""el=>[el,...el.querySelectorAll('.k74-original,summary')].every(n=>
                n.offsetHeight>0&&n.scrollWidth<=n.clientWidth+2&&n.getBoundingClientRect().left>=-2&&
                n.getBoundingClientRect().right<=innerWidth+2)"""),
              'K74 customer total or in-place layout incorrect '+total)
        originals=group.locator('.k74-original').all_inner_texts()
        check(len(originals)==len(records) and all(sum(no in text and amount in text for text in originals)==1
              for no,amount in records.items()),'K74 duplicated or misattributed customer originals',originals)
        check_date_badges(group,records)
        return originals
    seen=[]
    for index in (0,2,1):
        group=groups.nth(index)
        summary=group.locator(':scope > summary')
        check(group.get_attribute('open') is None,'K74 customer opened without selection')
        click_centered(summary)
        originals=verify_group(index)
        seen.extend(originals)
        if index in (1,2):
            no,project,amount=('SYN-MISSING-2','虛構案場丁','NT$3,000') if index==1 else (
                               'SYN-MISSING-3','虛構案場丙','NT$7,000')
            check_source_dialog(page,group.locator('.k74-original').filter(has_text=no),
                                no,project,amount,prefix,escape=index==1)
        if index==0:
            group.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
            page.screenshot(path=str(OUT/(prefix+'date-status.png')))
            check_date_boundaries(page,group,prefix)
            check(verify_group(index)==originals,'K75 original details changed after date checks')
        if index==1:
            page.evaluate("() => window.KusheDashboard.refresh()")
            mode(True)
            check(panel.locator('details.k74-customer[open]').count()==1 and verify_group(index)==originals,
                  'K74 refresh lost selected same-name customer')
            by_customer.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
            page.screenshot(path=str(OUT/(prefix+'customers.png')))
        click_centered(summary)
        check(group.get_attribute('open') is None and not group.locator('.k74-original').first.is_visible(),
              'K74 customer did not fold on second click')
    click_centered(by_task)
    mode(False)
    return seen

def check_retention(page,case,prefix):
    row=page.locator('#dashboard .k69-list > button[data-k72-retention]')
    slot=page.locator('#dashboard #k72-inline-retention')
    if case!='mixed':
        check(row.count()==slot.count()==0,'K72 phantom retention row or slot')
        return []
    def assert_state(opened):
        check(row.count()==slot.count()==1 and row.is_visible() and slot.is_visible()==opened and
              row.get_attribute('aria-expanded')==str(opened).lower() and
              row.get_attribute('aria-controls')=='k72-inline-retention' and
              row.locator('.k69-task-count').inner_text().replace(' ','') in ('2張','2筆') and
              row.locator('.k69-task-amount').inner_text()=='NT$1,300' and
              row.evaluate("""el=>el.previousElementSibling.id==='k69-inline-soon'&&
                el.nextElementSibling.id==='k72-inline-retention'&&el.scrollWidth<=el.clientWidth+2"""),
              'K72 retention row count, amount, disclosure or placement incorrect')
        if opened:
            check(slot.evaluate("""el=>{
              const a=el.previousElementSibling.getBoundingClientRect(),b=el.getBoundingClientRect();
              return b.height>0&&Math.abs(a.bottom-b.top)<=2&&b.left>=-2&&b.right<=innerWidth+2&&
                el.scrollWidth<=el.clientWidth+2&&
                !document.querySelector('#dashboard [data-k69-task][aria-expanded="true"]')&&
                !document.querySelector('#dashboard [id^="k69-inline-"]:not([hidden])');
            }""") and inspect(page)['detailsHidden'],'K72 retention must open alone and inline')
    assert_state(False)
    principal=page.locator('#dashboard [data-k69-task="confirmedPast"]')
    click_centered(principal)
    click_centered(row)
    assert_state(True)
    items=slot.locator('details.k72-item')
    def summaries():
        texts=items.locator('summary').all_inner_texts()
        check(len(texts)==2 and
              any(all(token in s for token in ('SYN-CONFIRMED-1','本期尚未收足','NT$500')) for s in texts) and
              any(all(token in s for token in ('SYN-RETAINED','本期已收足','NT$800')) for s in texts),
              'K72 retained principal state or remaining balance incorrect',texts)
        return texts
    labels=summaries()
    paid=items.filter(has_text='SYN-RETAINED')
    click_centered(paid.locator('summary'))
    facts=paid.locator('.k62-facts')
    check(paid.get_attribute('open') is not None and facts.is_visible() and
          all(amount in facts.inner_text() for amount in ('NT$1,000','NT$200')),
          'K72 retention original and released values missing')
    check_source_dialog(page,paid,'SYN-RETAINED','虛構案場丙','NT$7,900',prefix)
    page.evaluate("() => window.KusheDashboard.refresh()")
    assert_state(True)
    check(summaries()==labels and paid.get_attribute('open') is not None and
          slot.locator('details.k72-item[open]').count()==1,'K72 retained item changed on refresh')
    viewport_shot(page,row,prefix+'retention')
    click_centered(paid.locator('summary'))
    check(paid.get_attribute('open') is None,'K72 retained item did not collapse')
    click_centered(principal)
    assert_state(False)
    check(principal.get_attribute('aria-expanded')=='true','K72 could not return to principal')
    click_centered(row)
    assert_state(True)
    click_centered(row)
    assert_state(False)
    return labels

def check_day_split(page,case,opened):
    panel=page.locator('#dashboard > .k58-panel')
    totals=panel.locator('.k58-summary-stats strong').all_inner_texts()
    expected=['NT$592,300','NT$42,100','NT$550,200'] if case=='mixed' else ['NT$0']*3
    check(totals==expected,'K72 forecast includes retention or excluded records',totals)
    result={}
    for key,title,unit in [('missing','待補日期依據','張'),('review','來源待核對','筆')]:
        expected=sorted(src for rows in expected_groups(case,key).values() for src in rows)
        section=panel.locator(f'details.k58-review[data-k72-excluded="{key}"]')
        check(section.count()==int(bool(expected)),'K72 missing or duplicate K58 section '+key)
        if not expected:continue
        summary=section.locator('summary')
        check(summary.inner_text().strip()==f'{title} · {len(expected)} {unit}' and
              (section.get_attribute('open') is not None)==opened,'K72 K58 disclosure mismatch '+key)
        if not opened:click_centered(summary)
        actual=sorted(section.locator('ul.k58-bill-list > li > strong').all_inner_texts())
        check(actual==expected and section.evaluate("""el=>el.open&&el.scrollWidth<=el.clientWidth+2&&
            [...el.querySelectorAll('li')].every(li=>li.offsetHeight>0&&!li.textContent.includes('NT$'))"""),
            'K72 K58 sources disagree with tasks '+key,actual)
        result[key]=actual
    check(panel.locator('.k58-review').count()==len(result) and
          panel.evaluate("el=>el.scrollWidth<=el.clientWidth+2"),'K72 duplicate or overflowing K58 rows')
    return result

def inspect(page):
    return page.evaluate("""() => {
      const h=document.getElementById('dashboard');
      const newPanel=h.querySelector(':scope > #k69-collection-workbench');
      const original=h.querySelector(':scope > .k62-panel');
      const legacy=h.querySelector(':scope > .k592-panel');
      const adv=h.querySelector(':scope > .k63-panel');
      const other=h.querySelector(':scope > .k593-panel');
      const details=original?.querySelector('[data-k62-details]');
      const size=newPanel?.getBoundingClientRect();
      return {
        originalCount:h.querySelectorAll(':scope > .k592-panel').length,
        reviewCount:h.querySelectorAll(':scope > .k62-panel').length,
        advancedCount:h.querySelectorAll(':scope > .k63-panel').length,
        legacyTaskCount:h.querySelectorAll('.k62-grid [data-k62-select]').length,
        workbenchCount:h.querySelectorAll(':scope > #k69-collection-workbench').length,
        mounted:h.classList.contains('k69-enterprise'),
        keyMetrics:h.querySelectorAll('#k69-collection-workbench [data-k69-kpi]').length,
        taskRows:h.querySelectorAll('#k69-collection-workbench [data-k69-task]').length,
        legacyHidden:legacy?getComputedStyle(legacy).display==='none':null,
        reviewHidden:original?getComputedStyle(original).display==='none':null,
        advancedHidden:adv?getComputedStyle(adv).display==='none':null,
        extraHidden:other?getComputedStyle(other).display==='none':null,
        detailsHidden:details?.hidden??true,
        panelBeforeFooter:!!newPanel&&!!h.querySelector(':scope > .page-footer')&&
          !!(newPanel.compareDocumentPosition(h.querySelector(':scope > .page-footer'))&Node.DOCUMENT_POSITION_FOLLOWING),
        metrics:Array.from(h.querySelectorAll('[data-k69-kpi]')).map(x=>({
          key:x.dataset.k69Kpi,value:x.querySelector('strong')?.textContent
        })),
        sources:Array.from(h.querySelectorAll('.k592-panel [data-k592-select]')).map(x=>({
          key:x.dataset.k592Select,value:x.querySelector('strong')?.textContent
        })),
        tasks:Array.from(h.querySelectorAll('[data-k69-task]')).map(x=>({
          key:x.dataset.k69Task,value:x.querySelector('.k69-task-amount')?.textContent,
          count:x.querySelector('.k69-task-count')?.textContent
        })),
        originalTasks:Array.from(h.querySelectorAll('.k62-grid [data-k62-select]')).map(x=>({
          key:x.dataset.k62Select,value:x.querySelector('strong')?.textContent
        })),
        noHorizontalOverflow:!newPanel||newPanel.scrollWidth<=newPanel.clientWidth+2,
        boxWidth:size?.width??0
      };
    }""")

def main():
    html=(ROOT/'index.html').read_text(encoding='utf-8')
    dash=(ROOT/'assets/js/dashboard.js').read_text(encoding='utf-8')
    source=(ROOT/'assets/js/collection-workbench-k69.js').read_text(encoding='utf-8')
    style=(ROOT/'assets/css/collection-workbench-k69.css').read_text(encoding='utf-8')
    check("window.KushePaymentCalendar?.mount('#dashboard',vm.data);" in dash,'real dashboard K50 entrypoint missing')
    check("window.KusheCollectionsK69?.mount('#dashboard');" in dash,'real dashboard K69 hook missing')
    check(dash.index("window.KushePaymentCalendar?.mount('#dashboard',vm.data);") <
          dash.index("window.KusheCollectionsK69?.mount('#dashboard');"),'K69 must mount after K50')
    for key in ('assets/js/collection-workbench-k69.js?v=k78-reasons-20261220-1',
                'assets/css/collection-workbench-k69.css?v=k79-layout-20261220-2',
                'assets/js/payment-review-k62.js?v=k79-layout-20261220-1',
                'assets/js/collection-source-k77.js?v=k77-source-20261219-1',
                'assets/js/collection-evidence-k74.js?v=k78-reasons-20261220-1',
                'assets/js/payment-reality-k57.js?v=k72-safety-20261218-1',
                'assets/js/payment-day-k58.js?v=k72-safety-20261218-1',
                'assets/js/dashboard.js?v=k69-homepage-20261217-1',
                'assets/js/payment-calendar-k50.js?v=k69-homepage-20261217-1'):
        check(html.count(key)==1,'missing/duplicate exact index asset '+key)
    check("host.id!=='dashboard'" in source,'K69 must never mutate project hosts')
    check('indexedDB' not in source and 'localStorage' not in source,'K69 must not read or mutate persistent storage')
    check('#dashboard.k69-enterprise > .k592-panel' in style,'legacy source hiding CSS missing')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),
        functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT)))
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    url='http://127.0.0.1:'+str(server.server_port)+'/index.html?k69isolated=1#dashboard'
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True)
        try:
            for case in ('empty','orphan','mixed'):
                for width in (1440,780,390,320):
                    context=browser.new_context(viewport={'width':width,'height':950},
                        locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
                    page=context.new_page()
                    errors=[]
                    page.on('pageerror',lambda e: errors.append(str(e)))
                    # Network fail-closed: no GitHub Pages, Supabase, auth, or third party.
                    page.route('**/*',lambda route:route.continue_()
                        if urlparse(route.request.url).hostname in ('127.0.0.1','localhost')
                        else route.abort())
                    record={'case':case,'width':width}
                    try:
                        page.goto(url,wait_until='load',timeout=25000)
                        page.wait_for_function(
                            "() => !!window.KusheDashboard && !!window.KusheCollectionsK69 && !!window.KushePaymentCalendar",
                            timeout=10000)
                        fake=fixture(case)
                        result=page.evaluate("""async data => {
                           const original=window.KuSheERPStore;
                           if(!original||!Object.isFrozen(original)||
                              typeof original.loadEphemeralSnapshot!=='function'||
                              typeof original.getState!=='function')
                             throw Error('Original read-only ERP Store API missing');
                           // A fake principal only in the isolated localhost browser.
                           // Reuse the actual Store's in-memory snapshot initialization;
                           // do not replace methods, write to IndexedDB or call Supabase.
                           const gate=window.KusheAuthGate;
                           if(!gate||typeof gate!=='object')throw Error('Isolated auth gate not loaded');
                           const userId='K69-LOCAL-SYNTHETIC-ONLY';
                           window.KusheAuthGate=Object.freeze({
                             ...gate,
                             session:()=>({access_token:'LOCAL_K69_TEST_TOKEN_NOT_REAL',user:{id:userId}}),
                             companyContext:()=>({companyId:'SYN-CO',userId,role:'owner',
                               status:'active',shadowVerified:true}),
                             canView:key=>key!==window.k77DeniedView&&
                               ['dashboard','billings','receivables','banks'].includes(key),
                             user:()=>({id:userId})
                           });
                           const loaded=await original.loadEphemeralSnapshot(data,{userId,syncVersion:0});
                           if(window.KuSheERPStore!==original||original.getState()!==loaded||
                              !Object.isFrozen(loaded)||original.isEphemeralMode()!==true)
                             throw Error('Real Store synthetic in-memory initialization failed');
                           const app=document.getElementById('appShell');
                           const login=document.getElementById('loginView');
                           if(login)login.hidden=true;
                           if(app){app.hidden=false;app.style.setProperty('display','block','important');}
                           document.querySelector('#dashboard').hidden=false;
                           window.KusheDashboard.refresh(); // Real production dashboard render().
                           return {source:JSON.parse(JSON.stringify(original.getState())),
                                   vm:!!window.KusheDashboard.getState(),
                                   ephemeral:original.isEphemeralMode(),
                                   originalStoreUnchanged:window.KuSheERPStore===original};
                        }""",fake)
                        check(result['source']==fake,'Initialized Store snapshot does not match synthetic fixture')
                        check(result['ephemeral'] and result['originalStoreUnchanged'],
                              'Production Store methods must remain intact in isolated test')
                        check(result['vm'],'Real dashboard render() did not complete')
                        status=inspect(page);record['first']=status
                        # K69E visual contract on the REAL ERP HTML, not a mock.
                        # Check the executive main card, aligned list and responsive
                        # layout without changing any source, dates or amounts.
                        visual=page.evaluate("""() => {
                          const work=document.querySelector('#dashboard.k69-enterprise > #k69-collection-workbench');
                          const metrics=[...(work?.querySelectorAll('.k69-kpis [data-k69-kpi]')||[])];
                          const rows=[...(work?.querySelectorAll('.k69-list .k69-task-row')||[])];
                          const primary=work?.querySelector('.k69-go-ar');
                          const list=work?.querySelector('.k69-list');
                          const sheet=[...document.styleSheets].some(s=>
                            s.href?.includes('collection-workbench-k69.css?v=k79-layout-20261220-2'));
                          return {
                            stylesheetLoaded:sheet,
                            metricCount:metrics.length,rowCount:rows.length,
                            primaryWidth:metrics[0]?.getBoundingClientRect().width||0,
                            secondaryWidth:metrics[1]?.getBoundingClientRect().width||0,
                            leftAccent:parseFloat(getComputedStyle(metrics[0]).borderLeftWidth),
                            panelRadius:parseFloat(getComputedStyle(work).borderTopLeftRadius),
                            listWidth:list?.getBoundingClientRect().width||0,
                            panelWidth:work?.getBoundingClientRect().width||0,
                            actionColored:getComputedStyle(primary).backgroundColor!=='rgb(255, 255, 255)',
                            sourceStillPresent:!!document.querySelector('#dashboard > .k592-panel')&&
                              !!document.querySelector('#dashboard > .k62-panel')&&
                              !!document.querySelector('#dashboard > .k63-panel'),
                            rowHeaderShown:getComputedStyle(work.querySelector('.k69-columns')).display!=='none'
                          };
                        }""")
                        record['visual']=visual
                        check(visual['stylesheetLoaded'] and visual['metricCount']==3 and
                              visual['rowCount']==(6 if case=='mixed' else 5) and visual['leftAccent']>=3 and
                              visual['panelRadius']>=10 and visual['actionColored'] and
                              visual['sourceStillPresent'],
                              'K69E consolidated visual contract absent',visual)
                        check(visual['panelWidth']>0 and visual['listWidth']<=visual['panelWidth']+2,
                              'K69E list exceeds original desktop/mobile panel',visual)
                        if width>=720:
                            check(visual['primaryWidth']>visual['secondaryWidth']*1.2 and
                                  visual['rowHeaderShown'],
                                  'K69E main KPI must be emphasized on desktop/tablet',visual)
                        else:
                            check(abs(visual['primaryWidth']-visual['secondaryWidth'])<=3 and
                                  not visual['rowHeaderShown'],
                                  'K69E mobile cards must be clear single-column rows',visual)
                        check(status['mounted'] and status['workbenchCount']==1,'K69 missing on REAL index.html',status)
                        check(status['keyMetrics']==3 and status['taskRows']==5,'K69 KPI and list counts incorrect',status)
                        check(status['originalCount']==1 and status['reviewCount']==1 and status['advancedCount']==1 and status['legacyTaskCount']==5,
                              'Original financial source panels not retained',status)
                        check(status['legacyHidden'] and status['reviewHidden'] and status['advancedHidden'] and status['extraHidden'],
                              'Legacy cards or sources still visible in homepage',status)
                        check(status['panelBeforeFooter'] and status['noHorizontalOverflow'],'New homepage panel positioning/overflow failure',status)
                        record['taskColors']=check_task_colors(page,case,f'{case}-{width}-')
                        src=dict((r['key'],r['value']) for r in status['sources'])
                        for val in status['metrics']:
                            check(val['value']==src[val['key']],'K69 changed K59.2 KPI value',val)
                        taskSrc=dict((r['key'],r['value']) for r in status['originalTasks'])
                        if case=='mixed':
                            check(src['overdue']==taskSrc['confirmedPast']=='NT$38,100' and
                                  taskSrc['missing']=='NT$30,000' and taskSrc['soon']=='NT$4,000' and
                                  taskSrc['estimatedPast']=='NT$550,200',
                                  'K72 principal or date totals changed by retained funds',taskSrc)
                        for val in status['tasks']:
                            if val['key']=='review':
                                n=sum(map(len,expected_groups(case,'review').values()))
                                check(val['count']==f'{n} 筆' and taskSrc['review']==f'{n} 張' and
                                      '不列計' in val['value'] and not any(ch.isdigit() for ch in val['value']),
                                      'K70 source review must show one count and no amount',val)
                            else:
                                check(val['value']==taskSrc[val['key']],'K69 changed K62 source value',val)
                        # Every selection places the exact original read-only view
                        # immediately below its own button; no other category stays open.
                        def inline_state(key):
                            return page.evaluate("""key => {
                              const host=document.querySelector('#dashboard');
                              const row=host.querySelector('[data-k69-task="'+key+'"]');
                              const slot=host.querySelector('#k69-inline-'+key);
                              const origin=host.querySelector(':scope > .k62-panel');
                              const original=origin.querySelector('[data-k62-view="'+key+'"]');
                              const shown=[...host.querySelectorAll('.k69-inline-details:not([hidden])')];
                              const next=slot.nextElementSibling;
                              const a=row.getBoundingClientRect(),b=slot.getBoundingClientRect();
                              const texts=view=>JSON.stringify([...view.querySelectorAll('details.k62-item')]
                                .map(item=>JSON.stringify([item.querySelector('summary').textContent,
                                  item.querySelector('.k62-facts').textContent,item.textContent])).sort());
                              const matchesSource=(slot,original)=>{
                                slot.querySelectorAll('button.k77-action').forEach(b=>b.remove());
                                return ['missing','review'].includes(key)?texts(slot)===texts(original):
                                  slot.textContent===original.textContent;
                              };
                              return {
                                adjacent:row.nextElementSibling===slot,
                                position:Math.abs(a.bottom-b.top)<=2&&b.height>0,
                                nextBelow:!next||next.getBoundingClientRect().top>=b.bottom-2,
                                sourceHidden:getComputedStyle(origin).display==='none',
                                sourceSelected:origin.dataset.k62Selected===key&&!original.hidden,
                                sameText:matchesSource(slot.cloneNode(true),original),
                                sourceActions:[...slot.querySelectorAll('details.k62-item')].every(item=>
                                  item.querySelectorAll('.k62-facts button.k77-action').length===(key==='review'?0:1))&&
                                  !slot.querySelector('summary .k77-action')&&
                                  (key!=='review'||!slot.querySelector('.k77-action')),
                                sameCounts:slot.querySelectorAll('details.k62-item').length===
                                  original.querySelectorAll('details.k62-item').length,
                                items:slot.querySelectorAll('details.k62-item').length,
                                onlyActive:shown.length===1&&shown[0]===slot,
                                aria:row.getAttribute('aria-expanded')==='true'&&
                                  row.getAttribute('aria-controls')===slot.id,
                                noOverflow:slot.scrollWidth<=slot.clientWidth+2&&
                                  b.left>=-2&&b.right<=innerWidth+2
                              };
                            }""",key)
                        selected_keys=('confirmedPast','estimatedPast','missing','review','soon')
                        states={}
                        record['groups']={}
                        record['lineLayout']={}
                        prefix=f'{case}-{width}-'
                        for key in selected_keys:
                            button=page.locator(f'#dashboard [data-k69-task="{key}"]')
                            button.click()
                            after=inline_state(key);states[key]=after
                            check(all(v for k,v in after.items() if k!='items'),
                                  'K69F inline placement/source/state failed '+key,after)
                            if case=='mixed':
                                check(after['items']>=1,'Mixed fixture missing actual original '+key,after)
                                if key!='review':
                                    record['lineLayout'][key]=check_line_layout(page,key,width)
                            if key in ('missing','review'):
                                check_followup(page,case,key,button,prefix)
                                record['groups'][key]=check_groups(page,case,key)
                                if case=='mixed':
                                    if key=='review':check_gap(page,button,prefix)
                                    viewport_shot(page,button,prefix+key+'-groups')
                                    # Click a non-leading item so reordered groups have
                                    # to forward the disclosure to its own original.
                                    number='SYN-MISSING-2' if key=='missing' else 'SYN-SETTLED'
                                    item=page.locator(f'#dashboard #k69-inline-{key} details.k62-item').filter(
                                        has_text='原單 '+number)
                                    original=f'#dashboard > .k62-panel [data-k62-view="{key}"] details.k62-item'
                                    def check_disclosure(is_open):
                                        page.wait_for_function("""({selector,number,open}) => {
                                          const shown=[...document.querySelectorAll(selector)].filter(n=>n.open);
                                          return open?shown.length===1&&shown[0].querySelector('summary small')
                                            .textContent==='原單 '+number:shown.length===0;
                                        }""",arg={'selector':original,'number':number,'open':is_open})
                                        check((item.get_attribute('open') is not None)==is_open and
                                              item.locator('.k62-facts').is_visible()==is_open,
                                              'K70 wrong item disclosure '+key)
                                    item.locator('summary').click()
                                    check_disclosure(True)
                                    page.evaluate("() => window.KusheDashboard.refresh()")
                                    check(all(v for k,v in inline_state(key).items() if k!='items') and
                                          check_groups(page,case,key)==record['groups'][key],
                                          'K70 refresh lost grouped items '+key)
                                    check_disclosure(True)
                                    item.locator('summary').click()
                                    check_disclosure(False)
                                    if key=='missing':
                                        record['dateFilters']=check_date_filters(page,fake,button,prefix)
                                    if key=='review':
                                        history=page.locator('#k69-inline-review [data-k70-group="settled"]')
                                        click_centered(history.locator(':scope > summary'))
                                        check(history.get_attribute('open') is None and not item.is_visible(),
                                              'K74 history did not fold after review')
                                        click_centered(button)
                                        click_centered(button)
                                        check(history.get_attribute('open') is None and not item.is_visible(),
                                              'K74 closed history reopened on category re-selection')
                            if key=='confirmedPast':
                                page.locator('#dashboard #k69-collection-workbench').screenshot(
                                    path=str(OUT/(case+'-'+str(width)+'-confirmed-inline.png')))
                        if case=='mixed':
                            check(set(record['lineLayout'])=={'missing','confirmedPast','estimatedPast','soon'},
                                  'K79 incomplete line coverage')
                            print('PASS K79 four categories, aligned amounts, dates, invoices and long text',width,flush=True)
                        record['inline']=states
                        # Last selection collapses on a second click, and the hidden
                        # original source is never presented again at the page bottom.
                        page.locator('#dashboard [data-k69-task="soon"]').click()
                        check(page.locator('#dashboard .k69-inline-details:not([hidden])').count()==0 and
                              inspect(page)['detailsHidden'] and inspect(page)['reviewHidden'],
                              'K69F same-row reclick did not collapse')
                        if case=='mixed':
                            row=page.locator('#dashboard [data-k69-task="confirmedPast"]')
                            row.click()
                            item=page.locator('#dashboard #k69-inline-confirmedPast details.k62-item').first
                            item.locator('summary').click()
                            page.wait_for_function("""() => document.querySelector(
                                '#dashboard > .k62-panel [data-k62-view="confirmedPast"] details.k62-item').open""")
                            page.evaluate("() => window.KusheDashboard.refresh()")
                            check(all(v for k,v in inline_state('confirmedPast').items() if k!='items'),
                                  'K69F refresh lost selected inline category')
                            check(item.get_attribute('open') is not None,
                                  'K69F refresh lost original item disclosure')
                            matched=page.locator('#k69-inline-confirmedPast details.k62-item').filter(
                                has_text='SYN-CONFIRMED-1')
                            if matched.get_attribute('open') is None:click_centered(matched.locator('summary'))
                            check_source_dialog(page,matched,'SYN-CONFIRMED-1','虛構案場甲','NT$30,000',prefix,escape=True)
                            row.click()
                            check(page.locator('#dashboard .k69-inline-details:not([hidden])').count()==0,
                                  'K69F reclick after refresh did not collapse')
                        record['retention']=check_retention(page,case,prefix)
                        record['customerOriginals']=check_customers(page,case,prefix)
                        # Only in-memory synthetic records; no source writes.
                        check(page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                              'K69F source snapshot changed after inline actions')
                        # Each button must directly precede its own original source panel.
                        def advanced_state(is_open,key='',clicked=False):
                            state=page.evaluate(r"""async clicked => {
                              if(clicked)await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                              const h=document.querySelector('#dashboard');
                              const work=h.querySelector('#k69-collection-workbench');
                              const toggle=work.querySelector('.k69-source-toggle');
                              const buttons=[...h.querySelectorAll('[data-k69-tool]')];
                              const controls=(toggle.getAttribute('aria-controls')||'').trim().split(/\s+/);
                              const open=h.dataset.k69SourceOpen==='true';
                              const refs={summary:'.k592-panel',coverage:'.k59-coverage-panel',
                                  priority:'.k63-panel',k58:'.k58-panel',k50:'.k50-calendar-panel',k57:'.k57-panel'};
                              const nodes=Object.entries(refs).map(([key,sel])=>[key,h.querySelector(':scope > '+sel)]);
                              const visible=nodes.filter(([k,n])=>getComputedStyle(n).display!=='none');
                              const chosen=h.dataset.k69ActiveTool||'';
                              const panel=nodes.find(([k,n])=>k===chosen)?.[1];
                              const active=buttons.find(b=>b.dataset.k69Tool===chosen);
                              const gap=panel?panel.getBoundingClientRect().top-active.getBoundingClientRect().bottom:0;
                              const inView=n=>{
                                const r=n.getBoundingClientRect();
                                return r.top>=0&&r.bottom<=innerHeight&&n.contains(document.elementFromPoint(
                                  r.left+r.width/2,r.top+r.height/2));
                              };
                              const fits=n=>n.scrollWidth<=n.clientWidth+2&&n.getBoundingClientRect().left>=-2&&
                                n.getBoundingClientRect().right<=innerWidth+2;
                              const numericCards=panel&&['summary','priority'].includes(chosen)?
                                [...panel.querySelectorAll('.k592-card strong,.k63-tile strong')].filter(n=>getComputedStyle(n).display!=='none').length:0;
                              const selected=buttons.filter(b=>b.getAttribute('aria-expanded')==='true').map(b=>b.dataset.k69Tool);
                              return {
                                menuOpen:open, buttonCount:buttons.length,
                                toggleValid:!document.querySelector('#k69-advanced-tools')&&toggle.offsetHeight>0&&
                                  toggle.getAttribute('aria-expanded')===String(open)&&controls.length===6&&
                                  controls.every((id,i)=>id&&document.getElementById(id)===buttons[i]),
                                originalNodes:nodes.every(([k,n],i)=>{
                                  const b=buttons[i];
                                  return n?.parentElement===h&&h.querySelectorAll(':scope > '+refs[k]).length===1&&
                                    b?.parentElement===h&&b.matches('button')&&b.dataset.k69Tool===k&&
                                    b.nextElementSibling===n&&!!n.id&&document.getElementById(n.id)===n&&
                                    b.getAttribute('aria-controls')===n.id&&
                                    b.getAttribute('aria-expanded')===String(k===chosen);
                                }),
                                visibility:buttons.every(b=>b.hidden===!open&&
                                  (getComputedStyle(b).display!=='none'&&b.offsetHeight>0)===open),
                                order:!open||buttons.every((b,i)=>{
                                  const prev=i===0?work:nodes[i-1][0]===chosen?panel:buttons[i-1];
                                  return b.getBoundingClientRect().top>=prev.getBoundingClientRect().bottom-1;
                                }),
                                selected,visible:visible.map(([k,n])=>k),chosen,
                                legacyReviewHidden:getComputedStyle(h.querySelector(':scope > .k62-panel')).display==='none',
                                legacyMenuHidden:getComputedStyle(h.querySelector(':scope > .k593-panel')).display==='none',
                                numericCards,gap,
                                clickVisible:!clicked||inView(active)&&panel.getBoundingClientRect().top<innerHeight,
                                adjacentPanel:!panel||panel.offsetHeight>0&&gap>=0&&gap<=24,
                                noOverflow:(!panel||fits(panel))&&(!open||buttons.every(fits))&&fits(work),
                                coverageControl:h.querySelector(':scope > .k592-panel').dataset.k592Original==='true',
                                k593Open:[...h.querySelectorAll(':scope > .k593-panel [data-k593-target][aria-expanded="true"]')].map(x=>x.dataset.k593Target)
                              };
                            }""",clicked)
                            expected=[key] if key else []
                            check(state['menuOpen']==is_open and state['buttonCount']==6 and state['toggleValid'] and
                                  state['originalNodes'] and state['visibility'] and state['order'] and
                                  state['selected']==state['visible']==expected and state['chosen']==key and
                                  state['legacyReviewHidden'] and state['legacyMenuHidden'] and state['numericCards']==0 and
                                  state['adjacentPanel'] and state['noOverflow'] and state['clickVisible'] and
                                  state['coverageControl']==(key=='coverage') and
                                  state['k593Open']==([key] if key in ('k58','k50','k57') else []),
                                  'K70 tool placement, selection or visibility failed '+key,state)
                            return state
                        toggle=page.locator('#dashboard #k69-collection-workbench .k69-source-toggle')
                        advanced_state(False)
                        toggle.click()
                        advanced_state(True)
                        toggle.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
                        page.screenshot(path=str(OUT/(prefix+'advanced-menu.png')))
                        advanced_cases={}
                        # Open each successive button without closing its taller predecessor.
                        for key in ('summary','coverage','priority','k58','k50','k57'):
                            button=page.locator(f'#dashboard > [data-k69-tool="{key}"]')
                            button.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
                            button.click()
                            advanced_cases[key]=advanced_state(True,key,clicked=True)
                            if key=='summary':
                                source=page.locator('#dashboard > .k592-panel')
                                check(source.locator('[data-k592-select="month"]').get_attribute('aria-pressed')=='true',
                                      'Summary original month selection inaccessible')
                                source.locator('[data-k592-select="overdue"]').click()
                                check(source.locator('[data-k592-view="overdue"]').is_visible(),
                                      'Original K592 date grouping failed')
                                if case=='mixed':
                                    check(source.locator('[data-k592-view="overdue"] details.k592-group').count()>=1,
                                          'Original grouped overdue source not present')
                            if key=='priority':
                                source=page.locator('#dashboard > .k63-panel')
                                source.locator('[data-k63-category="estimatedPast"]').click()
                                check(source.locator('[data-k63-view="estimatedPast"]').is_visible(),
                                      'Original K63 supplementary action details failed')
                            if case=='mixed':
                                viewport_shot(page,button,prefix+'tool-'+key)
                        record['advanced']=advanced_cases
                        # Same selection collapses without hiding the optional menu.
                        page.locator('#dashboard [data-k69-tool="k57"]').click()
                        advanced_state(True)
                        click_centered(page.locator('#dashboard [data-k69-tool="k58"]'))
                        advanced_state(True,'k58')
                        record['daySplit']=check_day_split(page,case,False)
                        page.evaluate("() => window.KusheDashboard.refresh()")
                        record['refreshedTool']=advanced_state(True,'k58')
                        check(check_day_split(page,case,True)==record['daySplit'],
                              'K72 K58 lost split rows or open sections on refresh')
                        if case=='mixed':
                            page.locator('#dashboard .k58-panel [data-k72-excluded="missing"]').evaluate(
                                "el=>el.scrollIntoView({block:'center',behavior:'instant'})")
                            page.screenshot(path=str(OUT/(prefix+'day-split.png')))
                        click_centered(toggle)
                        advanced_state(False)
                        check(page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                              'K69G optional tools changed original synthetic snapshot')
                        # Repaint using the authentic dashboard data path, no duplicate panels.
                        page.evaluate("() => window.KusheDashboard.refresh()")
                        again=inspect(page);record['rerender']=again
                        advanced_state(False)
                        check(again['workbenchCount']==1 and again['taskRows']==5 and again['keyMetrics']==3,
                              'K69 duplicate/missing render after refresh',again)
                        check(again['legacyHidden'] and again['reviewHidden'] and again['noHorizontalOverflow'],
                              'Old cards appeared again after dashboard refresh',again)
                        # Simulate stale K68 global: K69 must still work via explicit dashboard hook.
                        page.evaluate("""() => {
                            window.KushePaymentWorkbenchK68=undefined;
                            window.KusheDashboard.refresh();
                        }""")
                        stale=inspect(page)
                        advanced_state(False)
                        check(page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                              'K70 store snapshot changed after tool refresh')
                        check(stale['workbenchCount']==1 and stale['legacyHidden'],
                              'K69 relies on old K68 global or cache',stale)
                        check(not any('collection-workbench-k69' in e for e in errors),
                              'K69 runtime JavaScript exception',errors)
                        # Validate the actual viewport independently of element screenshots.
                        # A sticky ERP header may cover the top of a tall element
                        # when Playwright automatically scrolls for locator.screenshot().
                        # Scroll the real .page-frame to put the workbench title
                        # safely below the sticky header, then measure both controls.
                        if width<=390:
                            mobile=page.evaluate("""async () => {
                              const frame=document.querySelector('#appShell .page-frame');
                              const bar=document.querySelector('#appShell .topbar');
                              const panel=document.querySelector('#dashboard #k69-collection-workbench');
                              const title=panel?.querySelector('.k69-title');
                              const toggle=panel?.querySelector('.k69-source-toggle');
                              if(!frame||!bar||!panel||!title||!toggle)
                                return {missing:true};
                              const barBottom=bar.getBoundingClientRect().bottom;
                              const titleTop=title.getBoundingClientRect().top;
                              frame.scrollTop+=titleTop-barBottom-14;
                              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                              const b=bar.getBoundingClientRect(),t=title.getBoundingClientRect();
                              const titleReadable=t.top>=b.bottom+6&&t.bottom<=innerHeight-6;
                              frame.scrollTop+=toggle.getBoundingClientRect().top-b.bottom-14;
                              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                              const c=toggle.getBoundingClientRect(),barNow=bar.getBoundingClientRect();
                              return {
                                barBottom:barNow.bottom,titleTop:t.top,titleBottom:t.bottom,
                                buttonTop:c.top,buttonBottom:c.bottom,
                                scrollTop:frame.scrollTop,
                                titleReadable,
                                buttonReadable:c.top>=barNow.bottom+6&&c.bottom<=innerHeight-6,
                                buttonNotClipped:c.left>=-2&&c.right<=innerWidth+2,
                                sourceStillHidden:getComputedStyle(
                                  document.querySelector('#dashboard > .k592-panel')).display==='none'
                              };
                            }""")
                            record['mobileViewport']=mobile
                            check(not mobile.get('missing') and mobile['titleReadable'] and
                                  mobile['buttonReadable'] and mobile['buttonNotClipped'] and
                                  mobile['sourceStillHidden'],
                                  'K69 mobile title/action is occluded by sticky ERP toolbar',mobile)
                            page.screenshot(path=str(OUT/(case+'-'+str(width)+'-viewport-visible.png')))
                        page.locator('#dashboard #k69-collection-workbench').screenshot(
                            path=str(OUT/(case+'-'+str(width)+'-workbench.png')))
                        if case=='mixed':
                            # Mount a second source view without swapping or mutating Store.
                            # An open retention panel must disappear with its source.
                            retention=page.locator('#dashboard button[data-k72-retention]')
                            click_centered(retention)
                            check(page.locator('#k72-inline-retention').is_visible(),
                                  'K72 retention missing before empty remount')
                            page.evaluate("""data=>{
                              window.KushePaymentCalendar.mount('#dashboard',data);
                              window.KusheCollectionsK69.mount('#dashboard');
                            }""",fixture('empty'))
                            check_retention(page,'empty',prefix)
                            check_customers(page,'empty',prefix)
                            check(inspect(page)['taskRows']==5,'K72 empty remount lost original tasks')
                            page.evaluate("() => window.KusheDashboard.refresh()")
                            check(retention.count()==1 and retention.get_attribute('aria-expanded')=='false' and
                                  not page.locator('#k72-inline-retention').is_visible() and
                                  page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                                  'K72 stale retention selection or changed source after remount')
                            check_task_days(page,fake,prefix)
                            check_source_permissions(page,fake,prefix)
                        else:
                            check(not page.locator('#dashboard .k77-action').count(),
                                  'K77 phantom sources on empty or orphan fixture')
                        check(not any('collection-source-k77' in e for e in errors),'K77 JavaScript exception',errors)
                        record['status']='PASS'
                        print('PASS real index.html dashboard K79',case,width,flush=True)
                    except Exception:
                        record['status']='FAIL'
                        record['traceback']=traceback.format_exc()
                        page.screenshot(path=str(OUT/(case+'-'+str(width)+'-FAIL.png')))
                        raise
                    finally:
                        results.append(record)
                        context.close()
        finally:
            browser.close()
            server.shutdown()
    (OUT/'RESULT.json').write_text(json.dumps({
        'status':'PASS','browser':'Chromium','actualIndexHTML':True,
        'actualDashboardRender':True,'fakeRecordsOnly':True,'externalRequestsBlocked':True,
        'productionConnected':False,'cases':results
    },ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K79: real ERP HTML, 12 cases, line alignment, overflow, missing-date filters, source permissions, receipt separation, focus, task colors, date boundaries, customer balances, invoices, history, split dates, retention, six tools, refresh and source equality',flush=True)

if __name__=='__main__':
    main()
