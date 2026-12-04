#!/usr/bin/env python3
"""K44: original forms, native keyboard/clicks and real isolated Store.

The same runner records the fixed K43 defects and verifies the candidate.
All profiles are disposable loopback contexts with the immutable K35/K30
synthetic auth/seed. No production site, real data or external request is used.
Cancel/discard cases compare every storage layer and the full public Store.
Before each measured profile, original Store writers create a two-item synthetic
batch and bill only its first item, so the specialist partial-billing editor has
an eligible source. These setup commits precede every snapshot and commit counter.
One explicit synthetic employee save verifies the original save path survives.
"""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

from playwright.sync_api import sync_playwright

sys.dont_write_bytecode = True
BASE = '22f1fce62e3169ac1e4565e0dd98d138307e5704'
VIEWPORTS = {'desktop': (1440, 1000), 'mobile': (390, 844)}
FORMS = (
    ('projects', '#newProject', '#projectMasterForm'),
    ('quotations', '#addQuotation', '#quotationForm'),
    ('payables', '#newPayable', '#newPayableForm'),
    ('materials', '#newMaterial', '#materialMasterForm'),
    ('employees', '#newEmployee', '#employeeForm'),
    ('commissions', '#addCommission', '#dailyWorkForm'),
    ('invoices', '#newInputInvoice', '#inputInvoiceForm'),
    ('receivables', None, '#receiptEditorForm'),
)
ROUTES = ('cancel', 'close', 'escape', 'backdrop')


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2,
                               allow_nan=False) + '\n', encoding='utf-8')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                    separators=(',', ':')).encode()).hexdigest()


FIELDS = r'''form=>[...form.querySelectorAll('input,select,textarea')].map(e=>({
  tag:e.tagName,id:e.id,name:e.name,type:e.type,value:e.value,
  checked:e.checked??null,disabled:e.disabled,readonly:e.readOnly??null,
  multiple:e.multiple??null,selected:e.multiple?[...e.selectedOptions].map(o=>o.value):null
}))'''
FOCUS = r'''node=>{
 const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
 const controls=[...node.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')]
  .filter(e=>!e.disabled&&e.tabIndex>=0&&visible(e)&&!e.closest('[hidden],[inert]'));
 const name=(node.getAttribute('aria-label')||'').trim()||
  (node.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ').trim();
 const b=node.getBoundingClientRect();
 return {name,role:node.getAttribute('role'),modal:node.getAttribute('aria-modal'),
  focusWithin:node.contains(document.activeElement),controls:controls.length,
  active:document.activeElement?.id||document.activeElement?.tagName,
  left:b.left,right:b.right,viewport:innerWidth,pageWidth:document.documentElement.scrollWidth};
}'''
EDGE = r'''(node,edge)=>{
 const controls=[...node.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')]
  .filter(e=>!e.disabled&&e.tabIndex>=0&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden],[inert]'));
 const e=edge==='first'?controls[0]:controls[controls.length-1];e?.focus();return !!e&&document.activeElement===e;
}'''


class DialogResponses:
    """Answer real native browser dialogs; never replace window.confirm."""
    def __init__(self, page):
        self.accept = False
        self.items = []
        page.on('dialog', self.answer)

    def answer(self, dialog):
        self.items.append({'type': dialog.type, 'message': dialog.message,
                           'accepted': self.accept})
        dialog.accept() if self.accept else dialog.dismiss()

    def reset(self, accept=False):
        self.accept = accept
        self.items = []


def settle(page, milliseconds=50):
    page.wait_for_timeout(milliseconds)
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')


def snapshot(ui, page, all_storage):
    return {'memory': ui.finance.public(page), 'primaryAndMirrors': ui.finance.raw(page),
            'allOriginStorage': page.evaluate(all_storage)}


def record_storage(ui, page, report, all_storage, before, name):
    after = snapshot(ui, page, all_storage)
    filename = name.replace(' ', '-').replace(':', '')
    dump(report.output / (filename + '-after.json'), after)
    equal = before == after
    report.data['storageEvidence'].append({'case': name, 'equal': equal,
        'beforeSha256': digest(before), 'afterSha256': digest(after),
        'afterFile': filename + '-after.json'})
    report.check(name + ' keeps complete Store and every origin storage unchanged', equal)
    report.check(name + ' has no accounting commit', page.evaluate('()=>__k44Commits') == 0)


def receipt_trigger(page):
    record = page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')
    group = page.locator('#receivablesApp .ar-k343-project-group').filter(has=record).first
    if group.count() and not group.evaluate('e=>e.open'):
        group.locator(':scope > summary').click()
    if not record.evaluate('e=>e.open'):
        record.locator(':scope > summary').click()
    return record.locator('.receivable-action-collect:visible').first


def form_nodes(page, selector):
    form = page.locator(selector)
    dialog = form.locator('xpath=ancestor-or-self::*[@role="dialog"][1]')
    return form, dialog


def opener(page, trigger):
    return page.locator(trigger + ':visible').first if trigger else receipt_trigger(page)


def open_form(page, trigger, selector):
    target = opener(page, trigger)
    target.click()
    form, dialog = form_nodes(page, selector)
    form.wait_for(state='visible')
    settle(page)
    return form, dialog


