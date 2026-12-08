#!/usr/bin/env python3
"""K60.1: reproduce ACTUAL projectsApp mount and styling in a sandbox browser.

Synthetic data only. Does not load ERP application, Supabase, production URLs,
persistent storage, bank transactions, or financial writers.
"""
from pathlib import Path
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / 'index.html').read_text(encoding='utf-8')
projects_js = (ROOT / 'assets/js/projects.js').read_text(encoding='utf-8')
calendar_js = (ROOT / 'assets/js/payment-calendar-k50.js').read_text(encoding='utf-8')
compact_js = ROOT / 'assets/js/payment-compact-k592.js'
sections_js = ROOT / 'assets/js/payment-sections-k593.js'
compact_css = (ROOT / 'assets/css/payment-compact-k592.css').read_text(encoding='utf-8')
sections_css = (ROOT / 'assets/css/payment-sections-k593.css').read_text(encoding='utf-8')

# Real ERP location is the PROJECTS page, not the separate dashboard page.
assert re.search(r'<main\b[^>]*\bid="projectsView"[\s\S]*?<div\s+id="projectsApp"', html)
assert "KushePaymentCalendar.mount('#projectsApp',data)" in projects_js
assert 'KushePaymentCompactK592.mount(host,data' in calendar_js
assert 'KushePaymentSectionsK593.mount(host)' in calendar_js

fallback = re.search(r'<style id="k60-payment-layout-fallback">([\s\S]*?)</style>', html)
assert fallback, "Fallback missing from shipped index"
fallback_css = fallback.group(1)
for name, css in [('fallback', fallback_css), ('compact', compact_css), ('sections', sections_css)]:
    assert '#projectsApp' in css, (name, 'wrong host')
    assert '#dashboard' not in css, (name, 'still targeting unrelated dashboard')
for asset in ('payment-compact-k592.css', 'payment-sections-k593.css'):
    assert asset + '?v=k601-projectsapp-scoping-1' in html, asset
assert 'payment-compact-k592.js?v=k59-4-reclick-candidate-1' in html
assert 'payment-sections-k593.js?v=k59-3-candidate-1' in html

# Keep source CSS order: critical fallback precedes the two original component CSS files.
def escape_style(s):
    return s.replace('</style', '<\\/style')

