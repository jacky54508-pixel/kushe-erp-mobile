"""Run cheque detail checks with the existing offline shell and a synthetic snapshot."""
from copy import deepcopy
import json
import os
from pathlib import Path
import runpy
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ui = runpy.run_path(str(ROOT / '.k817t-tests/browser.py'))
seed_script = """
const {seed,boot,ticket,save}=require('./.k817t-tests/fixture.cjs');
(async()=>{
  const h=await boot(seed());
  await save(h,ticket(h,'current','ordinary',{receivedDate:'2026-12-01',dueDate:'2027-01-02'}));
  await save(h,ticket(h,'retention','retained',{number:'AB00987',receivedDate:'2026-12-01',dueDate:'2027-01-02'}));
  console.log(JSON.stringify(h.state()));
})().catch(e=>{console.error(e);process.exitCode=1});
"""


def check(browser, html, seed, width):
    mobile = width == 390
    errors = []
    ledger = dict(data=deepcopy(seed), sync_version=1, updated_at='1')
    ar = seed['receivables'][0]
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        ctx.expose_function('readExample', lambda: ledger)
        ctx.expose_function('writeExample', lambda *args: errors.append('unexpected write'))
        page = ctx.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.clock.set_fixed_time('2027-01-01T04:00:00Z')
        page.set_content(html)
        page.evaluate(ui['shared']['ISOLATE'])
        page.add_script_tag(path=ui['JS'] / 'erp-store.js')
        page.evaluate(ui['offline']['SETUP'], ledger)
        page.add_script_tag(path=ui['JS'] / 'receivable-cheques.js')
        page.add_script_tag(content=ui['billing'])
        page.evaluate(ui['MOUNT'])
        for field in [None, 'receivedDate', 'dueDate']:
            ledger['data'] = deepcopy(seed)
            if field:
                for q in ledger['data']['receivables'][0]['receivableCheques']:
                    q[field] = ' ' + q[field]
                ledger['sync_version'] += 1
                ledger['updated_at'] = str(ledger['sync_version'])
                page.evaluate('row=>refreshExample(row)', ledger)
            before = page.evaluate('snapshot()')
            for ticket in ar['receivableCheques']:
                page.evaluate('([ar,id])=>KusheCheques.openDetail(ar,id)', [ar['id'], ticket['id']])
                if not field:
                    assert page.locator('#chequeClear').is_visible()
                    assert not page.locator('[data-cheque-review]').count()
                else:
                    note = page.locator('[data-cheque-review]')
                    assert note.is_visible() and '待核對' in note.inner_text()
                    assert not page.locator('.cheque-success,#chequeEdit,#chequeCancel,#chequeClear').count()
                assert before == page.evaluate('snapshot()')
                assert not page.evaluate('prepared.length') and not page.evaluate('attempts.length')
                assert not errors, errors
        print('PASS', width, 'ordinary and retention tickets, valid controls, four date warnings, no writes')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '-e', seed_script], cwd=ROOT))
    markup = ui['shared']['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, markup, data, size)
        finally:
            chromium.close()
