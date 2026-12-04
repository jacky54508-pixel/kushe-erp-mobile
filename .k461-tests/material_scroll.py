"""Reach material form controls with native wheel/swipe input in a synthetic ERP."""
import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
import interface_acceptance as app
from interface_fixture import build_fixture

RECEIPT_MATERIAL = 'SYN-K35-MATERIAL-A'

def purchase_fixture(seed):
    data = build_fixture(seed)
    material = next(m for m in data['materials'] if m['id'] == RECEIPT_MATERIAL)
    material.update(inventoryInitializedAt='2026-10-01T00:00:00Z', stock=material['openingStock'])
    return data

# The second viewport represents a 1185 x 866 display area at 125% browser zoom.
PROFILES = [('desktop', 1185, 866), ('desktop-125pct', 948, 693),
            ('desktop-short', 1280, 600), ('mobile', 390, 844)]
HIT = """e => {
  const r = e.getBoundingClientRect(), x = r.x + r.width/2, y = r.y + r.height/2;
  return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight
    && [r.top+2,y,r.bottom-2].every(v => e.contains(document.elementFromPoint(x,v)))
    ? {x,y} : null;
}"""


def gesture(page, session, direction):
    # Use an unobstructed point within the visible part of the form body.
    x, top, bottom = page.locator('.materials-master-modal .erp-detail-body').evaluate("""e => {
      const r=e.getBoundingClientRect(), c=e.closest('[role=dialog]').getBoundingClientRect();
      const top=Math.max(0,r.top,c.top), bottom=Math.min(innerHeight,r.bottom,c.bottom);
      const h=bottom-top; return [r.left+r.width*0.54, top+0.24*h, top+0.70*h];
    }""")
    if not session:
        page.mouse.move(x, (top + bottom)/2)
        page.mouse.wheel(0, direction * 175)
    else:
        start, end = (bottom, top) if direction > 0 else (top, bottom)
        end = start + max(-160, min(160, end-start))
        def touch(kind, y=None):
            session.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints':
                [] if y is None else [{'x': x, 'y': y, 'id': 1}]})
        touch('touchStart', start)
        for step in range(1, 9):
            touch('touchMove', start+(end-start)*step/8)
            page.wait_for_timeout(22)
        touch('touchEnd')
    page.wait_for_timeout(90)


def reach(page, session, target):
    current = target.evaluate(HIT)
    for _ in range(12):
        if current:
            return current
        direction = target.evaluate("""e => e.getBoundingClientRect().top <
          Math.max(0, e.closest('form').getBoundingClientRect().top,
            e.closest('[role=dialog]').querySelector('header').getBoundingClientRect().bottom) ? -1 : 1""")
        before = target.bounding_box()['y']
        gesture(page, session, direction)
        current = target.evaluate(HIT)
        if not current and abs(target.bounding_box()['y'] - before) < 1:
            break
    return current


def choose(page, point, select, value):
    # Open the native dropdown at its hit-tested location. Keyboard navigation also
    # works with Chromium's native popup in a touch-emulated headless browser.
    page.mouse.click(point['x'], point['y'])
    page.keyboard.press('Home' if value == 'monthly-tax' else 'End')
    page.keyboard.press('Enter')
    return select.input_value() == value


def check_receipt(page, session, name, report):
    if name != 'mobile':
        menu = page.locator('tr:visible').filter(has_text='修補材料（合成）').locator('[data-k40-row-menu] > summary')
        menu.click()
    page.locator(f'[data-inventory-receive="{RECEIPT_MATERIAL}"]:visible').first.click()
    form = page.locator('#materialReceiptForm')
    settle = form.locator('[name=settlementMode]')
    note = form.locator('[name=note]')
    close = form.locator('footer [data-close-detail]')
    report.check(name+' receive-stock settlement and notes reachable by manual scrolling',
                 bool(reach(page,session,settle)) and bool(reach(page,session,note)))
    point = reach(page,session,close)
    report.check(name+' receive-stock footer accessible', bool(point and form.locator('[type=submit]').evaluate(HIT)))
    if point:
        page.mouse.click(point['x'],point['y'])
        form.wait_for(state='detached')


