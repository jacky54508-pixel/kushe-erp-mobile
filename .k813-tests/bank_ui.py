"""Synthetic, in-memory bank ledger and reconciliation. No server, cloud or user data."""
import json
import os
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/tmp/k813-ui')
VIEWPORTS = {'desktop': (1440, 1000), 'mobile': (390, 844)}
REPORT = dict(syntheticOnly=True, checks=0, pageErrors=[], externalRequests=[], failures=[], viewports=VIEWPORTS)
# Produce the rows through the public Store writers and the in-memory fixture.
FIXTURE = """
const {newSeed,boot,bank,vendor}=require('./.k46-tests/store_fixture.cjs');
(async()=>{
  const s=newSeed(), bill='SYN-K30-BILL-C', receivableId=bill+'-AR';
  for (const [key,id] of Object.entries({billings:bill,receivables:receivableId,banks:bank,projects:'SYN-K30-PROJECT-C'}))
    s[key]=s[key].filter(r=>r.id===id);
  for (const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll',
    'commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements']) s[key]=[];
  s.meta={};
  const h=await boot(s), ar={receivableId,collectionType:'employee_cash',collectorEmployeeId:s.employees[0].id};
  const cash=await h.call('addReceipt',{...ar,date:'2026-11-27',amount:400,idempotencyKey:'hold'});
  await h.call('completeEmployeeCashHandover',cash.id,{date:'2026-12-01',bankId:bank});
  await h.call('addReceipt',{...ar,date:'2026-11-28',amount:800,idempotencyKey:'pending'});
  const pay={bankId:bank,fee:15,feePayer:'company'};
  await h.call('addReceipt',{...pay,receivableId,date:'2026-12-02',amount:1000,idempotencyKey:'wire'});
  const {payableId}=await h.call('addInventoryReceipt',{material:'material-'+vendor,date:'2026-12-03',
    quantity:3,unitPrice:100,idempotencyKey:'stock'});
  await h.call('addPayablePayment',{...pay,payableId,date:'2026-12-04',amount:300,idempotencyKey:'vendor'});
  await h.call('addRetentionReceipt',{...pay,feePayer:'counterparty',receivableId,
    date:'2026-12-10',amount:500,idempotencyKey:'retained'});
  if(h.prohibited.length) throw Error('unexpected access');
  console.log(JSON.stringify(h.state()));
})().catch(e=>{console.error(e);process.exitCode=1});
"""


def check(label, actual, expected):
    REPORT['checks'] += 1
    if actual != expected:
        raise AssertionError(f'{label}: {actual!r} != {expected!r}')