def close_control(dialog, route):
    if route == 'cancel':
        return dialog.locator('footer button[type="button"]').filter(has_text='取消').last
    return dialog.locator('header button[aria-label="關閉"],header .quotation-close,header .commission-drawer-close,header [data-close-detail],header [data-close-employee]').first


def invoke_close(page, selector, route, report, label):
    form, dialog = form_nodes(page, selector)
    if route in ('cancel', 'close'):
        close_control(dialog, route).click()
    elif route == 'escape':
        # The notes field has no popup, so Escape targets the form, not a menu.
        editable = form.locator('[name="note"]:visible,textarea:visible,input[name="name"]:visible').first
        if editable.count():
            editable.focus()
        page.keyboard.press('Escape')
    else:
        target = dialog.evaluate_handle('e=>e.closest(".erp-detail-overlay,.commission-drawer-layer")||e.parentElement')
        point = target.evaluate(r'''o=>{
          const d=o.querySelector('[role=dialog]'),b=d.getBoundingClientRect(),r=o.getBoundingClientRect();
          const candidates=[[r.left+2,r.top+2],[r.right-2,r.top+2],[r.left+2,r.bottom-2],[r.right-2,r.bottom-2],
                            [Math.max(1,b.left-3),innerHeight/2],[Math.min(innerWidth-1,b.right+3),innerHeight/2]];
          for(const [x,y] of candidates){if(x<0||y<0||x>=innerWidth||y>=innerHeight)continue;
            const hit=document.elementFromPoint(x,y);
            if(hit===o||hit?.matches('.commission-drawer-backdrop'))return {x,y,native:true};}
          return {native:false,reason:'full-width mobile dialog exposes no backdrop hit area'};
        }''')
        report.data['backdropRoutes'].append({'case': label, **point})
        if point['native']:
            page.mouse.click(point['x'], point['y'])
        else:
            # Only fallback when the existing mobile sheet covers its backdrop.
            # Dispatch its original DOM click without altering close handlers.
            target.evaluate('o=>(o.querySelector(":scope>.commission-drawer-backdrop")||o).dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true}))')
    settle(page, 240)


def force_original_close(page, selector, replies):
    if page.locator(selector).is_visible():
        replies.reset(True)
        form, dialog = form_nodes(page, selector)
        close_control(dialog, 'close').click()
        form.wait_for(state='hidden')
        settle(page)


def dirty_field(form, value):
    field = form.locator('[name="note"]:visible,textarea:visible,input[name="name"]:visible').first
    if not field.count():
        raise RuntimeError('No existing safe text field in ' + str(form))
    field.fill(value)
    return field


def check_focus(page, dialog, report, label):
    info = dialog.evaluate(FOCUS)
    report.check('U02: ' + label + ' opening places focus within the modal', info['focusWithin'], info)
    report.check('U02: ' + label + ' dialog has a readable programmatic name', bool(info['name']), info)
    report.check(label + ' dialog remains inside viewport', info['left'] >= -1 and info['right'] <= info['viewport'] + 1, info)
    for edge, key in [('first', 'Shift+Tab'), ('last', 'Tab')]:
        focused = dialog.evaluate(EDGE, edge)
        page.keyboard.press(key)
        contained = dialog.evaluate('e=>e.contains(document.activeElement)')
        report.check('U02: ' + label + ' ' + key + ' remains in modal', focused and contained)


def check_restore(page, trigger, report, label):
    target = opener(page, trigger)
    report.check('U02: ' + label + ' close restores focus to the current opener',
                 target.evaluate('e=>e===document.activeElement'))


def run_form(ui, page, report, device, module, trigger, selector, all_storage, replies):
    label = device + '-' + module
    case = {'device': device, 'module': module, 'form': selector, 'complete': False}
    report.data['cases'].append(case)
    ui.navigate(page, device, module)
    opener(page, trigger).wait_for(state='visible')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    report.data['beforeFiles'][label] = label + '-before.json'
    page.evaluate('()=>{window.__k44Commits=0}')
    for route in ROUTES:
        path = label + '-' + route
        replies.reset(False)
        form, dialog = open_form(page, trigger, selector)
        if route == 'cancel':
            check_focus(page, dialog, report, label)
            page.screenshot(path=str(report.qa / (label + '-open.png')))
        initial_fields = form.evaluate(FIELDS)
        invoke_close(page, selector, route, report, path + '-empty')
        report.check('U02: ' + path + ' unchanged form closes', not form.is_visible())
        report.check(path + ' unchanged form does not ask to discard', replies.items == [], replies.items)
        if not form.is_visible():
            check_restore(page, trigger, report, path + '-empty')
        force_original_close(page, selector, replies)
        record_storage(ui, page, report, all_storage, before, path + '-empty')

        form, dialog = open_form(page, trigger, selector)
        marker = 'SYN-K44-' + path + '-unsaved'
        dirty_field(form, marker)
        settle(page)
        changed_fields = form.evaluate(FIELDS)
        report.check(path + ' real input changes an original field', initial_fields != changed_fields)
        replies.reset(False)
        invoke_close(page, selector, route, report, path + '-reject')
        retained = form.is_visible()
        report.check('U07: ' + path + ' decline receives exactly one native confirmation',
                     len(replies.items) == 1 and replies.items[0]['type'] == 'confirm', replies.items)
        report.check('U07: ' + path + ' declining keeps original fields and dialog',
                     retained and form.evaluate(FIELDS) == changed_fields)
        report.check('U02: ' + path + ' declining keeps focus in the dialog',
                     retained and dialog.evaluate('e=>e.contains(document.activeElement)'))
        record_storage(ui, page, report, all_storage, before, path + '-decline')
        # A reproduced baseline may already have discarded the form. Reopen only
        # to exercise its independent accept path, without repairing any handler.
        if not retained:
            form, dialog = open_form(page, trigger, selector)
            dirty_field(form, marker)
            settle(page)
        replies.reset(True)
        invoke_close(page, selector, route, report, path + '-accept')
        report.check('U07: ' + path + ' discard receives exactly one native confirmation',
                     len(replies.items) == 1 and replies.items[0]['type'] == 'confirm', replies.items)
        report.check('U07: ' + path + ' accepting discard closes the form', not form.is_visible())
        force_original_close(page, selector, replies)
        record_storage(ui, page, report, all_storage, before, path + '-discard')
    case['complete'] = True
    case['storageUnchanged'] = snapshot(ui, page, all_storage) == before
    report.flush()


