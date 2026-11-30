"""K34.4 isolated visual-mode and month-separator acceptance; never posts business data."""
from pathlib import Path

from k30_fixture import ARS, PREFIX


def check_view_modes(page, report, device, output: Path):
    prefix = device + ' K34.4 '
    def check(label, condition, details=None):
        report.check(prefix + label, condition, details if not condition else None)

    toolbar = page.locator('#receivablesApp .ar-k344-mode-control')
    buttons = toolbar.locator('button')
    check('two accessible view mode buttons exist', buttons.count() == 2
          and buttons.first.get_attribute('aria-pressed') == 'true'
          and buttons.nth(1).get_attribute('aria-pressed') == 'false')
    list_panel = page.locator('#receivablesApp .ar-list')
    check('original project grouping remains the default',
          list_panel.get_attribute('data-ar-view-mode') == 'project')

    # Toggle in the real K34.3A/K34.2 synthetic ERP renderer.
    originals = page.evaluate("""() => {
      const list = document.querySelector('#receivablesApp .ar-list');
      return [...list.querySelectorAll('.ar-record[data-ar-record]')].map(x=>x.dataset.arRecord).sort();
    }""")
    toolbar.locator('[data-ar-view-mode="single"]').click()
    flat = page.locator('#receivablesApp .ar-list')
    check('individual mode does not rebuild accounting records', flat.get_attribute('data-ar-view-mode') == 'single'
          and flat.locator(':scope > .ar-k343-project-group').count() == 0)
    individual = page.evaluate("""() => {
      const list = document.querySelector('#receivablesApp .ar-list');
      return [...list.querySelectorAll(':scope > .ar-record[data-ar-record]')].map(x=>x.dataset.arRecord).sort();
    }""")
    check('individual view preserves all original and external document IDs',
          individual == originals, {'flat': individual, 'originals': originals})
    check('toggle aria states update together',
          flat.locator('[data-ar-view-mode="single"]').get_attribute('aria-pressed') == 'true'
          and flat.locator('[data-ar-view-mode="project"]').get_attribute('aria-pressed') == 'false')
    record = flat.locator('[data-ar-record="ar:' + ARS[0] + '"]')
    # K34 remembers expanded source cards; a second click can close an already-open original.
    if not record.evaluate('(e)=>e.open'):
        record.locator(':scope > summary').click()
    record.locator(':scope > .ar-record-body > .ar-k342-hero').wait_for(state='visible')
    check('individual mode preserves original bound detail',
          record.locator('.ar-k342-hero').is_visible()
          and record.locator('.receivable-action-collect:visible').count() == 1)
    header = flat.locator(':scope > .ar-list-heading')
    check('mode controls fit the viewport',
          header.evaluate('(e)=>{const x=e.getBoundingClientRect();return x.left>=-1 && x.right<=innerWidth+1 && e.scrollWidth<=e.clientWidth+1}'))
    page.screenshot(path=output / (device + '-k344-individual.png'))
    record.locator(':scope > summary').click()

    flat.locator('[data-ar-view-mode="project"]').click()
    project = page.locator('#receivablesApp .ar-list')
    after = page.evaluate("""() => {
      const list=document.querySelector('#receivablesApp .ar-list');
      return [...list.querySelectorAll('.ar-record[data-ar-record]')].map(x=>x.dataset.arRecord).sort();
    }""")
    check('switch back to project mode keeps source identity and buttons',
          project.get_attribute('data-ar-view-mode') == 'project'
          and after == originals)
    check('project mode is selected and keyboard-focusable',
          project.locator('[data-ar-view-mode="project"]').get_attribute('aria-pressed') == 'true'
          and project.locator('[data-ar-view-mode="project"]').get_attribute('type') == 'button')
    # Check a small synthetic DOM with the same real production UI enhancer.
    sample = page.evaluate(r"""(opts) => {
      const root=document.createElement('section'),list=document.createElement('div');
      list.className='ar-list'; root.append(list);
      const header=document.createElement('div');header.className='ar-list-heading';list.append(header);
      const group=document.createElement('details');
      group.className='ar-k343-project-group'; group.open=true;
      const holder=document.createElement('div'); holder.className='ar-k343-project-records';
      group.append(document.createElement('summary'),holder);
      list.append(group);
      const models=new Map();
      let calls=0;
      const make=(key, date, merged=false) => {
        const record=document.createElement('details');
        record.className='ar-record';record.dataset.arRecord=(merged?'group:':'ar:')+key;
        const summary=document.createElement('summary');
        summary.textContent=key;
        const body=document.createElement('div');
        const button=document.createElement('button');
        button.type='button';button.textContent='原收款／文件按鈕';
        button.onclick=()=>calls++;
        body.append(button);
        if(merged) {
          const stamp=document.createElement('span');
          stamp.className='bg-document-date-value';
          stamp.textContent=date+' 文件';
          body.append(stamp);
        } else {
          models.set(key,{billingDate:date,row:{date},sourceNo:key});
        }
        record.append(summary,body);
        return {record,button};
      };
      const rows=[
        make(opts.prefix+'OCT', '2026-10-09'),
        make(opts.prefix+'NOV', '2026-11-15'),
        make(opts.prefix+'UNKNOWN', ''),
        make(opts.prefix+'DOC', '2026/09/22', true),
        make(opts.prefix+'NOV-2', '2026-11-02')
      ];
      rows.forEach(({record})=>holder.append(record));
      const originals=rows.map(x=>x.record);
      const buttons=rows.map(x=>x.button);
      const changed=KusheReceivableListK344.enhance(root,models);
      const blocks=[...holder.querySelectorAll(':scope > .ar-k344-month-block')];
      const keys=blocks.map(b=>b.dataset.arMonth);
      const ordered=[...holder.querySelectorAll('.ar-record')].map(r=>r.dataset.arRecord);
      buttons.forEach(b=>b.click());
      return {
        changed, keys, ordered, calls,
        unique:new Set([...holder.querySelectorAll('.ar-record')]).size===5,
        sameNodes:originals.every(x=>x.parentElement?.classList.contains('ar-k344-month-records')),
        singleToolbar:list.querySelectorAll('.ar-k344-mode-control').length===1,
        visibleDates:blocks.map(b=>b.querySelector('.ar-k344-month-title')?.textContent),
        sections:blocks.map(b=>b.querySelectorAll('.ar-record').length)
      };
    }""", {'prefix': PREFIX})
    check('months sorted newest first with unknown date last',
          sample['changed'] and sample['keys'] == ['2026-11', '2026-10', '2026-09', 'unknown']
          and sample['sections'] == [2, 1, 1, 1], sample)
    check('original invoice, receipt and merged document nodes not cloned',
          sample['unique'] and sample['sameNodes'] and sample['calls'] == 5, sample)
    check('saved document month kept separate from source billing months',
          sample['visibleDates'][:3] == ['2026 年 11 月','2026 年 10 月','2026 年 9 月'],sample)
    check('no guessed dates for incomplete source',
          sample['visibleDates'][-1]=='日期待核對' and sample['singleToolbar'],sample)
    page.screenshot(path=output / (device + '-k344-project.png'))
