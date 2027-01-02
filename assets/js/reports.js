(function () {
  'use strict';
  const store = window.KuSheERPStore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money = (value) => Number.isNaN(value)?'待核對':new Intl.NumberFormat('zh-TW', { style:'currency', currency:'TWD', maximumFractionDigits:0 }).format(store.num(value));
  const businessDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit' });
  const businessDate = (date = new Date()) => {
    const parts = Object.fromEntries(businessDateFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const monthOf = (value) => String(value || '').slice(0, 7);
  let active = false;
  let ready = false;
  // Keep the displayed month for KPI details. An empty pin follows Taipei time.
  let selectedMonth = '', pinnedMonth = '';

  function sum(rows, key) {
    return rows.reduce((total, row) => total + store.num(typeof key === 'function' ? key(row) : row?.[key]), 0);
  }
  const payrollNeedsReview = row => Boolean(row.laborPending || row.commissionReviews?.length || row.attendanceReviews?.length);
  // A stale dashboard must not turn a missing payroll projection into zero
  // or hide unrelated invoices and receivables.
  function payrollView(snapshot) {
    if (Array.isArray(snapshot?.payrollRows)) {
      const {payrollTotal:total,payrollPaid:paid,payrollOpen:outstanding,payrollRows:rows,payrollNotices:notices}=snapshot;
      return {total,paid,outstanding,rows,notices};
    }
    return {total:NaN,paid:NaN,outstanding:NaN,rows:[],unavailable:true};
  }
  function invoiceSummary(month) {
    const all = window.KusheInvoices?.reviewedRows?.() || store.invoiceRows();
    const rows = all.filter((row) => row.status === 'issued' && monthOf(row.invoiceDate) === month);
    const values = (type) => {
      const matches = rows.filter((row) => row.invoiceType === type);
      return { net:sum(matches,'netAmount'), tax:sum(matches,'taxAmount'), gross:sum(matches,'grossAmount'), count:matches.length };
    };
    const output = values('output'), input = values('input'),allowanceRows=(store.invoiceAllowanceRows?.()||[]).filter(row=>monthOf(row.date)===month),allowances={net:sum(allowanceRows,'netAmount'),tax:sum(allowanceRows,'taxAmount'),gross:sum(allowanceRows,'grossAmount'),count:allowanceRows.length};
    const inputReview=window.KusheInvoices?.inputReviewSummary?.(rows)||'';
    const dates=window.KusheProjectFinance.dateNotice?.('invoice',{invoices:all},month)||'';
    return { output, input, allowances, inputReview, dates, taxDifference: output.tax + allowances.tax - input.tax };
  }
  function projectRows(snapshot) {
    return Array.isArray(snapshot?.reportProjects) ? snapshot.reportProjects : [];
  }
  function projectDesktop(rows) {
    const {projectMoney,marginLabel,profitBadge} = window.KusheProjectFinance;
    return rows.map((row) => `<tr><td><b>${esc(row.name)}</b><small>${esc(row.customer || '—')}</small>${profitBadge(row)}</td><td class="num">${projectMoney(row.billed)}</td><td class="num">${projectMoney(row.material)}</td><td class="num">${projectMoney(row.labor)}</td><td class="num">${projectMoney(row.other)}</td><td class="num">${projectMoney(row.customerDeduction)}</td><td class="num"><b>${projectMoney(row.totalCost)}</b></td><td class="num"><b class="${!Number.isFinite(row.profit) ? '' : row.profit < 0 ? 'negative' : 'positive'}">${projectMoney(row.profit)}</b></td><td class="num">${marginLabel(row)}</td></tr>`).join('') || '<tr><td colspan="9" class="billing-empty">目前沒有可彙整的案場財務資料。</td></tr>';
  }
  function projectMobile(rows) {
    const {projectMoney,marginLabel,profitBadge} = window.KusheProjectFinance;
    return rows.map((row) => `<article class="reports-project-card"><header><div><span>案場</span><h3>${esc(row.name)}</h3><p>${esc(row.customer || '—')}</p>${profitBadge(row)}</div><strong class="${!Number.isFinite(row.profit) ? '' : row.profit < 0 ? 'negative' : 'positive'}">${projectMoney(row.profit)}</strong></header><dl><div><dt>未稅請款</dt><dd>${projectMoney(row.billed)}</dd></div><div><dt>材料</dt><dd>${projectMoney(row.material)}</dd></div><div><dt>人工／抽成</dt><dd>${projectMoney(row.labor)}</dd></div><div><dt>其他成本</dt><dd>${projectMoney(row.other)}</dd></div><div><dt>客戶扣款</dt><dd>${projectMoney(row.customerDeduction)}</dd></div><div><dt>總成本</dt><dd>${projectMoney(row.totalCost)}</dd></div></dl><footer><span>毛利率</span><b>${marginLabel(row)}</b></footer></article>`).join('') || '<p class="reports-empty">目前沒有可彙整的案場財務資料。</p>';
  }
  function invoiceCards(summary) {
    const card = (title, value, key) => `<article${window.KusheKpi.attrs('reports.'+key,title)}><span>${title}</span><strong>${money(value)}</strong></article>`;
    return [
      card('銷項未稅',summary.output.net,'output-net'), card('銷項稅額',summary.output.tax,'output-tax'), card('銷項含稅',summary.output.gross,'output-gross'),
      card('進項未稅',summary.input.net,'input-net'), card('進項稅額',summary.input.tax,'input-tax'), card('進項含稅',summary.input.gross,'input-gross'),
      card('本期銷項折讓／撤銷未稅',summary.allowances.net,'allowance-net'), card('本期銷項折讓／撤銷稅額',summary.allowances.tax,'allowance-tax'), card('本期銷項折讓／撤銷含稅',summary.allowances.gross,'allowance-gross')
    ].join('');
  }
  function render() {
    if (!active) return;
    const host = $('#reportsApp');
    if (!host) return;
    const month = pinnedMonth || monthOf(businessDate());
    if (selectedMonth && month !== selectedMonth) window.KusheKpi?.close?.();
    selectedMonth = month;
    const snapshot = window.KusheDashboard?.readSnapshot?.(selectedMonth);
    if (!snapshot || !window.KusheProjectFinance?.profitStrip) {
      host.innerHTML = '<section class="commission-panel reports-error"><h2>統計報表暫時無法讀取</h2><p>找不到首頁營運快照來源，未進行任何資料寫入。</p></section>';
      return;
    }
    const payroll = payrollView(snapshot), invoices = invoiceSummary(selectedMonth), projects = projectRows(snapshot);
    const revenue = snapshot.verifiedRevenue ?? (snapshot.revenueBasis==='未稅' ? snapshot.revenue : NaN);
    const pending = snapshot.unassignedProjects?.length || 0;
    host.innerHTML = `
      <section class="commissions-heading reports-heading">
        <div><h1>統計報表</h1><p>唯讀彙整既有 ERP 正式資料；不建立第二套帳務資料。</p></div>
        <label class="reports-month"><span>報表月份（${pinnedMonth?'已固定':'跟隨本月'}）</span><input id="reportsMonth" type="month" value="${esc(selectedMonth)}"></label>
      </section>
      ${window.KusheProjectFinance.revenueNotice?.(snapshot.revenueReview) || ''}
      ${window.KusheBanks?.periodNotice?.(snapshot.periodReview,selectedMonth) || ''}
      ${payroll.unavailable?'<p role="status">薪資核對功能尚未載入，請重新整理。</p>':window.KusheProjectFinance.laborNotice?.(payroll.notices,true) || ''}
      ${window.KusheProjectFinance.dateNotice?.('payroll',snapshot.data || {},selectedMonth) || ''}
      <section class="commission-kpis reports-kpis" aria-label="本期營運總覽">
        <article data-kpi="reports.revenue" role="button" tabindex="0" aria-label="查看本期未稅營業額對應明細" aria-expanded="false"><span>本期未稅營業額</span><strong>${money(revenue)}</strong><small>${Number.isFinite(revenue)?esc(selectedMonth)+' 原請款＋本期折讓／撤銷':'請展開明細核對未稅金額'}</small></article>
        <article class="${Number.isFinite(snapshot.collected)?'is-success':'is-warning'}" data-kpi="reports.received" role="button" tabindex="0" aria-label="查看本期實收本金對應明細" aria-expanded="false"><span>本期實收本金</span><strong>${money(snapshot.collected)}</strong><small>${Number.isFinite(snapshot.collected)?'依銀行入帳月，待繳回按代收月':'收款明細或日期待核對，請展開原單'}</small></article>
        <article data-kpi="reports.payroll" role="button" tabindex="0" aria-label="查看本期薪資總額對應明細" aria-expanded="false"><span>本期薪資總額</span><strong>${money(payroll.total)}</strong><small>${Number.isNaN(payroll.total)?'出勤或抽成來源有疑義':payroll.rows.length+' 組員工月份'}</small></article>
        <article class="is-warning" data-kpi="reports.unpaid" role="button" tabindex="0" aria-label="查看本期薪資未付對應明細" aria-expanded="false"><span>本期薪資未付</span><strong>${money(payroll.outstanding)}</strong><small>已付 ${money(payroll.paid)}</small></article>
        <article class="is-warning" data-kpi="reports.ar" role="button" tabindex="0" aria-label="查看目前未收帳款對應明細" aria-expanded="false"><span>目前未收帳款</span><strong>${money(snapshot.outstandingAR)}</strong><small>即時餘額，不是月底快照</small></article>
        <article class="is-warning" data-kpi="reports.ap" role="button" tabindex="0" aria-label="查看目前未付帳款對應明細" aria-expanded="false"><span>目前未付帳款</span><strong>${money(snapshot.outstandingAP)}</strong><small>${snapshot.paymentDateCount ? `${snapshot.paymentDateCount} 筆付款日期待核對，請查閱應付明細` : '即時餘額，不是月底快照'}</small></article>
      </section>
      <section class="commission-panel reports-section">
        <header class="reports-section-head"><div><h2>案場累計毛利</h2><p>未稅請款已計入正式折讓。毛利按案場累計，不隨報表月份切換。</p></div><span>累計／即時</span></header>
        ${window.KusheProjectFinance.profitStrip(snapshot.profitTotals)}
        ${window.KusheProjectFinance.dateNotice?.('material',snapshot.data || {},selectedMonth) || ''}
        ${pending?`<p role="status">有 ${pending} 筆案場歸屬待核對。請至「客戶／案場」查看原單。</p>`:''}
        <div class="commission-table-wrap reports-project-desktop"><table class="commission-table reports-project-table"><thead><tr><th>案場／客戶</th><th class="num">未稅請款</th><th class="num">材料</th><th class="num">人工／抽成</th><th class="num">其他成本</th><th class="num">客戶扣款</th><th class="num">總成本</th><th class="num">毛利</th><th class="num">毛利率</th></tr></thead><tbody>${projectDesktop(projects)}</tbody></table></div>
        <div class="reports-project-mobile">${projectMobile(projects)}</div>
      </section>
      <section class="commission-panel reports-section">
        <header class="reports-section-head"><div><h2>發票稅額</h2><p>${esc(selectedMonth)} 已開發票與本期票後折讓／撤銷分列；開票前已納入票額的折讓不重複扣除。</p></div><span>唯讀</span></header>
        ${invoices.inputReview}${invoices.dates}
        <div class="reports-tax-grid">${invoiceCards(invoices)}</div>
        <div class="reports-tax-difference"><span>銷項稅額＋本期折讓／撤銷稅額 − 進項稅額</span><strong>${money(invoices.taxDifference)}</strong></div>
        <p class="reports-tax-note">稅額差額僅為 ERP 已開票資料彙總，不等同最終申報應納稅額。</p>
      </section>`;
    $('#reportsMonth',host).onchange = (event) => {
      const value = String(event.target.value || '');
      if (!value || value === monthOf(businessDate())) pinnedMonth = '';
      else if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) pinnedMonth = value;
      render();
    };
    window.KusheIcons?.render(host);
  }
  async function activate() {
    active = true;
    if (!ready) { await store.load(); ready = true; }
    render();
  }
  function deactivate() { active = false; }
  function syncPeriod(current) {
    if (active && ready && !pinnedMonth && current !== selectedMonth) render();
  }
  window.addEventListener('kushe:data-updated', () => { if (active) render(); });
  window.addEventListener('storage', () => { if (active) render(); });
  window.KusheReports = Object.freeze({ activate, deactivate, render, syncPeriod });

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.

  window.KusheKpi.register('reports',{anchor:'.reports-kpis,.reports-tax-grid',active:()=>active,read(action){
    const data=window.KuSheERPStore.getState();
    if(/^allowance-(net|tax|gross)$/.test(action))return window.KusheKpi.model('invoices.'+action,{month:selectedMonth});
    if(/^(output|input)-(net|tax|gross)$/.test(action))return window.KusheKpi.model('invoices.'+action,{month:selectedMonth});
    if(action==='received')return window.KusheKpi.model('collection.month',{month:selectedMonth});
    if(action==='ar')return window.KusheKpi.model('ar.open');
    if(action==='ap')return window.KusheKpi.model('ap.open');
    if (action==='payroll' || action==='unpaid') {
      const payroll=payrollView(window.KusheDashboard?.readSnapshot?.(selectedMonth));
      const groups=payroll.rows.filter(row =>
        action!=='unpaid' || payrollNeedsReview(row) || row.paymentReview || row.outstanding>0);
      const rows = groups.map(row => {
        const pending = payrollNeedsReview(row);
        return {id:row.key,cells:[row.month,row.employeeName,money(pending?NaN:row.total),money(row.paymentReview?NaN:row.paid),money(pending||row.paymentReview?NaN:row.outstanding)]};
      });
      const scope = [
        payroll.unavailable && '薪資核對功能尚未載入，請重新整理。',
        groups.some(payrollNeedsReview) && '出勤或抽成來源有疑義的月份，薪資總額與未付金額待核對。',
        groups.some(row=>row.missingSummary) && '缺少薪資彙總的員工僅列供核對，未建立薪資單。',
        groups.some(row=>row.paymentReview) && '付款資料不完整或不一致，已付與未付待核對。請比對原單、各月分攤及銀行流水，避免重複付款。'
      ].filter(Boolean).join('') || '按員工與薪資月份彙整，與本期薪資字卡相同。';
      return {title:selectedMonth+' '+(action==='unpaid'?'未付薪資':'薪資彙總'),scope,columns:['月份','員工','薪資總額','已付','未付'],rows};
    }
    if(action==='revenue'){
      const finance=window.KusheProjectFinance;
      const period=finance?.revenuePeriods?.(data);
      if(!period)return {title:'營業額待核對',scope:'請重新整理以載入月份核對功能。',columns:['來源'],rows:[]};
      const {billings,adjustments}=period.rows(selectedMonth);
      const rows=billings.map(r=>({id:r.id,cells:[r.date,r.number,
        store.customerDisplayName?.(r,r.customerName||'',data)??r.customerName,
        r.projectName,'原請款',money(finance.untaxed(r))]}));
      for(const r of adjustments){
        const customer=store.customerDisplayName?.(r,'—',data)??(data.customers.find(c=>String(c.id)===String(r.customerId))?.name||'—');
        const project=data.projects.find(p=>String(p.id)===String(r.projectId))?.name||'—';
        rows.push({id:r.id,cells:[r.date,r.billingNo,customer,project,r.eventType==='reverse'?'折讓撤銷':'正式折讓',money(r.untaxed)]});
      }
      const note=period.review.length?'日期待核對的明細另列於報表上方。':'';
      return {title:selectedMonth+' 未稅營業額來源',scope:'原請款依請款月份列示，折讓及撤銷依核定日期另列。缺少未稅金額或欄位不一致時請核對原單。'+note,
        columns:['日期','請款單','客戶','案場','來源','未稅金額'],rows};
    }
    return null;
  }});

}());
