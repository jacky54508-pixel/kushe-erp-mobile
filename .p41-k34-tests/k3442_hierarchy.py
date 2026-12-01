"""K34.4.2 visual hierarchy acceptance, synthetic DOM only, no financial writes."""
from pathlib import Path

from k30_fixture import PREFIX


def check_hierarchy(page, report, device, output: Path):
    name = device + ' K34.4.2 '
    def check(label, condition, details=None):
        report.check(name + label, condition, details if not condition else None)

    seeded = page.evaluate(r"""(opts) => {
      const app = document.querySelector('#receivablesApp');
      if (!app) throw new Error('Expected isolated ERP receivables app');
      const fixture = document.createElement('section');
      fixture.id = 'k3442-hierarchy-fixture';
      fixture.dataset.clicks = '0';
      const list = document.createElement('div');
      list.className = 'ar-list';
      const listHeading = document.createElement('div');
      listHeading.className = 'ar-list-heading';
      listHeading.textContent = '三層式合成驗收清單';
      list.append(listHeading);
      fixture.append(list);
      app.append(fixture);

      const customer = opts.prefix + 'HIER-CUSTOMER';
      const project = opts.prefix + 'HIER-PROJECT';
      const customerName = opts.prefix + '合成客戶';
      const projectName = opts.prefix + '合成案場';
      const models = new Map();
      function one(suffix, date, gross, due) {
        const id = opts.prefix + suffix;
        const record = document.createElement('details');
        record.className = 'ar-record';
        record.dataset.arRecord = 'ar:' + id;
        const summary = document.createElement('summary');
        summary.className = 'ar-record-summary';
        summary.innerHTML =
          '<span class="ar-identity"><strong></strong><span class="ar-reference"></span></span>' +
          '<span class="ar-money"><strong></strong></span>' +
          '<span class="ar-money ar-open-amount"><strong></strong></span>' +
          '<span class="ar-status"><strong>未收</strong></span>' +
          '<span class="ar-chevron" aria-hidden="true"></span>';
        summary.querySelector('.ar-identity strong').textContent = projectName;
        summary.querySelector('.ar-reference').textContent = id;
        summary.querySelectorAll('.ar-money strong')[0].textContent = '$' + gross.toLocaleString('en-US');
        summary.querySelectorAll('.ar-money strong')[1].textContent = '$' + due.toLocaleString('en-US');
        const body = document.createElement('div');
        body.className = 'ar-record-body';
        const button = document.createElement('button');
        button.className = 'k3442-original-button';
        button.type = 'button';
        button.textContent = '原收款操作測試';
        button.addEventListener('click', () => fixture.dataset.clicks = String(Number(fixture.dataset.clicks) + 1));
        body.append(button);
        record.append(summary, body);
        list.append(record);
        models.set(id, {
          billingDate: date,
          customerName,
          projectName,
          row: {customer, project, date}
        });
        return record;
      }
      const a = one('NOV-2026', '2026-11-09', 32550, 32550);
      const b = one('JUL-2026', '2026-07-13', 40950, 40950);
      const count = KusheReceivableProjectGroups.enhance(fixture, models, {
        money: v => '$' + v.toLocaleString('en-US')
      });
      const grouped = KusheReceivableListK344.enhance(fixture, models);
      const wrapper = list.querySelector(':scope > .ar-k343-project-group');
      const info = wrapper?.querySelector(':scope > .ar-k3442-info');
      const blocks = [...(wrapper?.querySelectorAll('.ar-k344-month-block') || [])];
      const actual = [...(wrapper?.querySelectorAll('.ar-record') || [])];
      const data = {
        groupCount: count,
        monthRendered: grouped,
        hierarchy: wrapper?.classList.contains('ar-k3442-hierarchy'),
        infoCollapsed: Boolean(info && !info.open),
        infoCount: wrapper?.querySelectorAll(':scope > .ar-k3442-info').length,
        infoTitle: info?.querySelector('summary')?.textContent,
        originalStoredText: info?.querySelector('p')?.textContent,
        months: blocks.map(x => x.dataset.arMonth),
        distinctRecords: new Set(actual).size === 2 && actual.length === 2 &&
            actual.includes(a) && actual.includes(b),
        ids: actual.map(x => x.dataset.arRecord),
        groupMoney: [...(wrapper?.querySelectorAll(':scope > summary .ar-k343-project-amount strong') || [])]
          .map(x => x.textContent),
        preservedButtons: actual.every(x => x.querySelector('.k3442-original-button')),
        strayControls: list.querySelectorAll('.ar-k344-mode-control').length
      };
      wrapper.open = true;
      return data;
    }""", {"prefix": PREFIX})
    check('project group keeps two original linked receivables',
          seeded['groupCount'] == 1 and seeded['distinctRecords']
          and seeded['groupMoney'] == ['$73,500', '$73,500'], seeded)
    check('blue project group displays two descending month sections',
          seeded['hierarchy'] and seeded['monthRendered'] and
          seeded['months'] == ['2026-11', '2026-07'], seeded)
    check('old long notice is behind one collapsed accessible information control',
          seeded['infoCollapsed'] and seeded['infoCount'] == 1
          and '帳款說明' in seeded['infoTitle']
          and '各自獨立保存' not in seeded['infoTitle']
          and '獨立保存' in seeded['originalStoredText'], seeded)
    check('original document buttons remain bound, single instances',
          seeded['preservedButtons'] and seeded['strayControls'] == 0, seeded)

    fixture = page.locator('#k3442-hierarchy-fixture')
    wrapper = fixture.locator('.ar-k3442-hierarchy')
    header = wrapper.locator(':scope > summary')
    month = wrapper.locator('.ar-k344-month-block').first
    record = month.locator('.ar-k344-month-records > .ar-record').first
    note = wrapper.locator(':scope > .ar-k3442-info')
    note_summary = note.locator(':scope > summary')
    note_body = note.locator(':scope > p')

    check('hierarchy shows three distinct background layers and inset cards',
          page.evaluate(r"""() => {
            const g=document.querySelector('#k3442-hierarchy-fixture .ar-k343-project-summary');
            const m=document.querySelector('#k3442-hierarchy-fixture .ar-k344-month-block');
            const c=document.querySelector('#k3442-hierarchy-fixture .ar-k344-month-records > .ar-record');
            const color = e => getComputedStyle(e).backgroundColor;
            const groupRect = g.getBoundingClientRect();
            const monthRect = m.getBoundingClientRect();
            const cardRect = c.getBoundingClientRect();
            return color(g) !== color(m) && color(m) !== color(c) &&
              color(g) !== color(c) && monthRect.left > groupRect.left &&
              cardRect.left > monthRect.left;
          }"""))
    check('compact note hides full text until intentionally expanded',
          note_summary.is_visible() and not note_body.is_visible())
    note_summary.click()
    check('expandable note retains the full financial disclaimer without closing parent',
          note.evaluate('(e)=>e.open') and wrapper.evaluate('(e)=>e.open') and note_body.is_visible())
    note_summary.click()
    check('note can be collapsed again while monthly records remain shown',
          not note.evaluate('(e)=>e.open') and month.is_visible())
    record.locator(':scope > summary').click()
    button = record.locator('.k3442-original-button')
    button.click()
    check('original operation event is still attached to the same invoice',
          fixture.get_attribute('data-clicks') == '1')
    check('responsive nested project and invoice stay inside the viewport',
          fixture.evaluate(r"""(root) => {
            const elements = [root.querySelector('.ar-k343-project-summary'),
              root.querySelector('.ar-k344-month-heading'),
              root.querySelector('.ar-k344-month-records > .ar-record-summary'),
              root.querySelector('.ar-k344-month-records > .ar-record')].filter(Boolean);
            return elements.every(e => {
              const b=e.getBoundingClientRect();
              return b.left >= -1 && b.right <= innerWidth + 1 &&
                e.scrollWidth <= e.clientWidth + 1;
            });
          }"""))
    record.locator(':scope > summary').click()
    header.scroll_into_view_if_needed()
    fixture.screenshot(path=output / (device + '-k3442-three-levels.png'))
    fixture.evaluate('(root)=>root.remove()')