def daily_stale(ui, page, report, device, all_storage, replies):
    label = device + '-daily-existing-stale-review'
    ui.navigate(page, device, 'commissions')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    for route in ROUTES:
        form, dialog = open_form(page, '#addCommission', '#dailyWorkForm')
        dirty_field(form, 'SYN-K44 original stale review ' + route)
        preserved = form.evaluate(FIELDS)
        handled = form.evaluate('f=>f._dailySubmitContext.review.onError({code:"STALE_STORE_STATE",message:"SYN-K44 isolated stale response"})')
        report.check(label + ' original review accepts synthetic stale response', handled is True)
        replies.reset(False)
        invoke_close(page, '#dailyWorkForm', route, report, label + '-' + route + '-decline')
        report.check('U02: ' + label + '-' + route + ' calls existing draft warning once',
                     len(replies.items) == 1 and '匯出草稿' in replies.items[0]['message'], replies.items)
        report.check(label + '-' + route + ' original draft remains unchanged after decline',
                     form.is_visible() and form.evaluate(FIELDS) == preserved)
        replies.reset(True)
        invoke_close(page, '#dailyWorkForm', route, report, label + '-' + route + '-discard')
        report.check('U02: ' + label + '-' + route + ' accepts original warning exactly once',
                     len(replies.items) == 1 and '匯出草稿' in replies.items[0]['message'], replies.items)
        report.check('U02: ' + label + '-' + route + ' original close path completes', not form.is_visible())
        force_original_close(page, '#dailyWorkForm', replies)
        record_storage(ui, page, report, all_storage, before, label + '-' + route)


def nested_vendor(ui, page, report, device, all_storage, replies):
    label = device + '-nested-vendor'
    ui.navigate(page, device, 'materials')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    parent, parent_dialog = open_form(page, '#newMaterial', '#materialMasterForm')
    dirty_field(parent, 'SYN-K44 parent material preserved')
    original = parent.evaluate(FIELDS)
    parent.locator('#quickAddMaterialVendor').click()
    child, child_dialog = form_nodes(page, '#materialVendorForm')
    child.wait_for(state='visible')
    settle(page)
    check_focus(page, child_dialog, report, label)
    dirty_field(child, 'SYN-K44 nested vendor unsaved')
    child_original = child.evaluate(FIELDS)
    replies.reset(False)
    invoke_close(page, '#materialVendorForm', 'escape', report, label + '-decline')
    report.check('U07: ' + label + ' decline protects the child only',
                 len(replies.items) == 1 and child.is_visible() and child.evaluate(FIELDS) == child_original, replies.items)
    report.check(label + ' parent fields survive child decline', parent.is_visible() and parent.evaluate(FIELDS) == original)
    replies.reset(True)
    invoke_close(page, '#materialVendorForm', 'cancel', report, label + '-discard')
    report.check('U07: ' + label + ' only the child closes after one confirmation',
                 len(replies.items) == 1 and not child.is_visible() and parent.is_visible(), replies.items)
    report.check(label + ' child discard preserves parent fields', parent.evaluate(FIELDS) == original)
    report.check('U02: ' + label + ' child close returns to vendor opener',
                 parent.locator('#quickAddMaterialVendor').evaluate('e=>e===document.activeElement'))
    force_original_close(page, '#materialVendorForm', replies)
    replies.reset(False)
    invoke_close(page, '#materialMasterForm', 'cancel', report, label + '-parent-decline')
    report.check('U07: ' + label + ' parent remains separately protected',
                 len(replies.items) == 1 and parent.is_visible() and parent.evaluate(FIELDS) == original, replies.items)
    force_original_close(page, '#materialMasterForm', replies)
    record_storage(ui, page, report, all_storage, before, label)