def run_case(browser, device, fixture):
    w, h = VIEWPORTS[device]
    context = browser.new_context(viewport=dict(width=w, height=h), is_mobile=device == 'mobile',
                                  has_touch=device == 'mobile', service_workers='block')
    try:
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda err: REPORT['pageErrors'].append(str(err)))
        root = 'http://127.0.0.1/synthetic-bank'
        source = (ROOT / 'index.html').read_text(encoding='utf8')
        body = re.search(r'<main[^>]*id="banksView".*?</main>', source, re.S)[0].replace(' hidden>', '>')
        html = '<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,">' \
               '<body data-route="banks"><div id="appShell"><div class="page-frame">' + body + '</div></div></body>'

        def intercept(route):
            if route.request.url == root and route.request.is_navigation_request() and route.request.method == 'GET':
                return route.fulfill(content_type='text/html', body=html)
            REPORT['externalRequests'].append(route.request.resource_type)
            route.abort()

        context.route('**/*', intercept)
        page.goto(root)
        page.clock.set_fixed_time(datetime(2026, 12, 21, 4, tzinfo=timezone.utc))
        page.evaluate("""() => {
          window.KusheAuthGate={session:()=>({access_token:'SYN'}),user:()=>({id:'SYN'})};
          window.writes=[];
          for(const [obj,keys] of [[Storage.prototype,['setItem','removeItem','clear']],
              [indexedDB,['open','deleteDatabase']]]) for (const key of keys) {
            obj[key]=()=>{writes.push(key);throw Error('persistent write: '+key)};
          }
        }""")
        for css in re.findall(r'href="(assets/css/[-\w.]+\.css)\?', source):
            page.add_style_tag(path=str(ROOT / css))
        for module in ('erp-store', 'kpi-navigation', 'dashboard', 'banks'):
            page.add_script_tag(path=str(ROOT / 'assets/js' / (module + '.js')))
        page.evaluate("""async s => {
          await KuSheERPStore.loadEphemeralSnapshot(s,{userId:'SYN',syncVersion:1});
          await KusheBanks.activate();
        }""", fixture)
        check('initial state', page.evaluate('KuSheERPStore.getState()'), fixture)

        def ledger(month, amounts, running):
            check('selected month', page.locator('[data-bank-month-input]').input_value(), month)
            check('summary', page.locator('.bank-month-summary strong').all_inner_texts(), amounts)
            rows = page.locator('.bank-running-balance:visible')
            check('running balances newest first', rows.all_inner_texts(), running)
            check('dashboard cash flow', page.evaluate('m=>KusheDashboard.readSnapshot(m).cash', month),
                  1570 if running else 0)
            check('current balance', page.locator('.bank-current-balance-amount strong').inner_text(), '$21,570')

        ledger('2026-12', ['$20,000', '$1,885', '$315', '$21,570'], ['$21,570', '$21,070', '$21,385', '$20,400'])
        check('income after fees', page.locator('.bank-income-amount:visible').all_inner_texts(), ['$500', '—', '$985', '$400'])
        check('payment including fee', page.locator('.bank-expense-amount:visible').all_inner_texts(), ['—', '$315', '—', '—'])
        check('responsive transaction list', page.locator('.bank-ledger-mobile-list').is_visible(), device == 'mobile')
        page.screenshot(path=str(OUT / (device + '-ledger.png')))
        page.locator('[data-bank-month-action=previous]').click()
        ledger('2026-11', ['$20,000', '$0', '$0', '$20,000'], [])
        page.locator('[data-bank-month-action=next]').click()
        page.locator('[data-bank-view=reconciliation]').click()
        summary = page.locator('.bank-reconciliation-summary')
        check('normal rows', summary.get_attribute('data-normal-count'), '4')
        check('pending is not an error', summary.get_attribute('data-abnormal-count'), '0')
        pending = page.locator('[data-reconciliation-status=employee-cash-pending]:visible')
        check('only one pending receipt', pending.count(), 1)
        check('responsive reconciliation', pending.evaluate('el=>el.tagName'), 'ARTICLE' if device == 'mobile' else 'TR')
        check('held cash visible', '$800' in pending.inner_text(), True)
        pending.scroll_into_view_if_needed()
        page.screenshot(path=str(OUT / (device + '-pending.png')))
        page.locator('[data-bank-reconciliation-normal-toggle]').click()
        normal = page.locator('[data-reconciliation-status=normal]:visible')
        check('all posted rows', normal.count(), 4)
        page.locator('[data-bank-reconciliation-filter=month]').select_option('2026-12')
        check('cross-period handover by posting date', normal.count(), 4)
        check('pending from prior month excluded', pending.count(), 0)
        page.locator('[data-bank-reconciliation-filter=month]').select_option('2026-11')
        check('no bank posting at custody date', normal.count(), 0)
        check('still pending', pending.count(), 1)
        check('viewing never modifies records', page.evaluate('KuSheERPStore.getState()'), fixture)
        check('no durable access', page.evaluate('writes'), [])
        print('PASS', device, 'bank ledger, running balances, fees and cross-period handover')
    finally:
        context.close()


def main():
    OUT.mkdir(exist_ok=True)
    try:
        fixture = json.loads(subprocess.check_output(['node', '-e', FIXTURE], cwd=ROOT,
                             env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'}))
        with sync_playwright() as pw:
            executable = os.getenv('CHROMIUM_PATH') or (None if Path(pw.chromium.executable_path).is_file()
                                                       else shutil.which('chromium'))
            browser = pw.chromium.launch(headless=True, executable_path=executable)
            for device in VIEWPORTS:
                run_case(browser, device, fixture)
            browser.close()
        for key in ('pageErrors', 'externalRequests'):
            check(key, REPORT[key], [])
        REPORT['status'] = 'PASS'
    except Exception as error:
        REPORT['status'] = 'FAIL'
        REPORT['failures'].append(str(error)[:600])
        raise
    finally:
        (OUT / 'RESULT.json').write_text(json.dumps(REPORT, indent=2), encoding='utf8')


if __name__ == '__main__':
    main()
