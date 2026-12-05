"""Exercise the K47 forms through a full K46.1-style app on an isolated loopback origin."""
import argparse
from copy import deepcopy
from pathlib import Path
import re
import sys
from unittest.mock import patch

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".p41-k35-tests"))
import interface_acceptance as app

BASE_FIXTURE = app.build_fixture
PAYABLE_A = "SYN-K35-PAYABLE"
PAYABLE_B = "SYN-K47-PAYABLE"
PAYABLE_C = "SYN-K47-CONCURRENT"
VENDOR = "SYN-K35-VENDOR"
PROJECT = "SYN-K30-PROJECT-A"
MATERIAL = "K47 材料金額驗收（合成）"


def fixture(base):
    state = BASE_FIXTURE(base)
    first = next(row for row in state["payables"] if row["id"] == PAYABLE_A)
    first.update(amount=1000, payableNo="AP-K47-1000")
    for payable_id, amount in ((PAYABLE_B, 3000), (PAYABLE_C, 500)):
        extra = deepcopy(first)
        extra.update(id=payable_id, amount=amount, payableNo=f"AP-K47-{amount}")
        state["payables"].append(extra)
    return state


def submit(form):
    form.locator('[type="submit"]:visible').click()
    form.wait_for(state="detached")


def display_amount(locator):
    text = locator.input_value() if locator.evaluate("e=>e.tagName==='INPUT'") else locator.inner_text()
    return int(re.sub(r"[^0-9-]", "", text))


def sources(form):
    return form.locator('[name="sourceId"] option').evaluate_all("opts=>opts.map(o=>o.value).filter(Boolean)")


def invoice_checks(page, report, device):
    app.navigate(page, device, "invoices")
    create = page.locator("#newInputInvoice")
    form = page.locator("#inputInvoiceForm")
    source = form.locator('[name="sourceId"]')
    amount = form.locator('[name="amount"]')
    mode = form.locator('[name="taxMode"]')
    check = lambda title, result: report.check(device + " invoice " + title, result)
    original = app.finance.public(page)
    create.click()
    source.select_option(PAYABLE_A)
    mode.select_option("含稅")
    amount.fill("1057")
    source.select_option(PAYABLE_B)
    check("new source refreshes edited amount and basis",
          amount.input_value() == "3000" and mode.input_value() == "未稅")
    check("new source preview uses selected payable", display_amount(form.locator("#invoiceGross")) == 3150)
    form.locator('[name="status"]').select_option("issued")
    form.locator('[name="invoiceNumber"]').fill("AB47000001")
    submit(form)
    issued = next(row for row in app.finance.public(page)["invoices"] if row.get("payableId") == PAYABLE_B)
    check("issued net, tax, gross, status and number are correct",
          [issued[key] for key in ("netAmount","taxAmount","grossAmount","status","invoiceNumber")]
          == [3000, 150, 3150, "issued", "AB47000001"])
    create.click()
    check("already issued payable is not offered", PAYABLE_B not in sources(form) and PAYABLE_A in sources(form))
    form.locator('[data-close-detail]').last.click()

    page.locator("#invoiceMonth").fill("")
    page.locator("#invoiceMonth").dispatch_event("change")
    page.locator(f'[data-edit-invoice][data-source="{PAYABLE_B}"]:visible').first.click()
    check("edit opens original number and binds its source", source.input_value() == PAYABLE_B
          and source.is_disabled() and form.locator('[name="invoiceNumber"]').input_value() == "AB47000001")
    form.locator('[name="note"]').fill("K47 測試更新備註")
    submit(form)
    after = app.finance.public(page)
    updated = next(row for row in after["invoices"] if row.get("payableId") == PAYABLE_B)
    check("editing retains original invoice identity, number and amount",
          [updated[key] for key in ("id","invoiceNumber","grossAmount","note")]
          == [issued["id"], "AB47000001", 3150, "K47 測試更新備註"])
    page.locator(f'[data-edit-invoice][data-source="{PAYABLE_A}"]:visible').first.click()
    check("pending list entry opens only its own payable",
          source.input_value() == PAYABLE_A and source.is_disabled() and amount.input_value() == "1000")
    submit(form)

    create.click()
    source.select_option(PAYABLE_C)
    competing = app.finance.call(page, "saveInvoice", {
        "invoiceType": "input", "sourceId": PAYABLE_C, "taxMode": "未稅", "amount": 500,
        "invoiceNumber": "AB47000002", "invoiceDate": "2026-10-20", "status": "issued",
    })
    check("second writer can take the source while Add is open", competing["ok"])
    before_retry = app.finance.public(page)
    form.locator('[type="submit"]').click()
    page.locator("#toastHost .toast").filter(has_text="此應付無法新增進項發票").wait_for()
    check("stale Add stays open and cannot change the saved invoice",
          form.is_visible() and app.finance.public(page) == before_retry)
    form.locator('[data-close-detail]').last.click()

    snapshot = app.finance.public(page)
    create.click()
    check("all sources already invoiced prevents another save",
          not sources(form) and form.locator('[type="submit"]').is_disabled()
          and "已登錄的發票請從原列按「編輯」" in form.locator('[data-monthly-invoice-note]').inner_text())
    form.locator('[data-close-detail]').last.click()
    check("opening and cancelling did not modify invoices", app.finance.public(page) == snapshot)
    check("unrelated invoices, payables and bank entries unchanged",
          original["payables"] == snapshot["payables"] and original["bankTransactions"] == snapshot["bankTransactions"]
          and original["invoices"] == [row for row in snapshot["invoices"]
                                        if row.get("payableId") not in (PAYABLE_A, PAYABLE_B, PAYABLE_C)])