def customer_return(ui, page, report, device, all_storage, replies):
    label = device + '-customer-manager-return'
    ui.navigate(page, device, 'projects')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    page.locator('#manageCustomers').click()
    page.locator('#managerNewCustomer').click()
    child, dialog = form_nodes(page, '#customerMasterForm')
    child.wait_for(state='visible')
    settle(page)
    check_focus(page, dialog, report, label)
    dirty_field(child, 'SYN-K44 customer not saved')
    fields = child.evaluate(FIELDS)
    replies.reset(False)
    invoke_close(page, '#customerMasterForm', 'cancel', report, label + '-decline')
    report.check('U07: ' + label + ' decline keeps original customer form',
                 len(replies.items) == 1 and child.is_visible() and child.evaluate(FIELDS) == fields, replies.items)
    if not child.is_visible():
        page.locator('#managerNewCustomer').click()
        child.wait_for(state='visible')
        dirty_field(child, 'SYN-K44 customer not saved')
        settle(page)
    replies.reset(True)
    invoke_close(page, '#customerMasterForm', 'cancel', report, label + '-discard')
    report.check('U07: ' + label + ' confirmed original close returns to customer manager',
                 len(replies.items) == 1 and not child.is_visible() and page.locator('#managerNewCustomer').is_visible(), replies.items)
    manager = page.locator('.customer-manager-modal')
    report.check('U02: ' + label + ' recreated manager owns keyboard focus',
                 manager.evaluate('e=>e.contains(document.activeElement)'))
    manager.locator('header [data-close-detail]').click()
    manager.wait_for(state='hidden')
    record_storage(ui, page, report, all_storage, before, label)


def quotation_popup_and_rows(ui, page, report, device, all_storage, replies):
    label = device + '-quotation-unit-and-dynamic-rows'
    ui.navigate(page, device, 'quotations')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    form, dialog = open_form(page, '#addQuotation', '#quotationForm')
    unit = form.locator('.quote-unit').first
    # Observe actual user-input event order without replacing or cancelling any
    # handler. Capture at window before the existing document/input listeners.
    page.evaluate('''()=>{
      const entries=[];
      const record=(kind,event)=>{
        const form=document.querySelector('#quotationForm'),layer=form?.closest('#quotationLayer');
        const menu=form?.querySelector('#quotationUnitMenu'),target=event?.target,active=document.activeElement;
        if(!form&&event)return;
        const box=form?.querySelector('#addQuoteLine')?.getBoundingClientRect();
        entries.push({kind,time:performance.now(),target:target?.id||target?.className||target?.nodeName||'',
          active:active?.id||active?.className||active?.nodeName||'',trusted:event?.isTrusted??null,
          menuOpen:!!menu&&!menu.hidden,layerOpen:!!layer?.classList.contains('is-open'),
          formPresent:!!form,scrollTop:target?.scrollTop??null,addLineBox:box?{left:box.left,top:box.top,width:box.width,height:box.height}:null});
      };
      const listen=e=>{if(e.type!=='keydown'||e.key==='Escape')record(e.type,e)};
      const events=['scroll','resize','keydown','click','focusin'];
      for(const type of events)window.addEventListener(type,listen,{capture:true,passive:true});
      window.__k44QuoteProbe={entries,mark:kind=>record(kind),stop:()=>{
        for(const type of events)window.removeEventListener(type,listen,true);
      }};
    }''')

    def save_trace(stage):
        entries = page.evaluate('(stage)=>{__k44QuoteProbe.mark(stage);return __k44QuoteProbe.entries}', stage)
        dump(report.output / (label + '-event-trace.json'), entries)
        return entries

    unit.click()
    page.locator('#quotationUnitMenu').wait_for(state='visible')
    fields = form.evaluate(FIELDS)
    replies.reset(False)
    unit.press('Escape')
    # closeLayer first slides away, then removes the form after 120ms. A simple
    # is_visible() during that interval can incorrectly certify a closing form.
    settle(page, 240)
    trace = save_trace('after-first-unit-escape')
    still_open = form.is_visible() and page.locator('#quotationLayer.is-open').count() == 1
    report.check(label + ' first Escape closes only the original unit popup',
                 still_open and not page.locator('#quotationUnitMenu').is_visible() and replies.items == [],
                 {'dialogs': replies.items, 'events': trace[-12:]})
    if not still_open:
        raise RuntimeError(label + ': first unit Escape closed the original parent form')
    report.check(label + ' dismissing unit choices preserves all fields', form.evaluate(FIELDS) == fields)
    # Only append a blank original row; do not blur a new unit or save a preset.
    try:
        form.locator('#addQuoteLine').click()
    finally:
        save_trace('after-real-add-line-click')
    report.check(label + ' actual original add-row handler appends a line', form.locator('.quotation-line').count() == 2)
    changed = form.evaluate(FIELDS)
    replies.reset(False)
    invoke_close(page, '#quotationForm', 'cancel', report, label + '-decline')
    report.check('U07: ' + label + ' an added blank row is protected as a changed draft',
                 len(replies.items) == 1 and form.is_visible() and form.evaluate(FIELDS) == changed, replies.items)
    force_original_close(page, '#quotationForm', replies)

    if device == 'mobile':
        # Reproduce the mobile race deterministically: a real browser wheel
        # scroll closes its original suggestions while the input retains focus.
        # The next Escape belongs to that unit interaction; only the following
        # Escape may dismiss the untouched parent drawer.
        form, dialog = open_form(page, '#addQuotation', '#quotationForm')
        unit = form.locator('.quote-unit').first
        unit.scroll_into_view_if_needed()
        settle(page, 150)
        unit.click()
        menu = page.locator('#quotationUnitMenu')
        menu.wait_for(state='visible')
        fields = form.evaluate(FIELDS)
        scroll = unit.evaluate_handle('''input=>{
          for(let node=input.parentElement;node;node=node.parentElement){
            if(/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight+3)return node;
          }
          return document.scrollingElement;
        }''')
        top = scroll.evaluate('e=>e.scrollTop')
        room = scroll.evaluate('e=>e.scrollHeight-e.clientHeight-e.scrollTop')
        center = unit.evaluate('e=>{const b=e.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}}')
        page.mouse.move(center['x'], center['y'])
        wheel_start = save_trace('before-native-wheel')
        report.check(label + ' original unit menu is open immediately before the explicit scroll',
                     wheel_start[-1]['menuOpen'] and wheel_start[-1]['layerOpen'], wheel_start[-1])
        page.mouse.wheel(0, 120 if room > 8 else -120)
        page.wait_for_function('([node,top])=>Math.abs(node.scrollTop-top)>1', arg=[scroll, top])
        menu.wait_for(state='hidden')
        settle(page, 100)
        trace = save_trace('after-native-wheel')
        report.check(label + ' actual mobile scroll dismisses suggestions while focused input stays active',
                     abs(scroll.evaluate('e=>e.scrollTop') - top) > 1 and
                     any(e['kind'] == 'scroll' and e['trusted'] for e in trace[len(wheel_start):]) and
                     unit.evaluate('e=>e===document.activeElement') and form.is_visible(), trace[-12:])
        replies.reset(False)
        page.keyboard.press('Escape')
        settle(page, 240)
        trace = save_trace('after-auto-dismiss-first-escape')
        kept = form.is_visible() and page.locator('#quotationLayer.is-open').count() == 1
        report.check(label + ' first Escape after real scroll auto-dismiss preserves the original parent',
                     kept and form.evaluate(FIELDS) == fields and not replies.items, trace[-12:])
        if not kept:
            raise RuntimeError(label + ': scroll auto-dismiss consumed the parent on the first Escape')
        page.keyboard.press('Escape')
        settle(page, 240)
        trace = save_trace('after-auto-dismiss-second-escape')
        report.check('U02: ' + label + ' second Escape closes the original pristine parent without confirmation',
                     not form.is_visible() and not replies.items, trace[-12:])
        force_original_close(page, '#quotationForm', replies)
    page.evaluate('()=>__k44QuoteProbe.stop()')
    record_storage(ui, page, report, all_storage, before, label)


