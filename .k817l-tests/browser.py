"""Offline desktop/mobile checks of the actual receipt history and reversal dialog."""
import argparse
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
receipts = runpy.run_path(str(ROOT / '.k816u-tests/browser.py'))
shared = receipts['base']['shared']
source = (JS / 'billing.js').read_text(encoding='utf-8')
marker = 'window.KusheBilling={'
assert source.count(marker) == 1
# Export just the private handler inside our isolated test context.
billing = source.replace(marker, marker + 'deleteReceiptAction,')
FIELDS = ('日期　2026-11-30', '銀行　合成銀行', '金額　NT$ 500', '手續費　NT$ 15', '銀行入帳　NT$ 485')
EDIT = """
const {boot, bank}=require('./.k46-tests/store_fixture.cjs');
(async () => {
  const data=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  const h=await boot(data), [item]=data.receipts;
  await h.call('updateReceipt',item.id,{receivableId:item.receivableId,bankId:bank,
    paymentMethod:'銀行轉帳',date:'2026-12-02',amount:300,fee:12,feePayer:'company'});
  if(h.commits.length!==1||h.prohibited.length)throw new Error('unexpected fixture activity');
  process.stdout.write(JSON.stringify(h.state()));
})().catch(e=>{console.error(e);process.exitCode=1});
"""


def examples():
    seed = subprocess.check_output(['node', '-e', receipts['SEED']], cwd=ROOT)
    edited = subprocess.check_output(['node', '-e', EDIT], cwd=ROOT, input=seed)
    old, new = map(json.loads, (seed, edited))
    for data, day, principal, fee, net in ((old, '2026-11-30', 500, 15, 485),
                                           (new, '2026-12-02', 300, 12, 288)):
        row, = data['receipts']
        bank, = data['banks']
        credit, = [r for r in data['bankTransactions'] if r['id'] == row['bankTransactionId']]
        assert (row['date'], row['amount'], row['fee']) == (day, principal, fee)
        assert (credit['date'], credit['amount'], credit['bankId']) == (day, net, bank['id'])
        assert bank['balance'] == 20100 + net and bank['name'] == '合成銀行'
    assert old['receipts'][0]['id'] == new['receipts'][0]['id']
    return old, new


VERIFY = """
const {boot}=require('./.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),vm=require('node:vm');
(async()=>{
  const {pair,script,fields}=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
  const initial=await boot(pair[0]),edited=await boot(pair[1]);
  const old=initial.state(),fresh=edited.state(),[item]=old.receipts;
  let active=initial,confirming=false;
  const calls=[],dialogs=[],notices=[];
  const store={
    getState:()=>active.state(),
    reversalReview:(...args)=>active.call('reversalReview',...args),
    deleteReceipt:(...args)=>{
      calls.push(args);active=edited;
      return active.call('deleteReceipt',...args);
    }
  };
  const window={KuSheERPStore:store,KusheKpi:{register(){}},KushePhase1:{toast:message=>notices.push(message)},
    addEventListener(){},confirm:message=>{dialogs.push(message);return confirming}};
  const document={querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
  vm.runInNewContext(script,{window,document,console,setInterval(){}},{timeout:4000});
  const remove=()=>window.KusheBilling.deleteReceiptAction(item.id,item.receivableId,old);
  await remove();
  assert.ok(fields.every(text=>dialogs[0].includes(text)),dialogs[0]);
  assert.deepEqual([dialogs.length,calls.length,notices.length],[1,0,0]);
  confirming=true;
  await remove();await remove();
  assert.deepEqual([dialogs.length,calls.length,notices.length],[2,1,2]);
  assert.equal(calls[0][1].expectedReversalSnapshot,initial.call('reversalReview','deleteReceipt',item.id,old).snapshot);
  for(const message of notices)assert.match(message,/已變更.*重新/);
  assert.deepEqual(initial.state(),old);assert.deepEqual(edited.state(),fresh);
  for(const h of [initial,edited])assert.deepEqual([h.prohibited,h.commits],[[],[]]);
  console.log('PASS synthetic confirmation fields, cancel, stale submit, stale history and zero writes');
})().catch(e=>{console.error(e);process.exitCode=1});
"""

