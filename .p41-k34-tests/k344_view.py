"""K34.4.1 fixed project grouping and month-separator acceptance; never posts business data."""
from pathlib import Path

from k30_fixture import ARS, PREFIX


def check_view_modes(page, report, device, output: Path):
    prefix = device + ' K34.4.1 '
    def check(label, condition, details=None):
        report.check(prefix + label, condition, details if not condition else None)

    list_panel = page.locator('#receivablesApp .ar-list')
    # K34.4.1 removes the redundant two-mode switch; grouping stays on permanently.
    check('no project/invoice mode buttons are rendered',
          page.locator('#receivablesApp .ar-k344-mode-control, '
                       '#receivablesApp button[data-ar-view-mode="project"], '
                       '#receivablesApp button[data-ar-view-mode="single"]').count() == 0)
    check('default view is permanently the existing same-project grouping',
          list_panel.get_attribute('data-ar-view-mode') == 'project'
          and page.evaluate("()=>KusheReceivableProjectGroups.isGroupingEnabled()")
          and page.evaluate("()=>typeof KusheReceivableListK344.setMode === 'undefined'"))

    originals = page.evaluate("""() => {
      const list=document.querySelector('#receivablesApp .ar-list');
      return [...list.querySelectorAll('.ar-record[data-ar-record]')]
        .map(x=>x.dataset.arRecord).sort();
    }""")
    page.evaluate('()=>KusheReceivables.render()')
    after = page.evaluate("""() => {
      const list=document.querySelector('#receivablesApp .ar-list');
      return [...list.querySelectorAll('.ar-record[data-ar-record]')]
        .map(x=>x.dataset.arRecord).sort();
    }""")
    check('a rerender preserves all individual and merged document identities',
          after == originals, {'before': originals, 'after': after})
    check('no redundant controls reappear after rerender',
          page.locator('#receivablesApp .ar-k344-mode-control, '
                       '#receivablesApp button[data-ar-view-mode="project"], '
                       '#receivablesApp button[data-ar-view-mode="single"]').count() == 0)

    record = page.locator('[data-ar-record="ar:' + ARS[0] + '"]')
    if not record.evaluate('(e)=>e.open'):
        record.locator(':scope > summary').click()
    record.locator(':scope > .ar-record-body > .ar-k342-hero').wait_for(state='visible')
    check('original K34.2 expanded invoice and collection buttons remain available',
          record.locator('.ar-k342-hero').is_visible()
          and record.locator('.receivable-action-collect:visible').count() == 1)
    heading = page.locator('#receivablesApp .ar-list > .ar-list-heading')
    check('compact title without the switch fits device viewport',
          heading.evaluate('(e)=>{const r=e.getBoundingClientRect();'
                           'return r.left >= -1 && r.right <= innerWidth+1 && '
                           'e.scrollWidth <= e.clientWidth+1}'))
    page.screenshot(path=output / (device + '-k3441-fixed-project.png'))
    record.locator(':scope > summary').click()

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
        noModeControls:list.querySelectorAll('.ar-k344-mode-control').length===0,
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
          sample['visibleDates'][-1]=='日期待核對' and sample['noModeControls'],sample)
    page.screenshot(path=output / (device + '-k344-project.png'))
