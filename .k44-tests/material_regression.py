#!/usr/bin/env python3
"""Run unchanged K41 material assertions with K44's UI controller loaded.

The only UI bridge answers the newly required discard prompt at the original
explicit cancellation. All original quantity, finance, persistence, native
submit and rejection assertions stay untouched.
"""
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.material-precision-tests'))
import ui_precision as original

original.SCRIPTS = ('assets/js/form-dialog-guard-k44.js', *original.SCRIPTS)
original_cancel = original.cancel


def cancel(page, report, name, form_id):
    if form_id != 'materialMasterForm':
        return original_cancel(page, report, name, form_id)
    prompts = []
    def confirm_discard(dialog):
        prompts.append({'type': dialog.type, 'message': dialog.message})
        if dialog.type == 'confirm' and '尚未儲存' in dialog.message:
            dialog.accept()
        else:
            dialog.dismiss()
    page.on('dialog', confirm_discard)
    try:
        original_cancel(page, report, name, form_id)
        report.check(name + ': dirty cancellation requires one explicit discard confirmation',
                     len(prompts) == 1 and prompts[0]['type'] == 'confirm'
                     and '尚未儲存' in prompts[0]['message'], prompts)
    finally:
        page.remove_listener('dialog', confirm_discard)


original.cancel = cancel
if __name__ == '__main__':
    raise SystemExit(original.main())
