#!/usr/bin/env python3
"""K37 ordinary daily percentages, through the actual Store on owned loopback.

All records are synthetic. Existing K28/P34/P35/K30 test files are imported or
run unchanged; no production origin, credentials, database or cloud is used.
"""
import argparse
from copy import deepcopy
from decimal import Decimal
import json
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k28-tests'))
from playwright.sync_api import sync_playwright
import k28_browser_store as base
from k28_fixture import (draft, EMPLOYEE, OTHER_EMPLOYEE, NEW_PROJECT, PAYROLL,
                         OLD_BATCH, OLD_COMMISSION, NEW_DATE, MONTH)

RULE = 'agreed-percent-v1'
DATE = '2026-05-19'
AMOUNT = 11000
AUDIT = 'assets/js/commission-history-audit.js'
FINANCIAL = ('billings', 'receivables', 'invoices', 'receipts',
             'retentionReceipts', 'payments', 'salaryPayments',
             'commissionSettlements', 'banks', 'bankTransactions')


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='k37-ordinary-daily-rate-browser-v1',
                         baseCommit='6f779f6', rule=RULE,
                         productionDataTouched=False, remoteAuthenticationTested=False,
                         remoteSyncTested=False)


def values(rates=('60',), date=DATE, marker=RULE):
    result = draft()
    employees = [EMPLOYEE, OTHER_EMPLOYEE][:len(rates)]
    result.update(date=date, employeeIds=employees,
                  commissionRates=dict(zip(employees, rates)),
                  commissionBases={employee: 'preTax' for employee in employees},
                  workRates={employee: 1000 for employee in employees},
                  note='SYN-K37 ordinary agreed percentages')
    result['lines'][0].update(qty='22', inputPrice=500, unitPrice=500,
                              house='SYN-K37-HOUSE', item='SYN-K37-WORK',
                              itemName='SYN-K37-WORK')
    if marker is not None:
        result['commissionRateRule'] = marker
    return result


def invoke(page, report, name, method, *args):
    answer = base.call(page, method, *args)
    report.check(name + ': ' + method + ' succeeds', answer['ok'],
                 answer if not answer['ok'] else None)
    return answer.get('result')


def rejected(page, report, name, method, *args, code=None):
    before = base.raw(page)
    answer = base.call(page, method, *args)
    report.check(name + ': actual writer refuses the request',
                 not answer['ok'] and answer['error']['name'] != 'TypeError', answer)
    if code:
        report.check(name + ': refusal identifies the intended guard',
                     answer['error']['code'] == code, answer)
    report.check(name + ': refusal preserves every durable layer and public state',
                 base.raw(page) == before and base.public(page) == before['idb']['main'])
    return answer


def coherent(page, report, name, before, writer):
    after = base.raw(page)
    old, new = before['idb']['main'], after['idb']['main']
    revision, prior = new['meta']['businessSnapshotRevision'], old['meta']['businessSnapshotRevision']
    report.check(name + ': exactly one revision and audit are committed',
                 revision['sequence'] == prior['sequence'] + 1
                 and revision['parentId'] == prior['id']
                 and len(new['audit']) == len(old['audit']) + 1
                 and new['audit'][1:] == old['audit'])
    report.check(name + ': actual journal names the committed writer',
                 after['idb'][base.JOURNAL]['phase'] == 'COMMIT_VERIFIED'
                 and after['idb'][base.JOURNAL]['operationType'] == writer)
    report.check(name + ': primary mirrors tokens and public state agree',
                 base.public(page) == new
                 and json.loads(after['local'][base.EMERGENCY]) == new
                 and json.loads(after['local'][base.STORE_TOKEN])['revisionId'] == revision['id']
                 and after['local'][base.RECEIPT_TOKEN] == revision['id']
                 and all(after[layer][gate] is None
                         for layer in ('idb', 'local', 'session') for gate in base.GATES))
    return after


def assert_financial_unchanged(report, name, before, after):
    report.check(name + ': construction creates or repeats no billing bank or payment',
                 all(before[key] == after[key] for key in FINANCIAL))