def daily_quick_project(ui, page, report, device, all_storage, replies):
    label = device + '-daily-quick-project-child'
    ui.navigate(page, device, 'commissions')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    parent, parent_dialog = open_form(page, '#addCommission', '#dailyWorkForm')
    dirty_field(parent, 'SYN-K44 parent daily draft')
    parent_fields = parent.evaluate(FIELDS)
    target = parent.locator('.daily-quick-project-open').first
    target.click()
    child, dialog = form_nodes(page, '#dailyQuickProjectForm')
    child.wait_for(state='visible')
    settle(page)
    check_focus(page, dialog, report, label)
    child.locator('[name="name"]').fill('SYN-K44 child project not saved')
    fields = child.evaluate(FIELDS)
    replies.reset(False)
    invoke_close(page, '#dailyQuickProjectForm', 'escape', report, label + '-decline')
    report.check('U07: ' + label + ' native child Escape cannot discard silently',
                 len(replies.items) == 1 and child.is_visible() and child.evaluate(FIELDS) == fields, replies.items)
    report.check(label + ' parent draft survives declined child close', parent.is_visible() and parent.evaluate(FIELDS) == parent_fields)
    if not child.is_visible():
        target.click(); child.wait_for(state='visible'); settle(page)
        child.locator('[name="name"]').fill('SYN-K44 child project not saved')
    replies.reset(True)
    invoke_close(page, '#dailyQuickProjectForm', 'escape', report, label + '-discard')
    report.check('U07: ' + label + ' accepting closes only child after one warning',
                 len(replies.items) == 1 and not child.is_visible() and parent.is_visible(), replies.items)
    report.check(label + ' parent fields stay intact after child reset', parent.evaluate(FIELDS) == parent_fields)
    report.check('U02: ' + label + ' focus returns to original project opener', target.evaluate('e=>e===document.activeElement'))
    force_original_close(page, '#dailyQuickProjectForm', replies)
    force_original_close(page, '#dailyWorkForm', replies)
    record_storage(ui, page, report, all_storage, before, label)


