"""Real dashboard markup, styles and reader with a memory-only Store. No server or login."""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/tmp/k814-ui')
OUT.mkdir(exist_ok=True)
html = (ROOT / 'index.html').read_text(encoding='utf-8')
version = 'k81-4-periods-20261221-2'
for path in ['assets/js/dashboard.js', 'assets/css/dashboard-periods.css']:
    assert html.count(path + '?v=' + version) == 1
html = re.sub(r'<script\b.*?</script>', '', html, flags=re.S | re.I)
html = re.sub(r'<img\b[^>]*>', '', html, flags=re.I)


def inline_style(match):
    path = (ROOT / match[1]).resolve()
    assert path.is_relative_to(ROOT / 'assets/css')
    return '<style>' + path.read_text(encoding='utf-8') + '</style>'


html = re.sub(r'<link rel="stylesheet" href="(assets/css/[^"?]+)[^"]*">', inline_style, html)
assert '<script' not in html and '<link ' not in html
data = dict(banks=[dict(balance=2350000)], projects=[], customers=[], vendors=[], employees=[],
            payroll=[], dailyLogs=[], commissions=[], attendance=[], materialUsages=[], salaryPayments=[],
            billings=[dict(id='a', date='2026-11-07', amount=800000, invoiceStatus='no_invoice'),
                      dict(id='b', date='2026-12-07', amount=900000, tax=45000, retention=45000),
                      dict(id='c', date='2027-01-01', total=7000)],
            receivables=[dict(id='past', billingId='a', date='2026-11-07', amount=800000, received=720000),
                         dict(id='now', billingId='b', date='2026-12-07', amount=900000, received=0)],
            payables=[dict(date='2026-10-02', amount=45000, paid=10000),
                      dict(date='2026-11-05', amount=25000, paid=0)],
            receipts=[dict(id='p', receivableId='past', date='2026-12-07', amount=620000),
                      dict(id='early', receivableId='past', date='2026-11-20', amount=100000),
                      dict(id='other', receivableId='?', date='2027-01-10', amount=2300)],
            retentionReceipts=[dict(id='r', date='2026-12-10', amount=40000)],
            bankTransactions=[dict(id='b1', date='2026-12-07', receiptId='p', direction='in', amount=620000),
                              dict(id='b2', date='2026-12-10', retentionReceiptId='r', direction='in', amount=40000)])
errors, requests, checks = [], [], []


def run(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 1100}, locale='zh-TW',
                            service_workers='block', reduced_motion='reduce')
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda request: requests.append(request.url))
    page.route('**/*', lambda route: route.abort())
    page.set_content(html)
    page.evaluate("""state => {
      document.querySelector('#loginView').hidden = true;
      document.querySelector('#appShell').hidden = false;
      document.body.dataset.route = 'dashboard';
      window.KuSheERPStore = {getState: () => state};
      const month = document.querySelector('#dashboardMonth');
      for (const m of ['2026-12','2026-11','2027-01']) month.add(new Option(m,m));
      month.onchange = () => window.KusheDashboard.refresh();
    }""", data)
    for script in ['lucide.min.js', 'kpi-navigation.js', 'dashboard.js']:
        page.add_script_tag(path=str(ROOT / 'assets/js' / script))
    page.evaluate('() => window.KusheDashboard.refresh()')
    page.evaluate('() => document.fonts.ready')

    def check(name, actual, expected):
        assert actual == expected, (width, name, actual, expected)
        checks.append([width, name])

    def text(selector):
        return page.locator(selector).text_content().strip()

    def fit():
        return page.evaluate("""() => [...document.querySelectorAll(
          '#kpiGrid,.kpi-card,#principalSources,#principalSources dd,.structure-panel,.ar-scope'
        )].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width && (r.left < -1 || r.right > innerWidth+1 || el.scrollWidth > el.clientWidth+1);
        }).map(el => [el.className,el.id,el.scrollWidth,el.clientWidth])""")

    check('six routes', page.locator('#kpiGrid button').evaluate_all(
        'cards => cards.map(c => c.dataset.module)'),
        ['banks', 'billings', 'receivables', 'receivables', 'payables', 'banks'])
    check('amounts', page.locator('.kpi-card .kpi-value').all_text_contents(),
          ['$2,350,000', '$900,000', '$660,000', '$980,000', '$60,000', '$660,000'])
    check('monthly comparisons only', text('#kpiGrid').count('較上月'), 3)
    check('active count', text('#kpiGrid').count('2 筆未結清'), 2)
    check('all months', text('#kpiGrid').count('全部月份'), 2)
    check('month sources', page.locator('#principalSources dd:visible').all_text_contents(),
          ['$0', '$620,000', '$40,000'])
    check('basis', '未稅' in text('#kpiGrid') and '含適用稅額' in text('.ar-scope'), True)
    check('settled', text('#structurePaid'), '$0')
    check('unsettled', text('#structureOpen'), '$900,000')
    check('scope', text('.structure-panel h2'), '2026-12 應收單結算')
    check('width', fit(), [])
    check('short revenue label', text('#kpiGrid .tone-green .kpi-label'), '2026-12 未稅營業額')
    if width in (390, 1440):
        check('first row alignment', page.locator('#kpiGrid .kpi-value').evaluate_all(
            "nodes => Math.abs(nodes[0].getBoundingClientRect().top - nodes[1].getBoundingClientRect().top) < 1"
        ), True)
    if width in (1440, 390):
        for name, selector in [('overview', '#kpiGrid'), ('sources', '#principalSources'),
                               ('settlement', '.structure-panel')]:
            page.locator(selector).screenshot(path=OUT / f'{width}-{name}.png')
    for selected, source, paid in [('2026-11', '$100,000', '$720,000'), ('2027-01', '$0', '$0'),
                                    ('2026-12', '$0', '$0')]:
        page.locator('#dashboardMonth').evaluate(
            "(el, value) => { el.value=value; el.dispatchEvent(new Event('change')); }", selected)
        check('principal month', text('#principalHeading'), selected + ' 已收本金來源')
        check('same month', text('[data-principal=current]'), source)
        check('cumulative settlement', text('#structurePaid'), paid)
        check('all-period AR', text('#kpiGrid .tone-orange .kpi-value'), '$980,000')
        check('all-period AP', text('#kpiGrid .tone-red .kpi-value'), '$60,000')
        check('review visible', page.locator('[data-principal=review]').is_visible(), selected == '2027-01')
        check('basis guard', '稅額待核對' in text('#kpiGrid'), selected == '2027-01')
        check('month fit', fit(), [])
    check('unchanged', page.evaluate('() => window.KuSheERPStore.getState()'), data)
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    try:
        for size in [1440, 1024, 390, 320]:
            run(browser, size)
    finally:
        browser.close()
assert not errors and not requests, (errors, requests)
(OUT / 'report.json').write_text(json.dumps(dict(checks=checks, errors=errors, requests=requests)))
print('PASS', len(checks), 'dashboard checks at four widths, no external requests')