def assert_saved(page, report, name, batch, employee_rates, base_amount=AMOUNT,
                 marked=True, enabled=True):
    state = base.public(page)
    logs = [row for row in state['dailyLogs'] if row.get('batchId') == batch]
    pool = sum(int(Decimal(str(rate)) * 100) for rate in employee_rates.values())
    expected = {employee: int(Decimal(base_amount) * Decimal(str(rate)) / 100
                              + Decimal('0.5')) if enabled else 0
                for employee, rate in employee_rates.items()}
    report.check(name + ': exactly one saved worker copy per selected employee',
                 len(logs) == len(employee_rates)
                 and {row['employee'] for row in logs} == set(employee_rates))
    report.check(name + ': each employee uses the complete pretax construction base',
                 all(row['commissionBaseAmount'] == base_amount
                     and row['commissionBasis'] == 'preTax'
                     and row['groupTotal'] == base_amount
                     and row['rate'] == float(employee_rates[row['employee']])
                     and row['commission'] == expected[row['employee']] for row in logs), logs)
    if marked:
        report.check(name + ': every worker stores the exact rule and actual total basis points',
                     all(row.get('commissionRateRule') == RULE
                         and row.get('commissionPoolBps') == pool for row in logs), logs)
    else:
        report.check(name + ': original fifty-percent rows receive no new rule metadata',
                     all('commissionRateRule' not in row and 'commissionPoolBps' not in row for row in logs))
    ids = {row['id'] for row in logs}
    commissions = [row for row in state['commissions']
                   if row.get('sourceType') == 'daily-log' and row.get('sourceId') in ids]
    positive = {employee: amount for employee, amount in expected.items() if amount > 0}
    report.check(name + ': linked wages count each positive employee source once',
                 len(commissions) == len(positive)
                 and {row['employee']: row['commission'] for row in commissions} == positive
                 and all(row['commissionBaseAmount'] == base_amount
                         and row['rate'] == float(employee_rates[row['employee']])
                         for row in commissions), commissions)
    return logs


def save(page, report, name, data, batch=''):
    opts = base.options(page, data, batch)
    before = base.raw(page)
    result = invoke(page, report, name, 'saveDailyBatch', data, batch, opts)
    after = coherent(page, report, name, before, 'saveDailyBatch')
    return result, before, after, opts


def positive(browser, server, report, rates):
    name = 'ordinary-' + '-'.join(rates)
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, initial = base.boot(context, server, report, name)
        data = values(rates)
        batch, before, after, opts = save(page, report, name, data)
        logs = assert_saved(page, report, name, batch, data['commissionRates'])
        base.original_rows(report, name, initial['idb']['main'], after['idb']['main'])
        assert_financial_unchanged(report, name, before['idb']['main'], after['idb']['main'])
        unbilled = invoke(page, report, name, 'unbilledWork', {'project': NEW_PROJECT})
        report.check(name + ': worker copies represent one billable construction only',
                     len(unbilled) == 1 and unbilled[0]['amount'] == AMOUNT
                     and unbilled[0]['count'] == 1, unbilled)
        payroll = invoke(page, report, name, 'monthlyPayrollGroups')
        for employee, rate in data['commissionRates'].items():
            row = next(item for item in payroll
                       if item['employeeId'] == employee and item['month'] == DATE[:7])
            report.check(name + ': salary contains just this newly earned source ' + employee,
                         row['total'] == AMOUNT * float(rate) / 100
                         and row['paid'] == 0 and row['outstanding'] == row['total'], row)
        replay = rejected(page, report, name + '-replay', 'saveDailyBatch',
                          data, '', opts, code='DAILY_DRAFT_CONTEXT_CHANGED')
        report.save(name + '.json', {'input': data, 'logs': logs, 'before': before,
                                    'after': after, 'unbilled': unbilled, 'replay': replay})
        report.case(name)
    finally:
        context.close()