def daily_quantity_child(ui, page, report, device, all_storage, replies):
    label = device + '-daily-original-quantity-grid'
    ui.navigate(page, device, 'commissions')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    form, dialog = open_form(page, '#addCommission', '#dailyWorkForm')
    form.locator('.daily-house-project').first.select_option('SYN-K30-PROJECT-A')
    form.locator('.daily-house-name').first.fill('SYN-K44-A1')
    row = form.locator('.daily-line').first
    row.locator('.daily-line-choice').select_option('manual')
    row.locator('.daily-line-item').fill('SYN-K44 quantity grid template')
    row.locator('.daily-line-price').fill('1000')
    trigger = form.locator('.daily-quantity-open').first
    fields = form.evaluate(FIELDS)
    replies.reset(False)
    trigger.click()
    child = page.locator('#dailyQuantityLayer')
    child.wait_for(state='visible')
    settle(page)
    card = child.locator('.daily-quantity-card')
    report.check(label + ' original quantity grid receives keyboard focus', card.evaluate('e=>e.contains(document.activeElement)'))
    report.check(label + ' original parent drawer stays inert while child is open', dialog.evaluate('e=>e.inert'))
    report.check(label + ' quantity grid is not inert', card.evaluate('e=>!e.closest("[inert]")'))
    child.locator('[data-grid-house]').first.fill('SYN-K44-B1')
    child.locator('[data-grid-qty]').first.fill('5')
    child.locator('#dailyQuantityAdd').click()
    report.check(label + ' original child input and add-house action remain usable',
                 child.locator('[data-grid-house]').count() == 5 and child.locator('[data-grid-qty]').first.input_value() == '5')
    child.locator('[data-grid-house]').first.press('Escape')
    child.wait_for(state='hidden')
    settle(page)
    report.check(label + ' original child cancellation adds no generic discard prompt', replies.items == [], replies.items)
    report.check(label + ' original child close releases parent inert and restores trigger',
                 not dialog.evaluate('e=>e.inert') and trigger.evaluate('e=>e===document.activeElement'))
    report.check(label + ' cancelled quantity draft does not alter parent fields', form.evaluate(FIELDS) == fields)
    force_original_close(page, '#dailyWorkForm', replies)
    record_storage(ui, page, report, all_storage, before, label)


def prepare_unbilled_witness(ui, page, report, device):
    """Create the real specialist editor's required state before measurement.

    The untouched K35 NEW_WORK is wholly unbilled. The production list only
    offers its specialist editor for a partially billed batch, so a separate
    synthetic batch must be prepared through the original Store transaction APIs.
    """
    label = device + '-partial-unbilled-fixture'
    owned = page.evaluate('''()=>location.hostname==='127.0.0.1' &&
        window.__k28Seeded===true && KuSheERPStore.getState().meta.k35Synthetic===true &&
        !Object.prototype.hasOwnProperty.call(window,'__k44Commits')''')
    report.check(label + ' is prepared only in the fresh synthetic profile before measurement', owned)
    if not owned:
        raise RuntimeError('Partial-billing fixture is outside the pre-measurement synthetic boundary')
    values = json.loads(json.dumps(ui.NEW_WORK))
    values['note'] = 'SYN-K44 partial-billing specialist editor witness ' + device
    template = values['lines'][0]
    values['lines'] = [dict(template, house='SYN-K44-BILLED',
                            item='SYN-K44 billed source', itemName='SYN-K44 billed source',
                            workItemId=''),
                       dict(template, house='SYN-K44-UNBILLED',
                            item='SYN-K44 unbilled source', itemName='SYN-K44 unbilled source',
                            workItemId='')]
    saved = ui.finance.call(page, 'saveDailyBatch', values)
    report.check(label + ' original Store saves the separate two-item batch', saved['ok'], saved)
    if not saved['ok']:
        raise RuntimeError('Original Store could not prepare the two-item synthetic batch')
    batch = saved['result']
    logs = [row for row in ui.finance.public(page)['dailyLogs'] if row.get('batchId') == batch]
    report.check(label + ' created exactly one employee source with two distinct work items',
                 len(logs) == 1 and len(logs[0].get('items', [])) == 2 and
                 len({row.get('workItemId') for row in logs[0]['items']}) == 2)
    if len(logs) != 1 or len(logs[0].get('items', [])) != 2:
        raise RuntimeError('Synthetic batch has unexpected source identities')
    log = logs[0]
    item = log['items'][0]
    ref = {'sourceType': 'daily-log', 'sourceGroupKey': log['groupId'],
           'workItemId': item['workItemId']}
    billed = ui.finance.call(page, 'createBilling', {
        'date': values['date'], 'project': log['project'], 'customer': log['customer'],
        'taxMode': '未稅', 'invoiceStatus': 'invoice_pending', 'retentionMode': 'none',
        'sourceItemRefs': [ref], 'sourceContractRefs': [],
        'lines': [{'house': item['house'], 'item': item['item'], 'unit': item['unit'],
                   'qty': item['qty'], 'price': item['inputPrice'], 'sourceRefs': [ref]}],
        'note': values['note']})
    report.check(label + ' original billing writer bills only the first synthetic item', billed['ok'], billed)
    if not billed['ok']:
        raise RuntimeError('Original Store could not partially bill the synthetic batch')
    answer = ui.finance.call(page, 'dailyUnbilledEditPreview', batch)
    preview = answer.get('result') or {}
    groups = preview.get('groups', [])
    eligible = (answer['ok'] and preview.get('safe') and len(groups) == 1 and groups[0]['safe']
                and sum(bool(row['editable']) for row in groups[0]['rows']) == 1
                and sum(bool(row['item'].get('billingId')) for row in groups[0]['rows']) == 1)
    report.check(label + ' real preview confirms one billed item and one editable item', eligible, answer)
    if not eligible:
        raise RuntimeError('Synthetic partial-billing source is not eligible for the original editor')
    witness = {'device': device, 'batchId': batch, 'month': values['date'][:7],
               'setupOperations': ['saveDailyBatch', 'createBilling'],
               'billedWorkItemId': item['workItemId'],
               'editableWorkItemId': next(row['workItemId'] for row in groups[0]['rows'] if row['editable']),
               'preview': preview}
    report.data['setupWitnesses'].append(witness)
    dump(report.output / (label + '.json'), witness)
    settle(page, 150)
    return witness