def material_checks(page, report, device):
    check = lambda title, result: report.check(device + " material " + title, result)
    app.navigate(page, device, "materials")
    page.locator("#newMaterial:visible").click()
    form = page.locator("#materialMasterForm")
    form.locator('[name="materialName"]').fill(MATERIAL)
    form.locator('[name="vendor"]').select_option(VENDOR)
    form.locator('[name="unit"]').fill("包")
    form.locator('[name="unitPrice"]').fill("50")
    form.locator('[name="purchaseQuantity"]').fill("2.01")
    check("new material correctly previews the half-yuan case", display_amount(form.locator("#newMaterialPurchaseTotal")) == 101)
    submit(form)
    state = app.finance.public(page)
    mid = next(row["id"] for row in state["materials"] if row.get("name") == MATERIAL)
    receipts = [row for row in state["inventoryReceipts"] if row.get("material") == mid]
    check("new material creates the same receipt subtotal", len(receipts) == 1 and receipts[0]["amount"] == 101)
    if device == "desktop":
        page.locator("tr:visible").filter(has_text=MATERIAL).locator("[data-k40-row-menu] > summary").click()
    page.locator(f'[data-inventory-receive="{mid}"]:visible').first.click()
    form = page.locator("#materialReceiptForm")
    form.locator('[name="quantity"]').fill("2.01")
    form.locator('[name="unitPrice"]').fill("50")
    check("receipt preview uses the rounded accounting amount", display_amount(form.locator("#materialReceiptTotal")) == 101)
    submit(form)
    state = app.finance.public(page)
    receipts = [row for row in state["inventoryReceipts"] if row.get("material") == mid]
    check("both saved receipt subtotals are exact", [row["amount"] for row in receipts] == [101,101])
    app.navigate(page, device, "projects")
    page.locator(f'[data-project-detail="{PROJECT}"]:visible').first.click()
    page.locator('[data-project-tab="costs"]:visible').click()
    page.locator("#addProjectMaterial:visible").click()
    form = page.locator("#materialUsageForm")
    employee = next(row["id"] for row in state["employees"] if row.get("status") != "停用")
    form.locator('[name="employee"]').select_option(employee)
    form.locator('[name="material"]').select_option(mid)
    form.locator('[name="quantity"]').fill("2.01")
    form.locator('[name="unitPrice"]').fill("50")
    check("project usage cost preview shares the same rounding", display_amount(form.locator("#materialSubtotal")) == 101)
    submit(form)
    state = app.finance.public(page)
    used = [row for row in state["materialUsages"] if row.get("material") == mid]
    check("project usage stores correct cost and stock", len(used) == 1 and used[0]["amount"] == 101
          and next(row["stock"] for row in state["materials"] if row["id"] == mid) == 2.01)
    check("persisted snapshot contains final state", app.finance.raw(page)["idb"]["main"] == state)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--browser", type=Path)
    args = parser.parse_args()
    report = app.Report(args.output)
    report.data["schema"] = "k47-invoice-material-ui-v1"
    assets = app.paths_and_dom()
    try:
        with patch.object(app, "build_fixture", fixture), app.make_server(*assets[:2]) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(**({"executable_path":str(args.browser)} if args.browser else {}))
            try:
                for device, (width, height) in app.VIEWPORTS.items():
                    with browser.new_context(viewport={"width":width, "height":height}, has_touch=device == "mobile",
                                             is_mobile=device == "mobile", locale="zh-TW", timezone_id="Asia/Taipei",
                                             service_workers="block") as context:
                        page = app.seed_and_install(context, server, report, device, *assets)
                        page.evaluate("()=>document.dispatchEvent(new Event('DOMContentLoaded'))")
                        invoice_checks(page, report, device)
                        material_checks(page, report, device)
            finally:
                browser.close()
        report.check("Only fixture loopback requests were used", not report.data["externalRequests"])
        report.check("No browser errors", not report.data["pageErrors"], report.data["pageErrors"])
    finally:
        report.data["status"] = "FAIL" if sys.exc_info()[0] or report.data["failures"] else "PASS"
        report.flush()
    print(report.data["status"], report.data["passCount"], "checks passed")
    return int(report.data["status"] != "PASS")


if __name__ == "__main__":
    raise SystemExit(main())