def invalid_rates(browser, server, report):
    name = 'ordinary-invalid-inputs-atomic-refusal'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, before = base.boot(context, server, report, name)
        cases = []
        for label, rates, code in (
            ('blank', ('',), 'COMMISSION_POOL_INVALID_RATE'),
            ('nan', ('NaN',), 'COMMISSION_POOL_INVALID_RATE'),
            ('negative', ('-1',), 'COMMISSION_POOL_INVALID_RATE'),
            ('over-one-hundred', ('100.01',), 'COMMISSION_POOL_INVALID_RATE'),
            ('excess-precision', ('60.001',), 'COMMISSION_POOL_INVALID_RATE'),
            ('zero-total', ('0',), 'COMMISSION_POOL_INVALID_TOTAL'),
            ('total-one-hundred-one', ('60', '41'), 'COMMISSION_POOL_INVALID_TOTAL'),
        ):
            cases.append((label, values(rates), code))
        missing = values(); missing['commissionRates'] = {}
        duplicate = values(); duplicate['employeeIds'] = [EMPLOYEE, EMPLOYEE]
        cases.extend([
            ('missing-rate', missing, 'COMMISSION_POOL_INVALID_RATE'),
            ('duplicate-employee', duplicate, 'COMMISSION_POOL_INVALID_EMPLOYEES'),
            ('unknown-rule', values(marker='SYN-K37-unknown-rule'), 'COMMISSION_RATE_RULE_INVALID'),
        ])
        outcomes = []
        for label, data, code in cases:
            answer = rejected(page, report, name + '-' + label, 'saveDailyBatch',
                              data, '', base.options(page, data), code=code)
            outcomes.append({'label': label, 'input': data, 'result': answer})
        report.check(name + ': the full invalid matrix produces no durable transaction',
                     base.raw(page) == before)
        report.save(name + '.json', outcomes); report.case(name)
    finally:
        context.close()


def legacy_and_policy(browser, server, report):
    name = 'ordinary-version-boundary-and-policy-fifty-preserved'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, _ = base.boot(context, server, report, name)
        for rates in (('60',), ('30', '30')):
            data = values(rates, marker=None)
            rejected(page, report, name + '-unmarked-' + '-'.join(rates),
                     'saveDailyBatch', data, '', base.options(page, data))
        legacy = values(('50',), marker=None)
        old_batch, _, _, _ = save(page, report, name + '-legacy-fifty', legacy)
        assert_saved(page, report, name, old_batch, legacy['commissionRates'], marked=False)
        upgraded = deepcopy(legacy); upgraded['commissionRateRule'] = RULE
        rejected(page, report, name + '-cannot-upgrade-old-batch', 'saveDailyBatch',
                 upgraded, old_batch, base.options(page, upgraded, old_batch),
                 code='COMMISSION_RATE_RULE_IMMUTABLE')
        modern = values(date='2026-06-19')
        new_batch, _, _, _ = save(page, report, name + '-new-sixty', modern)
        downgraded = deepcopy(modern); downgraded.pop('commissionRateRule')
        rejected(page, report, name + '-cannot-downgrade-new-batch', 'saveDailyBatch',
                 downgraded, new_batch, base.options(page, downgraded, new_batch),
                 code='COMMISSION_RATE_RULE_IMMUTABLE')
        policy = values(date='2026-11-28')
        policy['commissionAgreementsByProject'] = {NEW_PROJECT: {
            'policy': 'discounted-pretax-v1', 'futureNewAgreementConfirmed': True,
            'workScope': 'SYN-K37 prospective work', 'agreedDate': '2026-11-28',
            'startDate': '2026-11-28', 'reference': 'SYN-K37 signed agreement',
            'agreedDueDate': '2026-11-28', 'paymentTerms': 'SYN-K37 agreed due date'}}
        answer = rejected(page, report, name + '-sixty-does-not-enable-policy',
                          'saveDailyBatch', policy, '', base.options(page, policy),
                          code='COMMISSION_RATE_POLICY_CONFLICT')
        report.save(name + '.json', {'legacyBatch': old_batch, 'newBatch': new_batch,
                                    'policyRefusal': answer, 'state': base.public(page)})
        report.case(name)
    finally:
        context.close()