def existing_unbilled_editor(ui, page, report, device, all_storage, replies, witness):
    label = device + '-original-unbilled-editor-exclusion'
    ui.navigate(page, device, 'commissions')
    page.locator('#commissionMonthFilter').fill(witness['month'])
    page.locator('#commissionMonthFilter').dispatch_event('change')
    page.locator('[data-workforce-tab="daily"]').click()
    settle(page, 150)
    batch = witness['batchId']
    row_selector = '.daily-desktop-table [data-daily-batch]' if device == 'desktop' else '.daily-mobile-list [data-daily-card]'
    row = page.locator(row_selector).filter(has=page.locator('[data-daily-unbilled="' + batch + '"]'))
    row.wait_for(state='visible')
    trigger = row.locator('[data-daily-unbilled="' + batch + '"]')
    menu = trigger.locator('xpath=ancestor::details[1]')
    if menu.count() and not menu.evaluate('e=>e.open'):
        menu.locator(':scope > summary').click()
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    trigger.click()
    form = page.locator('#dailyWorkForm')
    form.wait_for(state='visible')
    settle(page)
    report.check(label + ' actual specialist form retains its original identity',
                 form.locator('[data-unbilled-qty]').count() > 0 and page.locator('.unbilled-drawer').is_visible())
    field = form.locator('[data-unbilled-qty]').first
    field.fill(str(float(field.input_value()) + 1))
    replies.reset(False)
    form.locator('footer [data-unbilled-close]').click()
    form.wait_for(state='hidden')
    report.check(label + ' original dirty cancel remains outside the new guard', replies.items == [], replies.items)
    record_storage(ui, page, report, all_storage, before, label)


def successful_save(ui, page, report, device, all_storage, replies):
    label = device + '-original-employee-save'
    ui.navigate(page, device, 'employees')
    settle(page, 150)
    before = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-before.json'), before)
    form, dialog = open_form(page, '#newEmployee', '#employeeForm')
    name = 'SYN-K44 synthetic save ' + device
    form.locator('[name="name"]').fill(name)
    form.locator('[name="note"]').fill('SYN-K44 original native form + real Store in disposable profile')
    replies.reset(False)
    form.locator('button[type="submit"]').click()
    form.wait_for(state='hidden')
    settle(page, 150)
    after = snapshot(ui, page, all_storage)
    dump(report.output / (label + '-after.json'), after)
    previous = before['memory']; current = after['memory']
    added = [row for row in current['employees'] if row.get('name') == name]
    report.check(label + ' successful save is never mistaken for discard', replies.items == [], replies.items)
    report.check(label + ' original handler saves exactly one synthetic employee',
                 len(added) == 1 and len(current['employees']) == len(previous['employees']) + 1)
    report.check(label + ' all existing employee records remain byte-for-byte equal',
                 all(next((r for r in current['employees'] if r['id'] == old['id']), None) == old
                     for old in previous['employees']))
    changes = [key for key in previous if previous[key] != current.get(key)]
    report.check(label + ' only employee collection and original audit metadata change',
                 set(changes) <= {'employees', 'meta', 'audit'}, changes)
    report.check(label + ' original audit appends exactly the expected employee action',
                 len(current['audit']) == len(previous['audit']) + 1 and
                 current['audit'][1:] == previous['audit'] and
                 current['audit'][0].get('action') == '新增員工 ' + name)
    report.check(label + ' original durable main matches public Store',
                 current == after['primaryAndMirrors']['idb']['main'])
    report.check(label + ' real Store emits exactly one normal commit', page.evaluate('()=>__k44Commits') == 1)
    report.data['saveEvidence'].append({'device': device, 'label': label,
        'beforeFile': label + '-before.json', 'afterFile': label + '-after.json',
        'addedIds': [r['id'] for r in added], 'changedTopLevelKeys': changes})