SETUP = """async ([old, fresh]) => {
  const reader=window.KuSheERPStore;
  window.KushePhase1={toast:message=>notices.push(String(message))};
  window.notices=[];window.calls=[];
  window.KusheCloudSync={commitTemporarySnapshot:async()=>{
    attempts.push('commit');throw Error('unexpected commit');
  }};
  window.snapshot=()=>JSON.stringify(reader.getState());
  window.advance=async()=>{
    await reader.loadEphemeralSnapshot(fresh,{userId:'SYN',syncVersion:2});
    return snapshot();
  };
  await reader.loadEphemeralSnapshot(old,{userId:'SYN',syncVersion:1});
  window.KuSheERPStore=Object.freeze({...reader,load:async()=>{},
    deleteReceipt:async (...args)=>{
      calls.push(args);
      if(window.editOnSubmit)window.changed=await advance();
      return reader.deleteReceipt(...args);
    }
  });
  window.displayed=reader.getState();
  const [item]=displayed.receipts;
  window.removeReceipt=()=>KusheBilling.deleteReceiptAction(item.id,item.receivableId,displayed);
  return snapshot();
}"""


def check(browser, html, pair, width):
    mobile = width == 390
    errors, dialogs = [], []
    accept = False

    def respond(dialog):
        dialogs.append((dialog.type, dialog.message))
        dialog.accept() if accept else dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             has_touch=mobile, is_mobile=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', respond)
        page.clock.set_fixed_time('2026-12-25T06:00:00Z')
        page.set_content(html)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'kpi-navigation.js')
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(SETUP, pair)
        page.add_script_tag(content=billing)
        page.evaluate('removeReceipt()')
        assert len(dialogs) == 1 and dialogs[0][0] == 'confirm', (dialogs, errors)
        message = dialogs[0][1]
        assert all(value in message for value in FIELDS), message
        assert not page.evaluate('calls.length || notices.length || attempts.length')
        assert page.evaluate('snapshot()') == initial and not errors, errors

        # Change the same receipt between approval and the Store's write queue.
        accept = True
        page.evaluate('window.editOnSubmit=true')
        page.evaluate('removeReceipt()')
        assert page.evaluate('notices.length === 1'), page.evaluate('notices')
        assert len(dialogs) == 2 and dialogs[1] == dialogs[0]
        assert page.evaluate('calls.length===1 && Boolean(calls[0][1]?.expectedReversalSnapshot)')
        assert page.evaluate('changed===snapshot() && !attempts.length')
        assert page.evaluate('KuSheERPStore.getState().receipts[0].amount') == 300

        # The original controls still display November, but December is now current.
        page.evaluate('removeReceipt()')
        assert page.evaluate('notices.length === 2'), page.evaluate('notices')
        assert len(dialogs) == 2 and page.evaluate('calls.length===1')
        notices = page.evaluate('notices')
        assert all('已變更' in message and '重新' in message for message in notices), notices
        assert page.evaluate('changed===snapshot() && !attempts.length') and not errors, errors
        print('PASS', width, 'confirmation, cancel, stale submit, stale history and zero writes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify-fixture', action='store_true')
    args = parser.parse_args()
    pair = examples()
    if args.verify_fixture:
        payload = json.dumps(dict(pair=pair, script=billing, fields=FIELDS), ensure_ascii=False).encode()
        subprocess.run(['node', '-e', VERIFY], cwd=ROOT, input=payload, check=True)
        raise SystemExit(0)
    html = shared['shell']()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width in (1440, 390):
                check(browser, html, pair, width)
        finally:
            browser.close()