def paid_month(browser, server, report):
    name = 'ordinary-sixty-paid-month-append-preserves-paid-history'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, initial = base.boot(context, server, report, name, 'full')
        data = values(date=NEW_DATE)
        group_before = base.group(page)
        plan_before = invoke(page, report, name, 'salaryPaymentPlan', PAYROLL)
        batch, before, after, opts = save(page, report, name, data)
        logs = assert_saved(page, report, name, batch, data['commissionRates'])
        base.original_rows(report, name, initial['idb']['main'], after['idb']['main'])
        group_after = base.group(page)
        plan_after = invoke(page, report, name, 'salaryPaymentPlan', PAYROLL)
        report.check(name + ': cumulative salary adds sixty percent without changing paid truth',
                     group_after['total'] == group_before['total'] + 6600
                     and group_after['paid'] == group_before['paid']
                     and group_after['outstanding'] == group_before['outstanding'] + 6600)
        new_ids = {row['id'] for row in after['idb']['main']['commissions']
                   if row.get('sourceId') in {log['id'] for log in logs}}
        report.check(name + ': old settled wages remain settled and new unbilled wages remain locked',
                     plan_after['recordedPaid'] == plan_before['recordedPaid']
                     and plan_after['settledCommission'] == plan_before['settledCommission']
                     and plan_after['currentPayable'] == plan_before['currentPayable']
                     and plan_after['lockedCommission'] == plan_before['lockedCommission'] + 6600
                     and not any(row.get('commissionId') in new_ids for row in plan_after['available']))
        assert_financial_unchanged(report, name, before['idb']['main'], after['idb']['main'])
        rejected(page, report, name + '-stale-replay', 'saveDailyBatch', data, '', opts,
                 code='DAILY_DRAFT_CONTEXT_CHANGED')
        for method, args in (
            ('saveDailyBatch', [values(('50',), date=NEW_DATE, marker=None), OLD_BATCH]),
            ('deleteDailyBatch', [OLD_BATCH]),
            ('saveCommission', [dict(initial['idb']['main']['commissions'][0], note='SYN-K37 forbidden edit'), OLD_COMMISSION]),
            ('deleteCommission', [OLD_COMMISSION]),
        ):
            rejected(page, report, name + '-old-history-' + method, method, *args)
        report.save(name + '.json', {'before': before, 'after': after,
                    'groupBefore': group_before, 'groupAfter': group_after,
                    'planBefore': plan_before, 'planAfter': plan_after})
        report.case(name)
    finally:
        context.close()
    name = 'ordinary-sixty-unverified-paid-month-still-refused'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, before = base.boot(context, server, report, name, 'missing-bank')
        data = values(date=NEW_DATE)
        answer = rejected(page, report, name, 'saveDailyBatch', data, '', base.options(page, data),
                          code='DAILY_PAID_MONTH_UNVERIFIED')
        report.save(name + '.json', {'before': before, 'result': answer}); report.case(name)
    finally:
        context.close()


def unbilled_edit(browser, server, report, marked=True):
    rate = '60' if marked else '50'
    name = 'ordinary-unbilled-edit-' + rate
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, initial = base.boot(context, server, report, name)
        data = values((rate,), marker=RULE if marked else None)
        batch, _, _, _ = save(page, report, name + '-create', data)
        preview = invoke(page, report, name, 'dailyUnbilledEditPreview', batch)
        report.check(name + ': newly saved unbilled work remains editable', preview['safe'], preview)
        group = preview['groups'][0]
        row = next(item for item in group['rows'] if item['editable'])
        request = {'expectedFingerprint': preview['fingerprint'],
                   'changes': [{'groupId': group['groupId'], 'workItemId': row['workItemId'], 'qty': 23}],
                   'additions': []}
        before = base.raw(page)
        answer = invoke(page, report, name, 'saveDailyUnbilledItems', batch, request)
        after = coherent(page, report, name, before, 'saveDailyUnbilledItems')
        report.check(name + ': precisely one requested item is changed',
                     answer['changed'] and answer['updatedItemCount'] == 1)
        logs = assert_saved(page, report, name, batch, data['commissionRates'],
                            base_amount=11500, marked=marked)
        report.check(name + ': original source IDs and exact requested quantity survive editing',
                     {item['id'] for item in before['idb']['main']['dailyLogs']}
                     == {item['id'] for item in after['idb']['main']['dailyLogs']}
                     and logs[0]['items'][0]['workItemId'] == row['workItemId']
                     and logs[0]['items'][0]['qty'] == 23
                     and {item['id'] for item in before['idb']['main']['commissions']}
                     == {item['id'] for item in after['idb']['main']['commissions']})
        base.original_rows(report, name, initial['idb']['main'], after['idb']['main'])
        assert_financial_unchanged(report, name, before['idb']['main'], after['idb']['main'])
        rejected(page, report, name + '-stale-edit', 'saveDailyUnbilledItems', batch, request)
        report.save(name + '.json', {'preview': preview, 'request': request, 'before': before, 'after': after})
        report.case(name)
    finally:
        context.close()