def run_device(ui, browser, server, report, device, assets, all_storage):
    width, height = VIEWPORTS[device]
    with browser.new_context(viewport={'width': width, 'height': height},
                             is_mobile=device == 'mobile', has_touch=device == 'mobile',
                             service_workers='block', timezone_id='Asia/Taipei', locale='zh-TW') as context:
        page = ui.seed_and_install(context, server, report, device, *assets)
        # The immutable fixture dynamically adds scripts after DOM ready; deliver
        # its genuine late readiness event before any snapshot or form action.
        page.evaluate('()=>document.dispatchEvent(new Event("DOMContentLoaded"))')
        settle(page, 150)
        # Setup writers finish before any measured snapshot or commit listener.
        # Never clear an existing counter to conceal a commit from a UI scenario.
        unbilled_witness = prepare_unbilled_witness(ui, page, report, device)
        page.evaluate('''()=>{
          window.__k44Commits=0;window.addEventListener('kushe:data-updated',()=>__k44Commits++);
          window.__k44ShellInertChanges=[];
          const shell=document.getElementById('appShell');
          new MutationObserver(records=>records.forEach(r=>__k44ShellInertChanges.push({old:r.oldValue,current:shell.inert})))
            .observe(shell,{attributes:true,attributeFilter:['inert'],attributeOldValue:true});
        }''')
        replies = DialogResponses(page)
        for module, trigger, selector in FORMS:
            print('FORM', device, module, flush=True)
            run_form(ui, page, report, device, module, trigger, selector, all_storage, replies)
        daily_stale(ui, page, report, device, all_storage, replies)
        nested_vendor(ui, page, report, device, all_storage, replies)
        customer_return(ui, page, report, device, all_storage, replies)
        quotation_popup_and_rows(ui, page, report, device, all_storage, replies)
        daily_quick_project(ui, page, report, device, all_storage, replies)
        daily_quantity_child(ui, page, report, device, all_storage, replies)
        existing_unbilled_editor(ui, page, report, device, all_storage, replies, unbilled_witness)
        successful_save(ui, page, report, device, all_storage, replies)
        shell_changes = page.evaluate('()=>__k44ShellInertChanges')
        report.check(device + ' original appShell security lock is never rewritten by form UI',
                     shell_changes == [], shell_changes)
        report.data['completedDevices'].append(device)
        report.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--mode', choices=['baseline', 'candidate'], required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--baseline-result', type=Path)
    parser.add_argument('--browser')
    parser.add_argument('--devices', default='desktop,mobile')
    args = parser.parse_args()
    args.source = args.source.resolve()
    sys.path.insert(0, str(args.source / '.p41-k35-tests'))
    sys.path.insert(0, str(args.source / '.material-precision-tests'))
    ui = importlib.import_module('interface_acceptance')
    all_storage = importlib.import_module('ui_precision').ALL_STORAGE
    if ui.ROOT.resolve() != args.source:
        raise RuntimeError('Wrong source tree used by immutable fixture')
    report = ui.Report(args.output.resolve(), baseline=args.mode == 'baseline')
    report.data.update(schema='k44-original-form-guard-ui-v1', acceptedBase=BASE,
        beforeFiles={}, storageEvidence=[], saveEvidence=[], backdropRoutes=[], setupWitnesses=[],
        source=str(args.source), syntheticOnly=True, completedDevices=[],
        originalBusinessHandlersReplaced=False, originalTestsModified=False,
        testSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        limitations=['Synthetic owner/auth contract; no real login or cloud sync.',
                     'Mobile is a 390px viewport, not a physical device.',
                     'Existing stale-review API receives one explicit synthetic error.',
                     'One real synthetic employee save per disposable device profile.'])
    try:
        baseline = json.loads(args.baseline_result.read_text()) if args.baseline_result else None
        if args.mode == 'candidate':
            if not baseline or baseline.get('status') != 'BASELINE_REPRODUCED':
                raise RuntimeError('Candidate requires complete fixed K43 baseline reproduction')
            if baseline['externalRequests'] or baseline['pageErrors']:
                raise RuntimeError('Baseline has isolation or browser errors')
            report.data['baselineResultSha256'] = hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
        assets = ui.paths_and_dom()
        report.data['sourceSha256'] = {path: hashlib.sha256((args.source / path).read_bytes()).hexdigest()
                                      for path in ['index.html'] + assets[0] + assets[1]}
        report.data['harnessSha256'] = {path: hashlib.sha256((args.source / path).read_bytes()).hexdigest()
            for path in ['.p41-k35-tests/interface_acceptance.py', '.p41-k35-tests/interface_fixture.py',
                         '.p41-k30-tests/k30_browser_store.py', '.material-precision-tests/ui_precision.py']}
        report.data['head'] = (subprocess.check_output(['git', '-C', str(args.source), 'rev-parse', 'HEAD'], text=True).strip()
                               if (args.source / '.git').exists() else BASE)
        devices = args.devices.split(',')
        with ui.make_server(assets[0], assets[1]) as server, sync_playwright() as p:
            launch = {'headless': True}
            if args.browser:
                launch['executable_path'] = args.browser
            browser = p.chromium.launch(**launch)
            try:
                report.data['browserVersion'] = browser.version
                for device in devices:
                    run_device(ui, browser, server, report, device, assets, all_storage)
            finally:
                browser.close()
        report.check('all requested device flows complete', report.data['completedDevices'] == devices)
        report.check('all eight original form cases per device complete',
                     len(report.data['cases']) == len(devices) * 8 and all(c['complete'] for c in report.data['cases']))
        report.check('no external requests', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no browser page errors', not report.data['pageErrors'], report.data['pageErrors'])
        if args.mode == 'candidate':
            report.check('same untouched original fixtures as K43 baseline',
                         report.data['harnessSha256'] == baseline['harnessSha256'])
            report.check('same test runner as recorded K43 baseline',
                         report.data['testSha256'] == baseline['testSha256'])
            report.data['status'] = 'PASS' if not report.data['failures'] else 'FAIL'
        else:
            defects = [c for c in report.data['failures'] if c['name'].startswith(('U02: ', 'U07: '))]
            unexpected = [c for c in report.data['failures'] if c not in defects]
            report.data['expectedDefectAssertions'] = len(defects)
            report.data['unexpectedFailures'] = unexpected
            report.data['status'] = 'BASELINE_REPRODUCED' if defects and not unexpected else 'FAIL'
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['exception'] = str(error)
        report.data['traceback'] = traceback.format_exc()
    report.flush()
    print(json.dumps({key: report.data.get(key) for key in
        ['status', 'passCount', 'failCount', 'expectedDefectAssertions', 'exception']}, ensure_ascii=False), flush=True)
    return 0 if report.data['status'] in ('PASS', 'BASELINE_REPRODUCED') else 1


if __name__ == '__main__':
    raise SystemExit(main())
