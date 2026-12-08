#!/usr/bin/env python3
"""K60: synthetic, browser-native layout proof; no ERP Store or real business data."""
from pathlib import Path
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
html = (ROOT / 'index.html').read_text(encoding='utf-8')
style_match = re.search(r'<style id="k60-payment-layout-fallback">([\s\S]*?)</style>', html)
assert style_match, 'Scoped K60 fallback CSS must be in the actual main HTML.'
style = style_match.group(1)
assert 'body .erp-detail-' not in style and '#dashboard' in style
assert 'payment-compact-k592.css?v=k60-dashboard-layout-safety-1' in html
assert 'payment-sections-k593.css?v=k60-dashboard-layout-safety-1' in html

summary = {
 'month': 0, 'soon': 0, 'overdue': 23310000, 'missing': 15, 'review': 4,
 'monthGroups': [], 'soonGroups': [], 'overdueGroups': [], 'missingGroups': []
}
screens = [(1440, 900, 4, 3), (900, 850, 2, 3), (390, 844, 2, 1), (320, 720, 2, 1)]
passed = 0
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    for width, height, card_cols, tool_cols in screens:
        page = browser.new_page(viewport={'width': width, 'height': height}, device_scale_factor=1)
        page.set_content('<!doctype html><html lang="zh-Hant"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
            '*,*::before,*::after{box-sizing:border-box}body{margin:0;font-family:sans-serif}#dashboard{padding:12px;max-width:100%}'
            + style + '</style></head><body><main id="dashboard"></main></body></html>')
        page.add_script_tag(path=str(ROOT / 'assets/js/payment-compact-k592.js'))
        page.add_script_tag(path=str(ROOT / 'assets/js/payment-sections-k593.js'))
        page.evaluate("""s => {
            const host = document.getElementById('dashboard');
            host.innerHTML = window.KushePaymentCompactK592.markup(s)
                + window.KushePaymentSectionsK593.markup();
        }""", summary)
        result = page.evaluate("""() => {
            const tiles = [...document.querySelectorAll('.k592-card')];
            const tools = [...document.querySelectorAll('.k593-button')];
            const tileRects = tiles.map(x=>x.getBoundingClientRect());
            const toolRects = tools.map(x=>x.getBoundingClientRect());
            return {
                count: tiles.length, toolCount: tools.length,
                grid: getComputedStyle(document.querySelector('.k592-tiles')).display,
                toolGrid: getComputedStyle(document.querySelector('.k593-buttons')).display,
                sameRow: tileRects.filter(r=>Math.abs(r.y-tileRects[0].y)<2).length,
                toolsSameRow: toolRects.filter(r=>Math.abs(r.y-toolRects[0].y)<2).length,
                cardRadius: getComputedStyle(tiles[0]).borderRadius,
                cardDirection: getComputedStyle(tiles[0]).flexDirection,
                text: tiles.map(x=>x.textContent.trim()),
                overflow: document.documentElement.scrollWidth > window.innerWidth+1,
                header: Number.parseFloat(getComputedStyle(document.querySelector('.k592-panel h2')).fontSize)
            };
        }""")
        assert result['count']==4 and result['toolCount']==3, (width,result)
        assert result['grid']=='grid' and result['toolGrid']=='grid', (width,result)
        assert result['sameRow']==card_cols, (width,result)
        assert result['toolsSameRow']==tool_cols, (width,result)
        assert result['cardDirection']=='column' and result['cardRadius'] not in ('0px', '0'), (width,result)
        assert result['header']<=20 and not result['overflow'], (width,result)
        assert any('NT$233,100' in t for t in result['text']), (width,result)
        print(f'PASS K60 {width}x{height}: {card_cols} payment tiles / {tool_cols} tools per row, no overflow')
        passed += 1
        page.close()
    browser.close()
assert passed == len(screens)
print('K60 synthetic layout browser: 4/4 PASS; no real ERP or Supabase access')