css = '\n'.join([fallback_css, compact_css, sections_css])
screens = [(1440, 900, 4, 3), (900, 850, 2, 3),
           (390, 844, 2, 1), (320, 720, 2, 1)]
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    for width, height, card_columns, tool_columns in screens:
        page = browser.new_page(viewport={'width': width, 'height': height},
                                device_scale_factor=1)
        page.set_content(
            '<!doctype html><html lang="zh-Hant"><head>'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<style>*,*::before,*::after{box-sizing:border-box}'
            'html,body{margin:0;width:100%;font-family:sans-serif}'
            '#projectsView,#projectsApp{width:100%;min-width:0}'
            '#projectsApp{padding:12px}.commission-panel{border:1px solid #dae5ec;border-radius:12px}'
            '</style><style>' + escape_style(css) + '</style></head><body>'
            '<main class="dashboard" id="dashboard" hidden></main>'
            '<main class="commissions-view app-view" id="projectsView">'
            '<div id="projectsApp">'
            '<section class="k59-coverage-panel" hidden>原始日期覆蓋率</section>'
            '<section class="k58-panel">K58 來源</section>'
            '<section class="k50-calendar-panel">K50 行事曆</section>'
            '<section class="k57-panel">K57 收款</section>'
            '<section class="commission-filters">客戶／案場／工程狀態／年份</section>'
            '</div></main></body></html>'
        )
        page.add_script_tag(path=str(compact_js))
        page.add_script_tag(path=str(sections_js))
        page.evaluate("""() => {
            window.KushePaymentReality = {project: () => []};
            window.KushePaymentDayK58 = {summarize: () => ({groups:[]})};
            window.KushePaymentDateCoverageK59 = {
                summarize: () => ({groups:[], missing:16, review:4})
            };
            window.KushePaymentCalendar = {};
            const host = document.querySelector('#projectsApp');
            window.KushePaymentCompactK592.mount(host, {}, {today:'2026-12-08'});
            window.KushePaymentSectionsK593.mount(host);
        }""")
        result = page.evaluate("""() => {
            const cards = [...document.querySelectorAll('#projectsApp .k592-card')];
            const buttons = [...document.querySelectorAll('#projectsApp .k593-button')];
            const tile = document.querySelector('#projectsApp .k592-tiles');
            const tools = document.querySelector('#projectsApp .k593-buttons');
            const rowCount = arr => {
                const start = arr[0].getBoundingClientRect().top;
                return arr.filter(el => Math.abs(el.getBoundingClientRect().top-start)<2).length;
            };
            return {
                host: document.querySelector('#projectsApp .k592-panel')?.parentElement.id,
                secondHost: document.querySelector('#projectsApp .k593-panel')?.parentElement.id,
                cardCount:cards.length, buttonCount:buttons.length,
                cardCols:rowCount(cards), toolCols:rowCount(buttons),
                cardsDisplay:getComputedStyle(tile).display,
                toolsDisplay:getComputedStyle(tools).display,
                cardLayout:getComputedStyle(cards[0]).flexDirection,
                toolLayout:getComputedStyle(buttons[0]).flexDirection,
                cardRadius:getComputedStyle(cards[0]).borderRadius,
                buttonRadius:getComputedStyle(buttons[0]).borderRadius,
                overdueText: cards.map(x=>x.textContent).join('|'),
                scrollOverflow:document.documentElement.scrollWidth>innerWidth+1,
                wrongPageWidgets:document.querySelectorAll('#dashboard .k592-panel,#dashboard .k593-panel').length
            };
        }""")
        assert result['host'] == 'projectsApp', (width, result)
        assert result['secondHost'] == 'projectsApp', (width, result)
        assert result['wrongPageWidgets'] == 0, (width, result)
        assert result['cardCount'] == 4 and result['buttonCount'] == 3, (width, result)
        assert result['cardCols'] == card_columns and result['toolCols'] == tool_columns, (width, result)
        assert result['cardsDisplay'] == result['toolsDisplay'] == 'grid', (width, result)
        assert result['cardLayout'] == result['toolLayout'] == 'column', (width, result)
        assert result['cardRadius'] not in ('0', '0px'), (width, result)
        assert result['buttonRadius'] not in ('0', '0px'), (width, result)
        assert not result['scrollOverflow'], (width, result)
        assert '16 張' in result['overdueText'] and '待設定放款日' in result['overdueText'], (width, result)
        # Verify existing K59.4 re-click-to-close and K59.3 tool toggle remain functional.
        card = page.locator('#projectsApp [data-k592-select="missing"]')
        details = page.locator('#projectsApp [data-k592-details]')
        assert details.is_hidden(), (width, 'initial card selection must be closed')
        card.click()
        assert details.is_visible() and card.get_attribute('aria-pressed') == 'true'
        card.click()
        assert details.is_hidden() and card.get_attribute('aria-pressed') == 'false'
        tool = page.locator('#projectsApp [data-k593-target="k58"]')
        source = page.locator('#projectsApp #k593-k58-source')
        assert source.is_hidden() and tool.get_attribute('aria-expanded') == 'false'
        tool.click()
        assert source.is_visible() and tool.get_attribute('aria-expanded') == 'true'
        tool.click()
        assert source.is_hidden() and tool.get_attribute('aria-expanded') == 'false'
        print(f'PASS K60.1 {width}x{height}: real projectsApp DOM, {card_columns} card / {tool_columns} tool columns, toggles, no overflow')
        page.close()
    browser.close()
print('K60.1 ACTUAL projectsApp host browser regression: 4/4 PASS, synthetic data only')
