"""K34.4.4 presentation-only dual-status accounting acceptance (synthetic data)."""
from pathlib import Path

from k30_fixture import ARS, PREFIX


def check_enterprise_finance(page, report, device, output: Path):
    def check(label, condition, detail=None):
        report.check(device + ' K34.4.4 ' + label, condition, detail if not condition else None)

    # Existing bound K34.2 list, with financial ledgers still read from isolated synthetic store.
    existing = page.locator('#receivablesApp .ar-record[data-ar-record="ar:' + ARS[0] + '"]')
    if not existing.evaluate('(e)=>e.open'):
        existing.locator(':scope > summary').click()
    hero = existing.locator(':scope > .ar-record-body > .ar-k342-hero')
    hero.wait_for(state='visible')
    check('original receivable shows separate current-period and retention states',
          existing.locator(':scope > summary .ar-k3444-dual-status strong').count() == 1
          and existing.locator(':scope > summary .ar-k3444-retention-chip').count() == 1
          and hero.locator('.ar-k3444-retention-tag').count() == 1)
    check('original four numbers reordered without recalculation',
          hero.locator('.ar-k342-metric dt').all_text_contents() ==
            ['本期未收', '保留款待收', '本期已沖銷', '調整後請款金額']
          and '$50,000' in hero.inner_text()
          and '$4,500' in hero.inner_text()
          and '$40,000' in hero.inner_text()
          and '$94,500' in hero.inner_text())
    check('original current-period collection action remains bound',
          existing.locator('.receivable-action-collect:visible').count() == 1)
    check('original retention collection action remains bound',
          existing.locator('.receivable-action-retention:visible').count() == 1)

    # Construct a separate synthetic visual source without touching ERP Store.
    results = page.evaluate(r"""(opts) => {
      const fixture = document.createElement('section');
      fixture.id = 'k3444-enterprise-fixture';
      fixture.dataset.handled = '0';
      const make = (id, due, retention, retained, paid, gross, valid = true) => {
        const record = document.createElement('details');
        record.open = true;
        record.className = 'ar-record';
        record.dataset.arRecord = 'ar:' + id;
        const summary = document.createElement('summary');
        summary.className = 'ar-record-summary';
        summary.innerHTML = '<span class="ar-identity"><strong>合成工程</strong></span>' +
          '<span class="ar-money"><strong>$1,310,400</strong></span>' +
          '<span class="ar-money ar-open-amount"><strong>$0</strong></span>' +
          '<span class="ar-status"><strong>本期已沖銷</strong></span>' +
          '<span class="ar-chevron"></span>';
        const body = document.createElement('div');
        body.className = 'ar-record-body';
        const hero = document.createElement('section');
        hero.className = 'ar-k342-hero';
        hero.innerHTML =
          '<div class="ar-k342-hero-top"><div class="ar-k342-hero-identity">' +
            '<h3>合成工程</h3><span>驗收單據</span></div>' +
            '<div class="ar-k342-hero-tags"><span class="ar-k342-state">本期已沖銷</span>' +
            '<span class="ar-k342-invoice">已開發票</span></div></div>' +
          '<dl class="ar-k342-metrics">' +
            [['調整後請款金額',gross],['本期未沖銷',due],['本期已沖銷',paid],['保留款待收',retained]]
              .map(([title,amount])=>'<div class="ar-k342-metric"><dt>'+title+'</dt><dd>$'+amount.toLocaleString('en-US')+'</dd></div>').join('') +
          '</dl>';
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'k3444-original-action';
        action.textContent = '原本收款按鈕';
        action.addEventListener('click', () => {
          fixture.dataset.handled = String(Number(fixture.dataset.handled) + 1);
        });
        body.append(hero, action);
        record.append(summary, body);
        fixture.append(record);
        const model = {
          row: {received: paid, billingGross: gross, financial: {valid}},
          outstanding: due, retention, retentionOutstanding: retained,
          received: paid, statusText: due > 0 ? '部分沖銷' : '本期已沖銷'
        };
        return {record, model, hero, action};
      };
      // This is the user's reported case: current-period $0 but retention $52,364 remains.
      const settled = make(opts.prefix + 'SETTLED-RETENTION', 0, 52364, 52364, 1185600, 1310400);
      const partial = make(opts.prefix + 'PARTIAL-NORETENTION', 20000, 0, 0, 40000, 60000);
      const questionable = make(opts.prefix + 'INVALID', 0, 52364, 52364, 1185600, 1310400, false);
      const models = new Map([
        [opts.prefix + 'SETTLED-RETENTION',settled.model],
        [opts.prefix + 'PARTIAL-NORETENTION',partial.model],
        [opts.prefix + 'INVALID',questionable.model]
      ]);
      document.querySelector('#receivablesApp').append(fixture);
      const originalElements = [settled.action, partial.action, questionable.action];
      const ui = {money:value => '$' + value.toLocaleString('en-US')};
      KusheReceivableFinanceUiK3444.enhance(fixture,models,ui);
      for (const row of [settled,partial,questionable]) {
        KusheReceivableFinanceUiK3444.updateHero(row.record,row.model,ui);
      }
      const period = settled.record.querySelector(':scope > summary .ar-status strong')?.textContent;
      const retain = settled.record.querySelector(':scope > summary .ar-k3444-retention-chip')?.textContent;
      const tags = [...settled.hero.querySelectorAll('.ar-k342-hero-tags > span')].map(n=>n.textContent);
      const details = settled.hero.querySelector('.ar-k3444-conclusion')?.textContent;
      const labels = [...settled.hero.querySelectorAll('.ar-k342-metric dt')].map(n=>n.textContent);
      const amounts = [...settled.hero.querySelectorAll('.ar-k342-metric dd')].map(n=>n.textContent);
      originalElements.forEach(button=>button.click());
      const duplicateBefore=settled.hero.querySelectorAll('.ar-k3444-conclusion').length;
      KusheReceivableFinanceUiK3444.updateHero(settled.record,settled.model,ui);
      const duplicateAfter=settled.hero.querySelectorAll('.ar-k3444-conclusion').length;
      return {
        period,retain,tags,details,labels,amounts,duplicateBefore,duplicateAfter,
        partialCurrent:partial.record.querySelector('.ar-status strong')?.textContent,
        partialRetention:partial.hero.querySelector('.ar-k3444-retention-tag')?.textContent,
        invalidPeriod:questionable.record.querySelector('.ar-status strong')?.textContent,
        invalidConclusion:questionable.hero.querySelector('.ar-k3444-conclusion')?.textContent,
        invalidMetrics:[...questionable.hero.querySelectorAll('.ar-k342-metric dd')].map(x=>x.textContent),
        buttonNodesPreserved: originalElements.every(b=>b.isConnected),
        handled:Number(fixture.dataset.handled),
        statusNotCloned:settled.record.querySelectorAll('.ar-k3444-retention-chip').length===1
      };
    }""", {"prefix": PREFIX})
    check('zero current outstanding still highlights pending retention separately',
          results['period'] == '本期已沖銷' and results['retain'] == '保留款待收'
          and '保留款待收 $52,364' in results['tags'], results)
    check('plain-language summary describes unsettled retention without claiming full payment',
          results['details'] == '本期請款已全數沖銷，另有保留款 $52,364 待收。', results)
    check('summary cards prioritize due and retained money, keeping all displayed values',
          results['labels']==['本期未收','保留款待收','本期已沖銷','調整後請款金額']
          and results['amounts']==['$0','$52,364','$1,185,600','$1,310,400'],results)
    check('partial current payment and no retention remain separate',
          '部分沖銷' in results['partialCurrent']
          and results['partialRetention']=='無保留款',results)
    check('unreconciled source never gets falsely marked settled',
          results['invalidPeriod']=='本期待核對'
          and '待核對' in results['invalidConclusion']
          and all(x=='待核對' for x in results['invalidMetrics']),results)
    check('existing receipt button objects and callbacks stay unchanged',
          results['buttonNodesPreserved'] and results['handled']==3,results)
    check('repeated decoration does not duplicate badges or text',
          results['statusNotCloned'] and results['duplicateBefore']==results['duplicateAfter']==1,results)

    fixture = page.locator('#k3444-enterprise-fixture')
    first = fixture.locator('.ar-record').first
    check('responsive professional financial cards and dual badges fit viewport',
          first.evaluate(r"""(record) => {
            const targets = [record, record.querySelector('.ar-record-summary'),
              record.querySelector('.ar-k3444-finance-hero'),
              ...record.querySelectorAll('.ar-k3444-value'),
              ...record.querySelectorAll('.ar-k342-hero-tags > span')].filter(Boolean);
            return targets.every(el => {
              const r=el.getBoundingClientRect();
              return r.left>=-1 && r.right<=innerWidth + 1 &&
                el.scrollWidth<=el.clientWidth + 1;
            });
          }"""))
    first.scroll_into_view_if_needed()
    fixture.screenshot(path=output / (device + '-k3444-finance-ui.png'))
    fixture.evaluate('(node)=>node.remove()')