def check_profile(browser, server, assets, report, profile, baseline):
    name, width, height = profile
    mobile = name == 'mobile'
    with browser.new_context(viewport={'width': width, 'height': height}, has_touch=mobile,
                             is_mobile=mobile, service_workers='block') as ctx:
        page = app.seed_and_install(ctx, server, report, name, *assets)
        page.evaluate("()=>document.dispatchEvent(new Event('DOMContentLoaded'))")
        styles = page.evaluate("()=>Array.from(document.styleSheets,s=>s.href && new URL(s.href).pathname.slice(1)).filter(Boolean)")
        report.check(name+' loads the index styles in production order', styles == assets[0])
        report.check(name+' includes the normal form guard', 'assets/js/form-dialog-guard-k44.js' in assets[1])
        nav = 'mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop'
        app.navigate(page, nav, 'materials')
        original = app.finance.raw(page)
        page.locator('#newMaterial:visible').click()
        form = page.locator('#materialMasterForm')
        settlement = form.locator('[name=settlementMode]')
        note = form.locator('[name=note]')
        cancel = form.locator('footer [data-close-detail]')
        save = form.locator('footer [type=submit]')
        session = ctx.new_cdp_session(page) if mobile else None
        def dimensions():
            return form.evaluate("""f => {
              const card = f.closest('[role=dialog]'), body = f.querySelector('.erp-detail-body');
              const info=e=>({height:e.clientHeight,content:e.scrollHeight,scrollTop:e.scrollTop,
                top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,
                overflow:getComputedStyle(e).overflowY});
              return {card:info(card),form:info(f),body:info(body),viewport:innerHeight,
                headerY:card.querySelector('header').getBoundingClientRect().y,
                footerY:f.querySelector('footer').getBoundingClientRect().y,
                documentWidth:document.documentElement.scrollWidth,windowWidth:innerWidth,windowY:scrollY};
            }""")
        initial = dimensions()
        before = settlement.bounding_box()['y']
        point = reach(page, session, settlement)
        after = settlement.bounding_box()['y']
        # No Playwright locator click/focus/scroll/selection is used to reveal controls.
        if point and not baseline:
            report.check(name+' initially selects monthly pricing', settlement.input_value() == 'monthly-tax')
            report.check(name+' native dropdown selects individual settlement', choose(page, point, settlement, ''))
            report.check(name+' native dropdown can return to monthly', choose(page, point, settlement, 'monthly-tax'))
        note_point = reach(page, session, note)
        footer_point = reach(page, session, cancel)
        footer_ready = bool(footer_point and save.evaluate(HIT))
        record = {'name':name,'settlementReachable':bool(point),'notesReachable':bool(note_point),
                  'footerReachable':footer_ready,'settlementTopBefore':before,
                  'settlementTopAfter':after,'before':initial,'after':dimensions()}
        report.data['cases'].append(record)
        page.screenshot(path=report.qa/(name+'-material-form.png'))
        clipped = not (point and note_point and footer_ready)
        if not baseline:
            report.check(name+' can reach vendor settlement, notes and footer', not clipped, record)
            report.check(name+' form fits horizontally', record['after']['documentWidth'] <= width+1)
            report.check(name+' header and actions stay in place while fields scroll',
                         abs(initial['headerY']-record['after']['headerY']) < 1
                         and abs(initial['footerY']-record['after']['footerY']) < 1)
            if not clipped:
                mode=form.locator('[name=inventoryMode]')
                mode_point=reach(page,session,mode)
                opening=bool(mode_point and choose(page,mode_point,mode,'opening'))
                report.check(name+' switching to opening stock hides the settlement selector',
                             opening and not settlement.is_visible() and form.locator('[name=openingStock]').is_enabled())
                cancel_point=reach(page,session,cancel)
                if not cancel_point:
                    raise AssertionError(name+': opening-stock cancel action not reachable')
                page.once('dialog',lambda dialog:dialog.accept())
                page.mouse.click(cancel_point['x'],cancel_point['y'])
                form.wait_for(state='detached')
                if name in ('mobile','desktop-short'):
                    check_receipt(page,session,name,report)
        app.assert_storage(page,original,report,name+' unsigned material form')
        return clipped


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',type=Path,default=ROOT)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--browser',type=Path)
    parser.add_argument('--expect-k46-clipping',action='store_true')
    args=parser.parse_args()
    app.ROOT=args.source.resolve()
    app.build_fixture=purchase_fixture
    report=app.Report(args.output,baseline=args.expect_k46_clipping)
    report.data['schema']='k461-material-scroll-v1'
    assets=app.paths_and_dom()
    clipped=[]
    try:
        with app.make_server(*assets[:2]) as server, sync_playwright() as p:
            browser=p.chromium.launch(**({'executable_path':str(args.browser)} if args.browser else {}))
            try:
                for profile in PROFILES:
                    if check_profile(browser,server,assets,report,profile,args.expect_k46_clipping):
                        clipped.append(profile[0])
            finally:
                browser.close()
        if args.expect_k46_clipping:
            report.check('K46 reproduces shortened desktop clipping under native wheel input',
                         'desktop-125pct' in clipped or 'desktop-short' in clipped,clipped)
        report.check('all requests stay on isolated loopback',not report.data['externalRequests'])
        report.check('no browser errors',not report.data['pageErrors'],report.data['pageErrors'])
    finally:
        report.data['status']='FAIL' if sys.exc_info()[0] or report.data['failures'] else 'PASS'
        report.flush()
        print(json.dumps({key:report.data[key] for key in ('status','passCount','failCount')}))
    return int(report.data['status']!='PASS')


if __name__=='__main__':
    raise SystemExit(main())