def frozen_toggle(browser, server, report):
    name = 'ordinary-saved-sixty-toggle-keeps-rule-and-percentages'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, initial = base.boot(context, server, report, name)
        data = values()
        batch, _, _, _ = save(page, report, name + '-create', data)
        disabled = deepcopy(data); disabled['commissionEnabled'] = False
        save(page, report, name + '-disable', disabled, batch)
        assert_saved(page, report, name + '-disabled', batch, data['commissionRates'], enabled=False)
        save(page, report, name + '-enable', data, batch)
        assert_saved(page, report, name + '-enabled', batch, data['commissionRates'])
        pure_work = deepcopy(disabled)
        pure_work.update(workOnly=True, workMode='daily', workQty=1, lines=[])
        rejected(page, report, name + '-cannot-discard-rule-via-pure-work',
                 'saveDailyBatch', pure_work, batch, base.options(page, pure_work, batch),
                 code='COMMISSION_RATE_RULE_IMMUTABLE')
        after = base.raw(page)
        base.original_rows(report, name, initial['idb']['main'], after['idb']['main'])
        assert_financial_unchanged(report, name, initial['idb']['main'], after['idb']['main'])
        report.save(name + '.json', {'before': initial, 'after': after}); report.case(name)
    finally:
        context.close()


def malformed_saved_snapshot(browser, server, report):
    name = 'ordinary-malformed-saved-rate-snapshot-is-not-recalculated'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, _ = base.boot(context, server, report, name)
        data = values()
        batch, _, _, _ = save(page, report, name + '-create', data)
        valid = deepcopy(base.public(page))
        outcomes = []
        # The replacement writer is an explicit synthetic-fixture setup only.
        # K37 does not change global backup/import/sync validation contracts.
        for variant in ('wrong-total', 'missing-total'):
            malformed = deepcopy(valid)
            row = next(log for log in malformed['dailyLogs'] if log.get('batchId') == batch)
            if variant == 'wrong-total': row['commissionPoolBps'] = 5000
            else: row.pop('commissionPoolBps')
            committed = invoke(page, report, name, 'readCommittedSnapshot')
            invoke(page, report, name + '-fixture-' + variant, 'replaceSnapshot', malformed,
                   {'confirmed': True, 'baseline': committed['baseline']})
            before = base.raw(page)
            answer = rejected(page, report, name + '-batch-' + variant, 'saveDailyBatch',
                              data, batch, base.options(page, data, batch),
                              code='COMMISSION_RATE_SNAPSHOT_INVALID')
            preview = invoke(page, report, name, 'dailyUnbilledEditPreview', batch)
            group = preview['groups'][0]
            item = group['rows'][0]
            request = {'expectedFingerprint': preview['fingerprint'],
                       'changes': [{'groupId': group['groupId'], 'workItemId': item['workItemId'], 'qty': 23}],
                       'additions': []}
            unbilled = rejected(page, report, name + '-unbilled-' + variant,
                                'saveDailyUnbilledItems', batch, request)
            report.check(name + ': invalid saved metadata never triggers an automatic repair ' + variant,
                         base.raw(page) == before)
            outcomes.append({'variant': variant, 'batchResult': answer, 'unbilledResult': unbilled,
                             'before': before, 'after': base.raw(page)})
        report.save(name + '.json', outcomes); report.case(name)
    finally:
        context.close()


def legacy_reports(browser, server, report):
    name = 'ordinary-sixty-excluded-from-legacy-correction-reports'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, _ = base.boot(context, server, report, name)
        page.add_script_tag(url=server.origin + '/' + AUDIT)
        prior = page.evaluate('()=>KuSheCommissionHistoryAudit.inspect(KuSheERPStore.getState(),KuSheERPStore)')
        data = values()
        batch, _, _, _ = save(page, report, name, data)
        logs = [row for row in base.public(page)['dailyLogs'] if row.get('batchId') == batch]
        group_id = logs[0]['groupId']
        before = base.raw(page)
        audit = page.evaluate('()=>KuSheCommissionHistoryAudit.inspect(KuSheERPStore.getState(),KuSheERPStore)')
        correction = invoke(page, report, name, 'commissionCorrectionPreview', {'groupId': group_id})
        report.check(name + ': fifty-percent audit adds no candidate blocked group or amount for new work',
                     audit['excludedRateRuleGroups'] == prior['excludedRateRuleGroups'] + 1
                     and audit['counts'] == prior['counts']
                     and audit['candidateDelta'] == prior['candidateDelta']
                     and audit['blockedDelta'] == prior['blockedDelta']
                     and len(audit['rows']) == len(prior['rows']), audit)
        report.check(name + ': correction preview excludes the new group without a global blocker',
                     correction['groups'] == [] and not correction['canCreateReview']
                     and not correction['canApply'] and not correction['canPost'] and not correction['canPay']
                     and correction['summary']['excludedRateRuleGroups'] >= 1
                     and correction['summary']['conditionalDifference'] == 0
                     and any(row['groupId'] == group_id for row in correction['excludedRateRules'])
                     and not any(issue['code'] == 'COMMISSION_CORRECTION_RATE_RULE_EXCLUDED'
                                 for issue in correction['issues']), correction)
        report.check(name + ': both reports are read-only for every durable layer and public state',
                     base.raw(page) == before and base.public(page) == before['idb']['main'])
        report.save(name + '.json', {'audit': audit, 'correction': correction, 'before': before})
        report.case(name)
    finally:
        context.close()


def cold_upgrade(browser, server, report, baseline):
    name = 'ordinary-k36-cold-upgrade-preserves-old-rate-and-paid-snapshots'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    candidate = server.resources['/assets/js/erp-store.js']
    try:
        server.resources['/assets/js/erp-store.js'] = (baseline, candidate[1])
        page, _ = base.boot(context, server, report, name)
        data = values(('50',), marker=None)
        batch, _, before, _ = save(page, report, name + '-actual-k36-fifty', data)
        assert_saved(page, report, name, batch, data['commissionRates'], marked=False)
        server.resources['/assets/js/erp-store.js'] = candidate
        page.reload()
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        invoke(page, report, name, 'load')
        after = base.raw(page)
        report.check(name + ': exact K36 data loads without any persistent write or recalculation',
                     after == before and base.public(page) == before['idb']['main'])
        report.check(name + ': no historical row receives the new marker or pool',
                     all('commissionRateRule' not in row and 'commissionPoolBps' not in row
                         for row in after['idb']['main']['dailyLogs']))
        report.save(name + '.json', {'baselineSha256': base.sha(baseline),
                                    'candidateSha256': base.sha(candidate[0]),
                                    'before': before, 'after': after})
        report.case(name)
    finally:
        server.resources['/assets/js/erp-store.js'] = candidate
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--baseline-store', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    store = (root / 'assets/js/erp-store.js').read_bytes()
    baseline = args.baseline_store.read_bytes()
    report = Report(args.output.resolve())
    report.data['sourceSha256'] = {'assets/js/erp-store.js': base.sha(store),
                                 AUDIT: base.sha((root / AUDIT).read_bytes())}
    report.data['baselineSourceSha256'] = base.sha(baseline)
    try:
        with base.Server(store, root, extra=[AUDIT]) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            report.data['browserVersion'] = browser.version
            try:
                cold_upgrade(browser, server, report, baseline)
                for rates in (('60',), ('30', '30'), ('50',), ('100',)):
                    positive(browser, server, report, rates)
                invalid_rates(browser, server, report)
                legacy_and_policy(browser, server, report)
                paid_month(browser, server, report)
                unbilled_edit(browser, server, report, True)
                unbilled_edit(browser, server, report, False)
                frozen_toggle(browser, server, report)
                malformed_saved_snapshot(browser, server, report)
                legacy_reports(browser, server, report)
                report.check('All requests use only exact owned loopback resources',
                             not report.data['externalRequests'], report.data['externalRequests'])
                report.check('No unhandled browser errors',
                             not report.data['pageErrors'], report.data['pageErrors'])
                report.data['status'] = 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append({'message': str(error), 'traceback': traceback.format_exc()})
        raise
    finally:
        report.flush()
        print(json.dumps({key: report.data.get(key) for key in
                          ('status', 'passCount', 'failCount', 'cases', 'failures')},
                         ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
