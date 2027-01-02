(function () {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const nf = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
  const money = (value) => Number.isNaN(value)?'待核對':`$${nf.format(Math.round(Number(value) || 0))}`;
  const number = (value) => { const n = Number(String(value ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
  const text = (value) => String(value ?? '').trim();
  const sum = (rows, getter) => rows.reduce((total, row) => {const value=getter(row);return Number.isNaN(value)?NaN:total+number(value)}, 0);
  const businessDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit' });
  const businessDate = (date = new Date()) => {
    const parts = Object.fromEntries(businessDateFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const businessMonth = (date = new Date()) => businessDate(date).slice(0, 7);
  const businessDateValue = (value) => /^\d{4}-\d{2}-\d{2}$/.test(text(value).slice(0, 10)) ? text(value).slice(0, 10) : '';
  const monthOf = (row, keys = ['date']) => { for (const key of keys) if (row?.[key]) return String(row[key]).slice(0, 7); return ''; };
  const inMonth = (row, month, keys) => monthOf(row, keys) === month;
  const previousMonth = (month) => { const d = new Date(`${month}-01T00:00:00`); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const escapeHtml = (value) => text(value).replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]));
  const validDate = (value) => { const d = value ? new Date(value) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  function billingFinancialForDisplay(id,data=window.KuSheERPStore.getState()){const ui=window.KusheBillingAllowance;if(ui?.forBilling)return ui.forBilling(id,data);const ledger=data?.meta?.billingAllowances;if(ledger===undefined||Array.isArray(ledger)&&!ledger.length)return null;return window.KuSheERPStore.billingFinancialState?.(id,data)||{valid:false,issues:['折讓核對元件未完整載入，請重新整理。'],hasAllowanceHistory:true,status:'待核對'}}
  function receivableFinancialForDisplay(id,data=window.KuSheERPStore.getState()){const ui=window.KusheBillingAllowance;if(ui?.forReceivable)return ui.forReceivable(id,data);const ledger=data?.meta?.billingAllowances;if(ledger===undefined||Array.isArray(ledger)&&!ledger.length)return null;return window.KuSheERPStore.receivableFinancialState?.(id,data)||{valid:false,issues:['折讓核對元件未完整載入，請重新整理。'],hasAllowanceHistory:true,status:'待核對'}}
  const paidAR = (row) => number(row.received ?? row.receivedAmount ?? row.paidAmount);
  const paidAP = (row) => number(row.paid ?? row.paidAmount);
  const arAmount = (row) => row.financial?.valid===false?NaN:number(row.amount ?? row.totalAmount ?? row.receivableAmount);
  const apAmount = (row) => number(row.amount ?? row.totalAmount ?? row.payableAmount);
  // Preserve the original total in a flagged legacy snapshot only. Never label
  // that value as pretax revenue or use it to calculate project profit.
  const provisionalBilling = row => [row.amount,row.untaxedAmount,row.preTaxAmount].some(hasValue)
    ? untaxed(row) : savedAmount(row.total);
  const invoiceState = (row) => ['no_invoice','invoice_pending','invoiced'].includes(row?.invoiceStatus) ? row.invoiceStatus : text(row?.invoiceNo) ? 'invoiced' : row?.sourceType === 'daily-work' && row?.hasInvoice === false ? 'no_invoice' : 'invoice_pending';
  // One read-only financial projection for project management, home and reports.
  // Keep original rows intact so edit links, audit evidence and paid locks stay valid.
  const hasValue = value => value != null && !(typeof value === 'string' && !value.trim());
  function savedAmount(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()))) return NaN;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : NaN;
  }
  function untaxed(row) {
    const amounts = [row.amount, row.untaxedAmount, row.preTaxAmount].filter(hasValue).map(savedAmount);
    return amounts.length && amounts.every(n => n === amounts[0]) ? amounts[0] : NaN;
  }
  function materialAmount(row) {
    if (hasValue(row.amount)) return savedAmount(row.amount);
    if (!(savedAmount(row.quantity) > 0) || !Number.isFinite(savedAmount(row.unitPrice))) return NaN;
    // No usage ID. The decimal rounding helper must not look up another snapshot.
    return savedAmount(window.KuSheERPStore?.materialLineAmount?.(row.quantity, row.unitPrice));
  }
  // Payables are evidence for review only. Never add them to costs or remove a
  // recorded cost just because another job has the same date and face value.
  const subcontract = row => ['外包','外包/協力廠商','協力廠商'].includes(text(row.category).normalize('NFKC'));
  function subcontractChecks(data, buckets, match, unassigned) {
    const billIds = new Map(), sources = new Map(), vendorNames = new Map();
    for (const vendor of data.vendors || []) vendorNames.set(text(vendor.id),text(vendor.name));
    const add = (map,key,row) => {
      if (!key) return;
      if (!map.has(key)) map.set(key,[]);
      map.get(key).push(row);
    };
    const vendorId = row => text(row.vendor) || text(row.vendorId);
    const reference = row => [text(row.date),text(row.payableNo || row.number || row.description || row.item || row.id),
      vendorNames.get(vendorId(row)) || text(row.vendorName),projectMoney(savedAmount(row.amount))].filter(Boolean).join(' · ');
    const vendorName = row => text(vendorNames.get(vendorId(row)) || row.vendorName || row.payeeName)
      .normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase('zh-Hant');
    function similar(a,b) {
      if (vendorId(a) && vendorId(b)) return vendorId(a) === vendorId(b);
      return !vendorName(a) || !vendorName(b) || vendorName(a) === vendorName(b);
    }
    function warn(group,kind,row,reason) {
      group.checks.push(Object.freeze({kind,ref:reference(row),reason}));
    }
    for (const bill of data.payables || []) {
      add(billIds,text(bill.id),bill);
      add(sources,text(bill.sourceId),bill);
      if (!subcontract(bill) || !['','manual','manual-payable','project-cost'].includes(text(bill.sourceType))) continue;
      if (!text(bill.project) && !text(bill.projectId) && !text(bill.projectName)) continue;
      const link = match(bill);
      if (link.project) buckets.get(link.project).bills.add(bill);
      else {
        unassigned.push(Object.freeze({kind:'外包應付',ref:reference(bill),reason:link.reason,affectsProfit:true}));
        for (const project of link.candidates) warn(buckets.get(project),'assignment',bill,link.reason);
      }
    }
    for (const group of buckets.values()) {
      const byDay = new Map(), checked = new Set();
      const key = row => text(row.date) && savedAmount(row.amount)>0 ? text(row.date)+'|'+savedAmount(row.amount) : '';
      const find = row => byDay.get(key(row))?.find(old=>similar(old,row));
      for (const cost of group.sources.get('projectCosts') || []) {
        if (!subcontract(cost)) continue;
        const prior = find(cost);
        if (prior) warn(group,'duplicate',cost,'與「'+reference(prior)+'」同日同額，兩筆均已列入成本，請核對施工內容。');
        add(byDay,key(cost),cost);
        const ap = text(cost.payableId), links = sources.get(text(cost.id)) || [];
        if (!cost.createPayable && !ap && !links.length) continue;
        const bill = links[0];
        const valid = cost.createPayable===true && ap && links.length===1 && billIds.get(ap)?.length===1 &&
          bill.id===ap && bill.sourceType==='project-cost' && group.bills.has(bill) &&
          window.KuSheERPStore?.subcontractPaymentIssue?.(data,bill,'cost')==='';
        if (!valid) warn(group,'link',cost,'外包成本與應付單的關聯或內容不一致，請核對原單。');
        for (const linked of links) checked.add(linked);
      }
      for (const bill of group.bills) {
        if (bill.sourceType==='project-cost') {
          if (!checked.has(bill)) warn(group,'link',bill,'找不到對應的外包成本，請核對應付來源。');
          continue;
        }
        const similarCost = find(bill);
        if (similarCost) warn(group,'manual',bill,'手動應付與「'+reference(similarCost)+'」同日同額，請確認是否同一筆。');
        else warn(group,'missing',bill,'手動應付未找到同日同額的外包成本，請核對是否另已登錄。');
      }
      Object.freeze(group.checks);
    }
  }
  // Reconcile the original receipts with the Store's read-only cost rows.
  // A dropped link is not evidence of zero cost. Never assign by date or amount.
  function reviewDeductions(data,buckets,match,store) {
    const receipts=data.receipts || [], review=[];
    const dollars=value=>Math.round(savedAmount(value));
    const hasDeduction=r=>(Array.isArray(r.deductions)?r.deductions.length:r.deductions!=null)
      || (hasValue(r.deductionAmount) && dollars(r.deductionAmount)!==0)
      || dollars(r.settlementAmount)>dollars(r.cashAmount??r.amount);
    const pending=receipts.filter(hasDeduction);
    if (!pending.length) return Object.freeze(review);
    function index(rows,key) {
      const map=new Map();
      for (const row of rows || []) {
        const id=text(row[key]);
        if (!id) continue;
        if (!map.has(id)) map.set(id,[]);
        map.get(id).push(row);
      }
      return id=>map.get(text(id)) || [];
    }
    const receiptById=index(receipts,'id'), arById=index(data.receivables,'id');
    const billById=index(data.billings,'id'), billByNo=index(data.billings,'number');
    const billByAR=index(data.billings,'receivableId');
    const projected=[];
    for (const [project,group] of buckets) {
      group.deductions=store?.projectCustomerDeductions?.(project.id,data) || [];
      for (const line of group.deductions) projected.push({project,receiptId:line.receiptId,line});
    }
    const byReceipt=index(projected,'receiptId');
    function amountIssue(r,lines) {
      // Old receipts may have an aggregate only. An explicit line list must agree.
      const items=r.deductions===undefined ? [r.deductionAmount] :
        Array.isArray(r.deductions) ? r.deductions.map(item=>item?.amount) : [];
      const amounts=items.map(dollars);
      const total=amounts.reduce((n,v)=>n+v,0);
      if (!amounts.length || amounts.some(v=>!(v>0)) || !Number.isSafeInteger(total) ||
          (r.deductionAmount!==undefined && dollars(r.deductionAmount)!==total))
        return '扣款明細或合計有誤';
      const cash=dollars(r.cashAmount===undefined?r.amount:r.cashAmount);
      if (!Number.isSafeInteger(cash+total) ||
          (r.amount!==undefined && dollars(r.amount)!==cash) ||
          (r.settlementAmount!==undefined && dollars(r.settlementAmount)!==cash+total))
        return '實收金額加扣款與沖銷額無法核對';
      if (lines.length!==amounts.length || lines.some(({line},i)=>line.amount!==amounts[i]))
        return '扣款明細與案場成本不一致';
      return '';
    }
    for (const receipt of pending) {
      const ars=arById(receipt.receivableId), ar=ars[0], lines=byReceipt(receipt.id);
      const bills=new Set([...billByAR(receipt.receivableId),...billById(receipt.billingId)]);
      for (const row of ars) {
        for (const b of billById(row.billingId)) bills.add(b);
        for (const b of billByNo(row.sourceNo)) bills.add(b);
      }
      const [bill]=bills;
      const affected=new Set(lines.map(item=>item.project));
      for (const row of [...ars,...bills]) {
        const link=match(row);
        for (const project of link.project?[link.project]:link.candidates) affected.add(project);
      }
      let reason='';
      if (receiptById(receipt.id).length!==1) reason='收款編號缺漏或重複';
      else if (ars.length!==1 || bills.size!==1 || !text(bill.id) ||
          (text(ar.billingId) && text(ar.billingId)!==text(bill.id)) ||
          (text(ar.sourceNo) && text(bill.number) && text(ar.sourceNo)!==text(bill.number)) ||
          (text(receipt.billingId) && text(receipt.billingId)!==text(bill.id)) ||
          (text(bill.receivableId) && text(bill.receivableId)!==text(ar.id)))
        reason='收款、應收與請款單的關聯不一致';
      else if (affected.size!==1 || !lines.length ||
          lines.some(({line})=>text(line.receivableId)!==text(ar.id) || text(line.billingId)!==text(bill.id)))
        reason='無法確認扣款歸屬或明細';
      else reason=amountIssue(receipt,lines);
      if (!reason) continue;
      const ref=[text(receipt.date),text(ar?.sourceNo || bill?.number),
        text(receipt.id) && '收款 #'+text(receipt.id).slice(-6)].filter(Boolean).join(' · ');
      const names=Array.from(affected,p=>text(p.name)).filter(Boolean).join('、');
      const issue=Object.freeze({ref,reason,names});
      review.push(issue);
      // Candidate links only locate the warning. No row is reallocated.
      for (const project of affected) buckets.get(project).deductionReview.push(issue);
    }
    return Object.freeze(review);
  }
  function deductionNotice(rows) {
    if (!rows?.length) return '';
    return `<details data-deduction-review>
      <summary>客戶扣款待核對 · ${rows.length} 筆收款</summary>
      <p>請至應收帳款核對原單。相關成本、毛利與毛利率暫列待核對。</p>
      <ol>${rows.map(row=>`<li>${escapeHtml(row.names || '案場未確認')} · ${escapeHtml(row.ref || '未提供編號')}：${escapeHtml(row.reason)}</li>`).join('')}</ol>
    </details>`;
  }
  // Keep project cost evidence independent of payroll, payment and fuel totals.
  // Only explicit daily-log links imply the same work day. Never infer a link
  // from a name, a similar amount, a payment date or a common billing number.
  function reviewLabor(data,buckets,match,store) {
    const owner=row=>text(row.employee || row.employeeId);
    const employees=new Map((data.employees||[]).map(e=>[text(e.id),text(e.name)]));
    const logs=new Map(), months=new Map(), issues=[], disputed={amount:new Set(),commission:new Set()};
    for (const log of data.dailyLogs || []) {
      const id=text(log.id);
      if (!id) continue;
      if (!logs.has(id)) logs.set(id,[]);
      logs.get(id).push(log);
    }
    function expect(row,reason) {
      const month=monthOf(row), id=owner(row);
      if (!month) return;
      if (!months.has(month)) months.set(month,new Map());
      const rows=months.get(month);
      if (!rows.has(id)) rows.set(id,{name:employees.get(id)||text(row.employeeName)||'員工未確認',reasons:new Set()});
      if (reason) rows.get(id).reasons.add(reason);
    }
    function flag(rows,field,reason,salaried) {
      const affected=new Set(), days=new Set(), names=new Set();
      for (const row of rows) {
        disputed[field].add(row);
        if (salaried) expect(row,reason);
        days.add(text(row.date)||'日期未確認');
        names.add(employees.get(owner(row))||text(row.employeeName)||'員工未確認');
        const link=match(row);
        for (const project of link.project?[link.project]:link.candidates) affected.add(project);
      }
      // Standalone wages, e.g. pure day work, do not belong to a project.
      if (!affected.size) return;
      const ref=[...new Set([...affected].map(p=>text(p.name))),...names,...days].filter(Boolean).join(' · ');
      const issue=Object.freeze({ref,reason});
      issues.push(issue);
      for (const project of affected) buckets.get(project).laborReview.push(issue);
    }
    function dailyWage(log) {
      if (log.isPrimaryWork===false || log.workMode==='none') return 0;
      const basis=savedAmount(log.workQty)*savedAmount(log.workRate);
      if (!Number.isFinite(basis)) return NaN;
      return store?.dailyWorkAmount?.(log) ?? Math.round(basis);
    }
    function check(sources,field,label) {
      const daily=new Set(), owners=new Map();
      const included=row=>field==='amount' || row.status==='已列入薪資';
      // A pending commission can affect project cost but is not a second wage.
      function duplicates(rows) {
        const first=new Map(), repeated=new Set();
        function remember(key,row) {
          if (first.has(key)) {
            repeated.add(first.get(key));
            repeated.add(row);
          } else first.set(key,row);
        }
        for (const row of rows) {
          if (text(row.id)) remember('id:'+text(row.id),row);
          const source=text(row.sourceId || row.attendanceId || row.commissionId);
          if (source) remember(JSON.stringify([owner(row),text(row.sourceType),source]),row);
        }
        return repeated;
      }
      const duplicate=duplicates(sources);
      const payrollDuplicate=field==='amount'?duplicate:duplicates(sources.filter(included));
      for (const row of sources) {
        if (row.sourceType!=='daily-log') continue;
        const id=text(row.sourceId), originals=logs.get(id);
        if (originals?.length===1 && owner(row) && owner(row)===owner(originals[0]) &&
            row.date===originals[0].date && match(row).project===match(originals[0]).project)
          owners.set(id,owners.has(id)?null:row);
      }
      for (const row of sources) {
        const salaried=included(row);
        const linked=row.sourceType==='daily-log';
        const originals=linked ? logs.get(text(row.sourceId)) || [] : [];
        const log=originals.length===1 ? originals[0] : null;
        const amount=savedAmount(row[field]);
        if (salaried) expect(row,owner(row)?'':label+'缺少員工編號');
        if (log) daily.add(log);
        let reason='';
        if (!Number.isFinite(amount)) reason=label+'金額缺漏或無效';
        else if (row.employee && row.employeeId && text(row.employee)!==text(row.employeeId))
          reason=label+'人員編號不一致';
        else if (linked && !log) reason=label+'找不到唯一的每日施工紀錄';
        else if (log) {
          if (!owner(log) || owner(log)!==owner(row)) reason=label+'與施工人員不符';
          else if (match(log).project!==match(row).project) reason=label+'與施工案場不符';
          else if (!revenueMonth(log.date) || row.date!==log.date) reason=label+'日期與施工日期不符';
          else if (field==='amount' && dailyWage(log)!==amount) reason='施工工資缺漏或與出勤不符';
          else if (field==='commission' && savedAmount(log.commission)!==amount)
            reason='施工抽成缺漏或與抽成明細不符';
        }
        const repeated=!reason && duplicate.has(row);
        if (repeated) reason=label+'編號或來源重複';
        if (!reason) continue;
        // A different worker's copy must not invalidate an intact original.
        const misplaced=log && owner(log)!==owner(row) && owners.get(text(log.id));
        flag(misplaced?[row]:[row,...originals],field,reason,salaried && (!repeated || payrollDuplicate.has(row)));
      }
      // A saved daily amount may be the only available project cost. It cannot
      // by itself prove that the corresponding monthly salary was recorded.
      for (const log of data.dailyLogs || []) {
        if (daily.has(log)) continue;
        const work=field==='amount';
        const active=work ? log.isPrimaryWork!==false && ['daily','hourly'].includes(log.workMode)
          : !log.commissionAgreementId && log.commissionEnabled!==false &&
            (hasValue(log.commission) || number(log.performance)>0 && number(log.rate)>0);
        if (!active) continue;
        const value=work ? dailyWage(log) : savedAmount(log.commission);
        if (!Number.isFinite(value)) flag([log],field,'每日施工的'+label+'金額缺漏或無效',true);
        else if (value>0 && logs.get(text(log.id))?.length>1)
          flag([log],field,'每日施工編號重複',true);
        else if (value>0) expect(log,'每日施工缺少對應的'+label+'明細');
      }
    }
    check(data.attendance || [],'amount','出勤');
    check(data.commissions || [],'commission','抽成');
    function payroll(month,groups) {
      const expected=new Map(months.get(month)), notices=[];
      function reviewGroup(row,source) {
        const reasons=Array.from(source?.reasons || []);
        if (row.missingSummary) reasons.push('缺少本月薪資彙總');
        if (!reasons.length) return row;
        notices.push({ref:month+' · '+(source?.name || row.employeeName),reason:reasons.join('、')});
        return {...row,laborPending:true};
      }
      const rows=groups.filter(row=>text(row.month)===month).map(row=>{
        const id=owner(row), source=expected.get(id);
        expected.delete(id);
        return reviewGroup(row,source);
      });
      // Review-only rows must never enter the Store or the cash-flow fallback.
      for (const [id,source] of expected) {
        rows.push(reviewGroup({key:'missing:'+month+':'+id,month,employeeId:id,employeeName:source.name,
          missingSummary:true,total:NaN,paid:NaN,outstanding:NaN},source));
      }
      return {rows,notices};
    }
    return {issues:Object.freeze(issues),payroll,disputed:(row,field)=>disputed[field].has(row)};
  }
  function laborNotice(rows,payroll=false) {
    if (!rows?.length) return '';
    return `<details ${payroll?'data-payroll-review':'data-labor-review'}>
      <summary>${payroll?'薪資來源':'人工成本'}待核對 · ${rows.length} ${payroll?'組員工月份':'筆'}</summary>
      <p>${payroll?'請比對出勤、已列薪抽成與當月薪資彙總。相關薪資總額及未付待核對。':'請比對每日施工、出勤與抽成原單。相關成本、毛利及毛利率待核對。'}</p>
      <ol>${rows.map(r=>`<li>${escapeHtml(r.ref)}：${escapeHtml(r.reason)}</li>`).join('')}</ol>
    </details>`;
  }
  const costSnapshots = new WeakMap();
  function prepareProjectFinance(data, credits) {
    const store = window.KuSheERPStore, current = store?.getState?.() === data;
    const cacheable = current && Object.isFrozen(data);
    const cached = cacheable && costSnapshots.get(data);
    if (cached && cached.allowances === window.KusheBillingAllowance && cached.banks === window.KusheBanks) return cached.view;
    const gaps = (credits || window.KusheBanks?.receiptReview?.(data))?.gaps;
    const byId = new Map(), byName = new Map(), buckets = new Map(), unassigned = [];
    function index(map, key, project) {
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(project);
    }
    for (const project of data.projects || []) {
      index(byId, text(project.id), project);
      index(byName, text(project.name), project);
      buckets.set(project, {sources:new Map(), uncertain:new Set(), bills:new Set(), checks:[], deductionReview:[], laborReview:[]});
    }
    const ids = (a,b) => [...new Set([text(a),text(b)].filter(Boolean))];
    function match(row) {
      const projectIds = ids(row.project,row.projectId), customers = ids(row.customer,row.customerId);
      const name = text(row.projectName), named = byName.get(name) || [];
      const matchesCustomer = p => !customers.length || customers.length === 1 &&
        customers[0] === text(p.customer || p.customerId);
      // Never fall back from an explicit ID to a name, even after a rename.
      const candidates = projectIds.length ? projectIds.flatMap(id => byId.get(id) || []) : named.filter(matchesCustomer);
      if (projectIds.length <= 1 && candidates.length === 1 && matchesCustomer(candidates[0]) &&
          text(candidates[0].id) && byId.get(text(candidates[0].id))?.length === 1) {
        return {project:candidates[0], ambiguous:false};
      }
      const reason = projectIds.length > 1 ? '案場編號互相衝突' :
        candidates.length > 1 ? '有多個相符案場' :
        candidates.length || (!projectIds.length && named.length) ? '案場與客戶資料不一致' :
        projectIds.length ? '找不到原案場編號' : name ? '找不到相符案場' : '缺少案場資料';
      return {project:null, ambiguous:true, reason, candidates};
    }
    const kinds = {billings:'請款', receivables:'應收', materialUsages:'領料', projectCosts:'其他成本',
      attendance:'出勤', commissions:'抽成', dailyLogs:'每日施工'};
    for (const [key,kind] of Object.entries(kinds)) {
      for (const row of data[key] || []) {
        if ((key==='attendance'||key==='dailyLogs') && !text(row.project) && !text(row.projectId) &&
            (row.workOnly===true || text(row.projectName)==='無固定案場／純點工')) continue;
        const link = match(row);
        if (link.project) {
          const {sources} = buckets.get(link.project);
          if (!sources.has(key)) sources.set(key, []);
          sources.get(key).push(row);
          continue;
        }
        // Unassigned payroll and standalone receivables may legitimately lack a project.
        if (!text(row.project) && !text(row.projectId) && !text(row.projectName) &&
            ['attendance','commissions','receivables'].includes(key)) continue;
        for (const project of link.candidates) buckets.get(project).uncertain.add(key);
        const ref = [text(row.date), text(row.number || row.sourceNo || row.id), text(row.projectName)].filter(Boolean).join(' · ');
        unassigned.push(Object.freeze({kind,ref,reason:link.reason,affectsProfit:key!=='receivables'}));
      }
    }
    subcontractChecks(data,buckets,match,unassigned);
    const labor=reviewLabor(data,buckets,match,store);
    const deductionReview=reviewDeductions(data,buckets,match,store);
    const reviews = current ? store.commissionSourceReviews?.() || [] : [];
    const reviewIds = new Set(reviews.map(row=>text(row.commissionId)).filter(Boolean));
    const reviewedProjects = new Set(reviews.map(row=>text(row.projectId)).filter(Boolean));
    const duplicateWork = current ? store.dailyAttendanceReviews?.() || [] : [];
    const workProjects = new Set(duplicateWork.map(row=>text(row.projectId)).filter(Boolean));
    const workRows = new Set(duplicateWork.map(row=>text(row.attendanceId)).filter(Boolean));
    function bucket(project) {
      const matches = byId.get(text(project.id));
      return buckets.get(project) || (matches?.length === 1 ? buckets.get(matches[0]) : null);
    }
    function rows(key,project) { return (bucket(project)?.sources.get(key) || []).slice(); }
    function summary(project) {
      const group = bucket(project), id = text(project.id);
      const uncertain = key => !group || !id || byId.get(id)?.length !== 1 || group.uncertain.has(key);
      const issues = [];
      const bills = rows('billings',project), attendance = rows('attendance',project);
      const commissions = rows('commissions',project), logs = rows('dailyLogs',project);
      const disputed = new Set(commissions.filter(row => reviewIds.has(text(row.id))).map(row=>text(row.id)));
      const review = reviewedProjects.has(id) || disputed.size > 0;
      const workReview = workProjects.has(id) || attendance.some(row=>workRows.has(text(row.id)));
      const linked = list => new Set(list.filter(row=>row.sourceType==='daily-log' && row.sourceId).map(row=>text(row.sourceId)));
      const workIds = linked(attendance), commissionIds = linked(commissions);
      const billed = uncertain('billings') ? NaN : sum(bills, bill => {
        const financial = billingFinancialForDisplay(bill.id,data);
        if (!financial) return untaxed(bill);
        return financial.valid === false || !Number.isFinite(untaxed(bill)) ? NaN : savedAmount(financial.effective?.untaxed);
      });
      const materialCost = uncertain('materialUsages') ? NaN : sum(rows('materialUsages',project), materialAmount);
      const otherCost = uncertain('projectCosts') ? NaN : sum(rows('projectCosts',project),row=>savedAmount(row.amount));
      const extraLabor = sum(logs.filter(row=>!workIds.has(text(row.id))), row=>Math.max(0,number(store?.dailyWorkAmount?.(row))));
      const extraCommission = sum(logs.filter(row=>!commissionIds.has(text(row.id))), row=>Math.max(0,number(row.commission)));
      const laborReview=(group?.laborReview || []).slice();
      if (laborReview.length) issues.push('人工成本待核對，請查看出勤與抽成來源');
      const laborCost = laborReview.length || review || workReview || ['attendance','commissions','dailyLogs'].some(uncertain) ? NaN :
        sum(attendance,row=>savedAmount(row.amount)) + extraLabor + sum(commissions,row=>savedAmount(row.commission)) + extraCommission;
      const customerDeductions = (group?.deductions || []).map(row=>({...row}));
      const disputedDeductions = (group?.deductionReview || []).slice();
      if (disputedDeductions.length) issues.push('客戶扣款待核對，請比對原收款與請款單');
      const missing = gaps?.size && rows('receivables',project).some(ar=>gaps.has(text(ar.id)));
      if (missing) issues.push('收款明細缺漏，客戶扣款及毛利待核對');
      const customerDeductionCost = missing || disputedDeductions.length ? NaN : store?.projectCustomerDeductions ?
        sum(customerDeductions,row=>row.amount) : number(store?.projectCustomerDeductionCost?.(id,data));
      if (!group || !id || byId.get(id)?.length !== 1) issues.push('案場編號待核對');
      if (group?.uncertain.size) issues.push([...group.uncertain].map(key=>kinds[key]).join('、')+'歸屬待核對');
      if (!uncertain('billings') && !Number.isFinite(billed)) issues.push('請款未稅金額或折讓待核對');
      if (!uncertain('materialUsages') && !Number.isFinite(materialCost)) issues.push('領料金額待核對');
      if (!uncertain('projectCosts') && !Number.isFinite(otherCost)) issues.push('其他成本金額待核對');
      if (review) issues.push('抽成重複或人員不符，待核對');
      if (workReview) issues.push('出勤重複或人員不符，待核對');
      const totalCost = materialCost + laborCost + otherCost + customerDeductionCost;
      const profit = billed - totalCost;
      const margin = !Number.isFinite(profit) ? NaN : billed ? profit / billed * 100 : null;
      return {billed,materialCost,laborCost,otherCost,customerDeductionCost,customerDeductions,laborReview,deductionReview:disputedDeductions,totalCost,profit,margin,
        hasBilling:bills.length>0,profitChecks:group?.checks || [],
        reviewIds:disputed,issues,receivableReview:uncertain('receivables')};
    }
    const view = Object.freeze({rows,summary,deductionReview,laborReview:labor.issues,
      payroll:labor.payroll,laborDisputed:labor.disputed,unassigned:Object.freeze(unassigned),resolve(row){
      const {project,ambiguous} = match(row);
      return {project,ambiguous};
    }});
    if (cacheable) costSnapshots.set(data,{view,allowances:window.KusheBillingAllowance,banks:window.KusheBanks});
    return view;
  }
  // Aggregate every project before applying the dashboard limit or list filters.
  function profitTotals(rows,unassigned,deductionReview=[],laborReview=[]) {
    const unresolved = laborReview.length>0 || deductionReview.length>0 || unassigned.some(row=>row.affectsProfit!==false);
    const total = key => rows.reduce((n,row)=>n+row[key],0);
    const billed = total('billed'), totalCost = laborReview.length || deductionReview.length ? NaN : total('totalCost');
    const profit = unresolved ? NaN : total('profit');
    return {billed,totalCost,profit,unresolved,deductionReview,laborReview,hasBilling:rows.some(row=>row.hasBilling),
      margin:!Number.isFinite(profit)?NaN:billed?profit/billed*100:null,
      reviewCount:rows.filter(row=>row.profitChecks?.length).length};
  }
  const twd = new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0});
  const projectMoney = value => Number.isFinite(value) ? twd.format(value) : '待核對';
  function marginLabel(row) {
    if (row.margin===null) return row.hasBilling ? '未稅請款為零' : '尚未請款';
    return Number.isFinite(row.margin) ? row.margin.toFixed(1)+'%' : '待核對';
  }
  function profitBadge(row) {
    const notices=[];
    if (row.laborReview?.length) notices.push('人工成本待核對');
    if (row.deductionReview?.length) notices.push('客戶扣款待核對');
    if (row.profitChecks?.length) notices.push((Number.isFinite(row.profit)?'暫估 · ':'')+'外包待核對');
    return notices.map(label=>`<span data-profit-review>${label}</span>`).join('');
  }
  function profitStrip(totals) {
    if (!totals) return '';
    const {billed,totalCost,profit,reviewCount} = totals;
    const pending = !Number.isFinite(profit);
    return `<div class="project-profit-total" data-profit-total>
      <div><span>全案場累計毛利</span><strong class="${pending?'':profit<0?'negative':'positive'}">${projectMoney(profit)}</strong>
        ${reviewCount && !pending?'<b>暫估</b>':''}<span>毛利率 ${marginLabel(totals)}</span></div>
      <div>${pending?'請核對案場歸屬、請款與成本明細':`未稅請款 ${projectMoney(billed)} − 總成本 ${projectMoney(totalCost)}`}
        ${reviewCount?`<b>${reviewCount} 個案場外包待核對，請至「客戶／案場」查看</b>`:''}</div>
    </div>${deductionNotice(totals.deductionReview)}${laborNotice(totals.laborReview)}`;
  }
  window.KusheProjectFinance = Object.freeze({prepare:prepareProjectFinance,untaxed,materialAmount,savedAmount,
    profitTotals,projectMoney,marginLabel,profitBadge,profitStrip,deductionNotice,laborNotice,revenueMonth,revenuePeriods,revenueNotice,dateNotice,dateLabel});
  const isPayrollPaid = (row) => /已付款|已付|paid/i.test(text(row.status)) || Boolean(row.payDate && row.paymentTransactionId);
  const payrollPaidAmount = (data,row) => { const history=(data.salaryPayments||[]).filter((payment)=>text(payment.payrollId)===text(row.id)); return history.length?Math.min(number(row.total),sum(history,(payment)=>payment.amount)):isPayrollPaid(row)?number(row.total):0; };
  const collectionTx = (row) => /receipt|receivable/i.test(text(row.sourceType)) || /應收|收款/i.test(`${row.category || ''}${row.note || ''}`);
  const incomeTx = (row) => /收入|入帳|income/i.test(text(row.type));
  const expenseTx = (row) => /支出|付款|expense/i.test(text(row.type));
  const entityName = (map, id, fallback) => text(map.get(id)?.name || fallback) || '—';

  function selectedMonth() { return $('#dashboardMonth')?.value || businessMonth(); }
  function relationMaps(data) {
    return {
      projects: new Map(data.projects.map((row) => [text(row.id), row])),
      customers: new Map(data.customers.map((row) => [text(row.id), row])),
      vendors: new Map(data.vendors.map((row) => [text(row.id), row])),
      employees: new Map(data.employees.map((row) => [text(row.id), row]))
    };
  }
  // Accounting days are calendar dates. A prefix, timestamp or coerced value
  // cannot establish a reporting period. Never repair a source row here.
  function revenueMonth(value) {
    if (typeof value!=='string' || !/^(?!00)\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const [year,month,day]=value.split('-').map(Number);
    const iso=new Date(Date.UTC(year,month-1,day)).toISOString();
    return iso.slice(0,10)===value ? value.slice(0,7) : '';
  }
  // A stored day and the first seven characters used by legacy filters answer
  // different questions. Keep the latter only to explain the existing figures.
  function dateLabel(value) {
    if (value == null || typeof value==='string' && !value.trim()) return '日期空白';
    return typeof value==='string' ? '「'+value+'」' : '日期格式異常';
  }
  function dateNotice(kind, data, month, matches) {
    const labels={payroll:'薪資來源',workforce:'出勤與抽成',material:'領料',invoice:'已開發票'};
    if (!Object.hasOwn(labels,kind)) return '';
    const entries=[];
    let unknown=0;
    const source=kind==='material'?'materials':kind==='invoice'?'invoices':'commissions';
    const restricted=window.KusheAuthGate?.canView?.(source)!==true;
    const nameIndex=key=>new Map((data[key]||[]).map(r=>[text(r.id),r.name]));
    let employees, projects, materials;
    function add(row, label, amount, {date=row.date, reason='', related=[], attendance=false}={}) {
      if (!reason && revenueMonth(date)) return;
      const prefix=String(date||'').slice(0,7);
      const original=/^(?!00)\d{4}-(0[1-9]|1[0-2])$/.test(prefix) ? prefix : '';
      if (month && original && original!==month && !related.includes(month)) return;
      if (matches && !matches(row,attendance)) return;
      if (!original) unknown++;
      if (restricted) { entries.push(''); return; }
      const details=[label];
      if (kind==='invoice') {
        details.push(row.invoiceNumber || row.sourceNo || row.id || '缺少單號');
      } else {
        projects ??= nameIndex('projects');
        details.push(projects.get(text(row.project||row.projectId)) || row.projectName);
        if (kind==='material') {
          materials ??= nameIndex('materials');
          details.push(materials.get(text(row.material)) || row.materialName);
        } else {
          employees ??= nameIndex('employees');
          details.push(employees.get(text(row.employee||row.employeeId)) || row.employeeName);
        }
        details.push(row.sourceNo || row.id || '缺少單號');
      }
      const day=dateLabel(date);
      const problem=typeof date!=='string'||!date.trim() ? day :
        day+(/^\d{4}-\d{2}-\d{2}$/.test(date)?'（日期不存在）':'（格式不符）');
      details.push(reason || problem, amount(),
        original?'原篩選月份 '+original:'無法確認月份');
      entries.push('<li>'+details.filter(Boolean).map(escapeHtml).join(' · ')+'</li>');
    }
    if (kind==='invoice') {
      for (const row of data.invoices || []) {
        if (row.status!=='issued') continue;
        const issue=row.dateReview;
        add(row,row.invoiceType==='input'?'進項':'銷項',
          ()=>'稅額 '+money(savedAmount(row.taxAmount))+'、含稅 '+money(savedAmount(row.grossAmount)),
          {date:row.invoiceDate,reason:issue?.reason,related:issue?.months});
      }
    } else if (kind==='material') {
      for (const row of data.materialUsages || []) add(row,'領料',()=>money(materialAmount(row)));
    } else {
      for (const row of data.attendance || []) {
        add(row,'出勤',()=>money(savedAmount(row.amount))+(number(row.fuel)>0?'、油費 '+money(savedAmount(row.fuel)):''),{attendance:true});
      }
      for (const row of data.commissions || []) {
        const paidSource=row.status==='已列入薪資';
        if (kind==='payroll' && !paidSource) continue;
        add(row,paidSource?'抽成':'抽成（未列薪）',()=>money(savedAmount(row.commission)));
      }
    }
    if (!entries.length) return '';
    const scope=month?month+' 相關原單'+(unknown?'及無法判月的紀錄':''):'全部月份';
    const note=restricted?'請由有權限的人員核對原單。':'原篩選月份僅供追查，請依原單確認日期。';
    return `<details data-date-review="${kind}">
      <summary>${labels[kind]}日期待核對 · ${entries.length} 筆${unknown?'（'+unknown+' 筆無法判月）':''}</summary>
      <p>${escapeHtml(scope)}。金額仍按原規則顯示。${note}</p>
      ${restricted?'':'<ol>'+entries.join('')+'</ol>'}
    </details>`;
  }
  function revenuePeriods(data) {
    const months=new Map(), review=[];
    function add(row,kind) {
      const month=revenueMonth(row.date);
      if (!month) {
        review.push({row,kind});
        return;
      }
      if (!months.has(month)) months.set(month,{billings:[],adjustments:[]});
      months.get(month)[kind].push(row);
    }
    for (const row of data.billings || []) add(row,'billings');
    for (const row of window.KuSheERPStore?.allowanceAccountingRows?.(data) || []) add(row,'adjustments');
    const rows=month=>months.get(month) || {billings:[],adjustments:[]};
    function total(month,read=untaxed) {
      const {billings,adjustments}=rows(month);
      return sum(billings,read) + sum(adjustments,row=>row.untaxed);
    }
    return {rows,total,review};
  }
  function revenueNotice(review) {
    if (!review?.length) return '';
    const item=({row,kind})=>{
      const bill=kind==='billings';
      const label=bill?'請款':row.eventType==='reverse'?'折讓撤銷':'折讓';
      const ref=(bill?row.number:row.billingNo) || row.id || '未提供單號';
      const day=typeof row.date==='string' && row.date.trim() ? '「'+row.date+'」' :
        row.date==null || typeof row.date==='string' ? '日期空白' : '日期格式異常';
      return `<li>${label} ${escapeHtml(ref)} · <span>${escapeHtml(day)}</span></li>`;
    };
    return `<details data-revenue-review>
      <summary>營業額日期待核對 · ${review.length} 筆</summary>
      <p>以下明細未計入月、季、年營業額。案場累計仍依原請款及已核定的折讓與撤銷計算。</p>
      <ol>${review.slice(0,5).map(item).join('')}</ol>
      ${review.length>5?`<details><summary>另有 ${review.length-5} 筆</summary><ol start="6">${review.slice(5).map(item).join('')}</ol></details>`:''}
    </details>`;
  }

  function collectionTransaction(data, receipt, retention = false) {
    const transactions = Array.isArray(data.bankTransactions) ? data.bankTransactions : [];
    const transactionId = text(receipt?.bankTransactionId);
    const receiptId = text(receipt?.retentionReceiptId || receipt?.receiptId || receipt?.id);
    const explicit = transactionId ? transactions.filter((row) => text(row.id) === transactionId) : [];
    if (explicit.length === 1) return explicit[0];
    const sourceTypes = retention ? ['retention_receipt'] : ['receipt', 'receivable_receipt'];
    const linked = receiptId ? transactions.filter((row) => {
      const sourceType = text(row.sourceType).toLowerCase();
      return (sourceTypes.includes(sourceType) && text(row.sourceId) === receiptId)
        || (retention && text(row.retentionReceiptId) === receiptId)
        || (!retention && text(row.receiptId) === receiptId);
    }) : [];
    return linked.length === 1 ? linked[0] : null;
  }
  function actualCollectionMonth(data, receipt, retention = false) {
    const transaction = collectionTransaction(data, receipt, retention);
    const transactionMonth = monthOf(transaction);
    return /^\d{4}-\d{2}$/.test(transactionMonth) ? transactionMonth : monthOf(receipt);
  }
  function collectionIdentityKeys(data, receipt, retention = false) {
    const keys = new Set();
    const addRecordKey = (value) => { const id = text(value); if (id) keys.add(`record:${id}`); };
    const addTransactionKey = (value) => { const id = text(value); if (id) keys.add(`transaction:${id}`); };
    addRecordKey(receipt?.id);
    addRecordKey(receipt?.receiptId);
    addRecordKey(receipt?.retentionReceiptId);
    if (['receipt', 'receivable_receipt', 'retention_receipt'].includes(text(receipt?.sourceType).toLowerCase())) addRecordKey(receipt?.sourceId);
    addTransactionKey(receipt?.bankTransactionId);
    const transaction = collectionTransaction(data, receipt, retention);
    if (transaction) {
      addTransactionKey(transaction.id);
      if (['receipt', 'receivable_receipt', 'retention_receipt'].includes(text(transaction.sourceType).toLowerCase())) addRecordKey(transaction.sourceId);
      addRecordKey(transaction.receiptId);
      addRecordKey(transaction.retentionReceiptId);
    }
    return keys;
  }
  function verifiedLegacyReceivablePrincipalForMonth(data, month, onVerified) {
    const receivables = Array.isArray(data.receivables) ? data.receivables : [];
    const receipts = Array.isArray(data.receipts) ? data.receipts : [];
    const retentionReceipts = Array.isArray(data.retentionReceipts) ? data.retentionReceipts : [];
    const transactions = Array.isArray(data.bankTransactions) ? data.bankTransactions : [];
    const receiptIds = new Set(receipts.flatMap((row) => [text(row.id), text(row.receiptId)]).filter(Boolean));
    const receiptTransactionIds = new Set(receipts.map((row) => text(row.bankTransactionId)).filter(Boolean));
    const retentionIds = new Set(retentionReceipts.flatMap((row) => [text(row.id), text(row.retentionReceiptId)]).filter(Boolean));
    const retentionTransactionIds = new Set(retentionReceipts.map((row) => text(row.bankTransactionId)).filter(Boolean));
    const usedTransactionIds = new Set();
    const isModernReceiptTransaction = (row) => receiptTransactionIds.has(text(row.id))
      || receiptIds.has(text(row.receiptId))
      || receiptIds.has(text(row.sourceId)) && ['receipt', 'receivable_receipt'].includes(text(row.sourceType).toLowerCase());
    const isRetentionTransaction = (row) => retentionTransactionIds.has(text(row.id))
      || retentionIds.has(text(row.retentionReceiptId))
      || retentionIds.has(text(row.sourceId))
      || text(row.sourceType).toLowerCase() === 'retention_receipt'
      || /保留款/.test(`${row.category || ''} ${row.description || ''} ${row.note || ''}`);
    const isReceivableIncome = (row) => {
      const direction = text(row.direction).toLowerCase();
      const type = text(row.type).toLowerCase();
      const sourceType = text(row.sourceType).toLowerCase();
      const semantic = `${sourceType} ${row.category || ''} ${row.description || ''} ${row.note || ''}`;
      if (direction && direction !== 'in' || /expense|支出|付款/.test(type)) return false;
      if (!direction && !['income', '收入', '收款', '入帳'].some((value) => type.includes(value))) return false;
      if (/payable|salary|payroll|manual|應付|薪資|廠商付款/i.test(semantic)) return false;
      return /receivable|receipt|應收|收款|入帳/i.test(semantic);
    };
    const principalMatches = (row, principal) => {
      const fee = Math.max(0, number(row.fee));
      const values = [row.receiptAmount, row.amount, row.actualCredit, row.netAmount]
        .filter((value) => value !== undefined && value !== null && value !== '')
        .map(number);
      return values.some((value) => value === principal || row.feePayer === 'company' && value + fee === principal);
    };
    const eligible = (row, receivable, principal) => {
      const id = text(receivable.id);
      const sourceType = text(row.sourceType).toLowerCase();
      if (!text(row.id) || isModernReceiptTransaction(row) || isRetentionTransaction(row) || !isReceivableIncome(row) || !principalMatches(row, principal)) return false;
      if (row.receivableId && text(row.receivableId) !== id) return false;
      if (sourceType === 'receivable' && row.sourceId && text(row.sourceId) !== id) return false;
      return true;
    };
    return receivables.reduce((total, receivable) => {
      const principal = number(receivable.legacyReceived);
      const id = text(receivable.id);
      if (principal <= 0 || !id) return total;
      let candidates = transactions.filter((row) => eligible(row, receivable, principal)
        && (text(row.receivableId) === id || text(row.sourceType).toLowerCase() === 'receivable' && text(row.sourceId) === id));
      if (candidates.length > 1) return total;
      if (candidates.length === 0) {
        const sourceNo = text(receivable.sourceNo);
        if (!sourceNo || receivables.filter((row) => text(row.sourceNo) === sourceNo).length !== 1) return total;
        candidates = transactions.filter((row) => eligible(row, receivable, principal) && text(row.sourceNo) === sourceNo);
      }
      if (candidates.length !== 1) return total;
      const transaction = candidates[0];
      const transactionId = text(transaction.id);
      if (usedTransactionIds.has(transactionId) || monthOf(transaction) !== month) return total;
      usedTransactionIds.add(transactionId);
      onVerified?.(receivable, principal);
      return total + principal;
    }, 0);
  }
  // Attribute only principal already accepted by the existing month and identity checks.
  // An unresolved link must not be counted as an earlier bill by subtraction.
  function principalPeriod(data, month) {
    const byId = new Map(), byBilling = new Map();
    function index(map, key, row) {
      if (key) map.set(key, map.has(key) ? null : row);
    }
    for (const row of data.receivables) {
      index(byId, text(row.id), row);
      index(byBilling, text(row.billingId), row);
    }
    return (id, billingId) => {
      const row = id ? byId.get(id) : byBilling.get(billingId);
      if (!row || (billingId && byBilling.get(billingId) !== row)) return 'review';
      const date = businessDateValue(row.date);
      const parsed = new Date(date);
      if (!date || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return 'review';
      const period = date.slice(0, 7);
      return period === month ? 'current' : period < month ? 'prior' : 'review';
    };
  }
  function collectionPrincipalForMonth(data, month, sources) {
    const period = sources && principalPeriod(data, month);
    const usedKeys = new Set();
    const addPrincipal = (receipt, retention = false) => {
      if (actualCollectionMonth(data, receipt, retention) !== month) return 0;
      const keys = collectionIdentityKeys(data, receipt, retention);
      if ([...keys].some((key) => usedKeys.has(key))) return 0;
      keys.forEach((key) => usedKeys.add(key));
      const amount = number(receipt.amount);
      if (sources) {
        const bucket = retention ? 'retention' : period(text(receipt.receivableId), text(receipt.billingId));
        sources[bucket] += amount;
      }
      return amount;
    };
    const receiptPrincipal = (Array.isArray(data.receipts) ? data.receipts : []).reduce((total, row) => total + addPrincipal(row), 0);
    const retentionPrincipal = (Array.isArray(data.retentionReceipts) ? data.retentionReceipts : []).reduce((total, row) => total + addPrincipal(row, true), 0);
    const legacy = verifiedLegacyReceivablePrincipalForMonth(data, month, (row, amount) => {
      if (sources) sources[period(text(row.id), text(row.billingId))] += amount;
    });
    return receiptPrincipal + retentionPrincipal + legacy;
  }
  function monthCollections(data, month) {
    const receipts = data.receipts.filter((row) => inMonth(row, month));
    // In a month without bank rows, never infer a deposit from an employee's
    // custody date. The actual handover belongs to its own transaction month.
    if (receipts.length) return sum(receipts.filter(row => row.collectionType !== 'employee_cash'
      && actualCollectionMonth(data, row) === month), row => row.netAmount ?? row.amount);
    const transactions = data.bankTransactions.filter((row) => inMonth(row, month) && incomeTx(row) && collectionTx(row));
    if (transactions.length) return sum(transactions, (row) => row.amount);
    // An AR settlement can contain deductions, fees or several instalments.
    // A summary by itself never establishes a deposit.
    return 0;
  }
  function dashboardPayrollGroups(data, reviewMonth) {
    const store=window.KuSheERPStore;
    return typeof store?.monthlyPayrollGroups==='function'&&store.getState?.()===data?store.monthlyPayrollGroups(reviewMonth):null;
  }
  function paidPayrollFallback(data, month, countedSalary) {
    const grouped=dashboardPayrollGroups(data),payments=data.salaryPayments||[],transactions=data.bankTransactions||[],seen=new Set();
    if(!grouped)return sum((data.payroll||[]).filter(row=>row.month===month&&isPayrollPaid(row)),row=>row.total);
    let total=0;
    const add=payment=>{
      const transactionId=text(payment.bankTransactionId),paymentId=text(payment.id),matches=transactions.filter(row=>transactionId&&text(row.id)===transactionId||text(row.sourceType)==='salary_payment'&&paymentId&&(text(row.sourceId)===paymentId||text(row.salaryPaymentId)===paymentId));
      if(matches.length>1)return;
      const transaction=matches[0],resolvedTransactionId=text(transaction?.id)||transactionId,key=resolvedTransactionId?'bank:'+resolvedTransactionId:paymentId?'payment:'+paymentId:payment;
      if(seen.has(key))return;seen.add(key);
      if(transaction&&!expenseTx(transaction)&&text(transaction.direction)!=='out')return;
      const date=businessDateValue(transaction?.date)||businessDateValue(payment.date);
      if(!date||date.slice(0,7)!==month)return;
      const debit=transaction?number(transaction.actualDebit??transaction.amount):payment.actualDebit!==undefined&&payment.actualDebit!==null&&payment.actualDebit!==''?number(payment.actualDebit):number(payment.amount)+(payment.feePayer==='company'?Math.max(0,number(payment.fee)):0);
      total+=Math.max(0,debit);
      if(debit>0&&paymentId&&payment.payrollId)countedSalary.push(payment);
    };
    grouped.forEach(group=>{
      const records=group.records||[],ids=new Set((group.recordIds||records.map(row=>row.id)).map(text)),recordBankIds=new Set(records.map(row=>text(row.paymentTransactionId)).filter(Boolean));
      const linked=payments.filter(row=>ids.has(text(row.payrollId))||!text(row.payrollId)&&text(row.employee||row.employeeId)===text(group.employeeId)&&monthOf(row,['month','date'])===text(group.month));
      const linkedIds=new Set(linked.map(row=>text(row.id))),linkedBankIds=new Set(linked.map(row=>text(row.bankTransactionId)).filter(Boolean));
      const bankEvidence=transactions.filter(row=>recordBankIds.has(text(row.id))||linkedBankIds.has(text(row.id))||ids.has(text(row.payrollId))||text(row.sourceType)==='payroll'&&ids.has(text(row.sourceId))||text(row.sourceType)==='salary_payment'&&(linkedIds.has(text(row.sourceId))||linkedIds.has(text(row.salaryPaymentId))));
      const history=Array.isArray(group.history)?group.history:[];
      history.forEach(add);
      // A dated payment belongs to its payment month, never to the wage month.
      // Unknown dated/linked evidence must not be replaced with a salary total.
      if(history.length||linked.length||bankEvidence.length||group.missingProjectSettlementIds?.length||records.some(row=>row.payDate||row.paidAt||row.paymentTransactionId))return;
      if(text(group.month)!==month)return;
      const legacy=records.filter(isPayrollPaid);
      total+=Math.max(0,...legacy.map(row=>number(row.total)));
    });
    return total;
  }
  // Reconcile each transfer once, regardless of how many wage months it covers.
  // A missing transfer cannot be replaced by a payroll summary or other activity.
  function reviewPayrollCash(data, byId, report, unavailable) {
    const verify = window.KuSheERPStore?.payrollTransferIssue;
    const linkedDebits = new Set(), payrollRefs = new Map();
    for (const row of data.payroll || []) {
      const ref = text(row.paymentTransactionId);
      if (ref && row.payDate) payrollRefs.set(ref, row.payDate);
    }
    function inspect(rows, kind, label, sourceType, alias, version) {
      const bySource = new Map(), candidates = new Set(), matched = new Set();
      for (const tx of data.bankTransactions) {
        const typed = text(tx.sourceType) === sourceType;
        if (!typed && !text(tx[alias])) continue;
        candidates.add(tx);
        const keys = new Set([typed && tx.sourceId, tx[alias]].filter(Boolean).map(text));
        for (const key of keys) {
          if (!bySource.has(key)) bySource.set(key, []);
          bySource.get(key).push(tx);
        }
      }
      for (const row of rows || []) {
        const id = text(row.id), ref = text(row.bankTransactionId);
        const linked = new Set(id ? bySource.get(id) : []);
        if (ref) {
          linkedDebits.add(ref);
          for (const tx of byId.get(ref) || []) linked.add(tx);
        }
        for (const tx of linked) matched.add(tx);
        const modern = Number(row[version]) === 2;
        // Historical wages without a bank reference retain their original fallback.
        if (!modern && !ref && !linked.size) continue;
        const [tx] = linked;
        const reason = linked.size !== 1 || byId.get(text(tx.id))?.length !== 1
          ? '找不到唯一的銀行扣款流水'
          : modern ? (verify ? verify(row, tx, kind) : unavailable) : '';
        if (reason) {
          // Use only the matching bank reference if both dates are missing.
          const date = businessDateValue(row.date) ||
            (![...linked].some(item => businessDateValue(item.date)) && payrollRefs.get(ref)) || '';
          report(null, {date, sourceNo:label + ' ' + (id || ref)}, [...linked], reason, true);
        }
      }
      for (const tx of candidates) {
        if (matched.has(tx)) continue;
        // Old salary debits could point directly to a payroll row.
        if (kind === 'salary' && !text(tx[alias]) && (data.payroll || []).some(row =>
          text(row.id) && text(row.id) === text(tx.sourceId))) continue;
        const date = businessDateValue(tx.date) || payrollRefs.get(text(tx.id));
        report(null, {date, sourceNo:label + ' ' + text(tx.id)}, [], '銀行流水找不到對應的付款明細', true);
      }
    }
    inspect(data.salaryPayments, 'salary', '薪資付款', 'salary_payment', 'salaryPaymentId', 'paymentAllocationVersion');
    inspect(data.commissionSettlements, 'commission', '案場抽成', 'project_commission_settlement', 'commissionSettlementId', 'allocationVersion');
    for (const [ref,date] of payrollRefs) {
      if (!linkedDebits.has(ref) && !byId.has(ref))
        report(null, {date, sourceNo:'薪資扣款 ' + ref}, [], '薪資指定的銀行流水缺漏', true);
    }
  }
  // Check the whole snapshot once. Filtering to the selected month first hides
  // missing debits when other activity exists, and hides cross-month conflicts.
  function cashEvidence(data, credits) {
    const issues = new Map(), detailed = new Set(), claimed = new Set();
    const apById = new Map(data.payables.map(ap => [text(ap.id), ap]));
    const byId = new Map();
    for (const tx of data.bankTransactions) {
      const id = text(tx.id);
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(tx);
    }
    function report(ap, row, linked, reason, payroll = false) {
      const ref = text(ap?.payableNo || ap?.sourceNo || row.sourceNo || row.payableId || row.id) || '付款單號不明';
      // A missing first payment date must not taint the last installment's month.
      const dates = [row.date, ...linked.map(tx => tx.date)].map(businessDateValue).filter(Boolean);
      const date = dates[0] || text(ap?.payDate || ap?.date);
      const months = new Set((dates.length ? dates : [date]).map(d => d.slice(0, 7)));
      for (const key of months) {
        if (!key) continue;
        if (!issues.has(key)) issues.set(key, []);
        issues.get(key).push({ref, date, reason, payroll, payableId:text(ap?.id || row.payableId)});
      }
    }
    const attribution = window.KushePayables?.paymentAttribution?.(data);
    const verify = window.KusheBanks?.payableDebitIssue;
    const unavailable = '核對功能未載入，請重新整理頁面';
    reviewPayrollCash(data, byId, report, unavailable);
    if (credits) {
      for (const item of credits.issues) for (const month of item.months) {
        if (!issues.has(month)) issues.set(month, []);
        issues.get(month).push(item);
      }
      // Source-specific checks already account for a linked faulty credit.
      // Standalone postings still need a cash-flow hold for a known period.
      for (const item of credits.postingIssues || []) {
        if (!item.month || issues.has(item.month)) continue;
        issues.set(item.month,[{ref:item.sourceNo || item.id,reason:item.reason,periodOnly:true}]);
      }
    } else {
      // A failed module load must not silently substitute modern receipts for deposits.
      for (const row of [...(data.receipts || []), ...(data.retentionReceipts || [])]) {
        if (!row.requestFingerprint || row.handoverStatus === 'pending' || !number(row.amount)) continue;
        const date = row.handedOverAt || row.date, key = monthOf({date});
        if (!issues.has(key)) issues.set(key, []);
        issues.get(key).push({date,ref:'收款 '+text(row.id),reason:unavailable,receipt:true});
      }
    }
    for (const [id, truth] of attribution?.historical || []) {
      detailed.add(id);
      claimed.add(truth.bankTransaction);
    }
    for (const [item, reason] of attribution?.pending || []) {
      if (item.truth) {
        detailed.add(item.payableId);
        claimed.add(item.truth.bankTransaction);
        report(apById.get(item.payableId), item, [], reason);
      }
    }
    const legacyRefs = new Map(), principal = new Map();
    for (const payment of data.payments || []) {
      const id = text(payment.payableId), ap = apById.get(id);
      if (/payroll|salary/i.test(ap?.sourceType || '')) continue;
      if (payment.legacy === true || /^legacy-/i.test(text(payment.id))) {
        legacyRefs.set(id, payment);
        continue;
      }
      detailed.add(id);
      principal.set(id, (principal.get(id) || 0) + number(payment.amount));
      const linked = [...(attribution?.debits.get(payment) || [])];
      for (const tx of linked) claimed.add(tx);
      const reason = !attribution || !verify ? unavailable : attribution.pending.get(payment) ||
        (linked.length !== 1 ? '找不到唯一的銀行扣款流水' : verify(data, payment, linked[0]));
      if (reason) report(ap, payment, linked, reason);
    }
    // A legacy AP without any bank reference may still use the original
    // summary fallback. Never subtract a linked debit again on the header date.
    function checkLegacy(ap, legacy, linked, refCount = 1) {
      const id = text(ap.id);
      detailed.add(id);
      const row = legacy || {date:ap.payDate || ap.date, id};
      const source = {...(legacy || {bankId:ap.bankId}), payableId:id, legacy:true, date:''};
      const reason = refCount !== 1 || linked.length !== 1 || claimed.has(linked[0])
        ? '歷史付款指定的銀行流水缺漏或重複'
        : verify ? verify(data, source, linked[0]) : unavailable;
      for (const tx of linked) claimed.add(tx);
      if (reason) report(ap, row, linked, reason);
    }
    for (const ap of data.payables) {
      const id = text(ap.id);
      if (attribution?.historical.has(id) || /payroll|salary/i.test(ap.sourceType || '') || !paidAP(ap)) continue;
      const legacy = legacyRefs.get(id);
      if (principal.has(id) && !legacy) continue;
      const refs = new Set([legacy?.bankTransactionId, ap.paymentTransactionId, ap.bankTransactionId].map(text).filter(Boolean));
      if (!refs.size) continue;
      const linked = [...refs].flatMap(ref => byId.get(ref) || []);
      checkLegacy(ap, legacy, linked, refs.size);
    }
    for (const tx of data.bankTransactions) {
      if (claimed.has(tx)) continue;
      const type = text(tx.sourceType);
      const id = text(tx.sourceId);
      if (type === 'payable' && apById.has(id)) {
        checkLegacy(apById.get(id), legacyRefs.get(id), [tx]);
      } else if (['payable','payable_payment','payable-payment'].includes(type) ||
                 (!type && text(tx.paymentId)) || (type === 'payment' && (text(tx.paymentId) || text(tx.payableId)))) {
        report(apById.get(text(tx.payableId)), tx, [], '銀行流水找不到對應的付款明細');
      }
    }
    // When both records disappear the AP header can disprove completeness.
    // It cannot supply a debit amount or replace the missing installment.
    for (const [id, total] of principal) {
      const ap = apById.get(id);
      if (!ap?.payDate || legacyRefs.has(id) || paidAP(ap) <= total) continue;
      if (!issues.get(monthOf(ap, ['payDate']))?.some(item => item.payableId === id))
        report(ap, {date:ap.payDate, id}, [], '累計已付金額高於付款明細合計，請核對付款紀錄');
    }
    // A dated bank entry can outlive its source. Do not infer a current
    // cash flow from a future credit/debit, including older payroll links.
    const today = window.KuSheERPStore?.businessDate?.() || businessDate();
    for (const tx of data.bankTransactions) {
      const date = businessDateValue(tx.date), key = date.slice(0,7);
      if (date <= today || issues.has(key)) continue;
      issues.set(key, [{date, ref:text(tx.sourceNo || tx.id), reason:'銀行流水日期晚於今天，請核對實際收付日期。'}]);
    }
    return {issues, detailed, paymentDates:attribution?.dateIssues};
  }
  function monthCash(data, month, evidence) {
    if (evidence.issues.has(month)) return NaN;
    const rows = data.bankTransactions.filter((row) => inMonth(row, month));
    if (rows.length) return sum(rows, row => {
      const direction = text(row.direction).toLowerCase();
      const label = text(row.type) + ' ' + text(row.category);
      const type = text(row.type).toLowerCase();
      const flow = ['in','income'].includes(direction) ? 1 : ['out','expense'].includes(direction) ? -1
        : ['in','income','收入'].includes(type) ? 1 : ['out','expense','支出'].includes(type) ? -1
        : /收入|收款|入帳|收回|income/i.test(label) ? 1 : /支出|付款|薪資|expense/i.test(label) ? -1 : 0;
      return flow * number(row.amount ?? row.actualCredit ?? row.actualDebit);
    });
    const countedSalary = [];
    const paidPayroll = paidPayrollFallback(data, month, countedSalary);
    // Some old payroll records also created an AP summary. Deduplicate only a
    // unique, reciprocal link to a salary payment already counted this month.
    const mirrorsSalary = ap => {
      if(!/payroll|salary/i.test(ap.sourceType||'')||!ap.id||!ap.sourceId||!ap.payDate)return false;
      const wages=(data.payroll||[]).filter(row=>row.id===ap.sourceId);
      const paid=countedSalary.filter(row=>row.payrollId===ap.sourceId);
      return wages.length===1&&wages[0].payableId===ap.id&&paid.length===1
        &&data.payables.filter(row=>row.id===ap.id).length===1
        &&paid[0].date===ap.payDate&&number(paid[0].amount)===paidAP(ap)
        &&!(data.payments||[]).some(row=>row.payableId===ap.id&&row.legacy!==true);
    };
    const paidPayables = sum(data.payables.filter((row) => inMonth(row, month, ['payDate', 'date'])
      && !evidence.detailed.has(text(row.id)) && paidAP(row) > 0 && !mirrorsSalary(row)), paidAP);
    return monthCollections(data, month) - paidPayables - paidPayroll;
  }
  function bankTotal(data) { return sum(data.banks, (row) => text(row.balance) ? number(row.balance) : number(row.openingBalance) + number(row.income) - number(row.expense)); }
  function delta(current, previous) {
    if(!Number.isFinite(current)||!Number.isFinite(previous))return {text:'待核對',className:'neutral'};
    if (!previous) return { text: '—', className: 'neutral' };
    const rate = (current - previous) / Math.abs(previous) * 100;
    return { text: `${rate >= 0 ? '↑' : '↓'} ${Math.abs(rate).toFixed(1)}%`, className: rate >= 0 ? 'positive' : 'negative' };
  }
  function unbilledWorkSummary(data) {
    const reader = window.KuSheERPStore?.unbilledWork;
    if (typeof reader === 'function') {
      // Use the same snapshot as every other dashboard figure. The shared
      // reader includes confirmed contract balances and deduplicated work.
      const rows = reader({}, data);
      return {count: rows.length, amount: sum(rows, (row) => row.amount)};
    }
    // Retain the existing read-only legacy path when Store is unavailable.
    const groups=new Map();
    (data.dailyLogs||[]).forEach((log)=>{const key=log.groupId||log.id;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(log)});
    const projects=new Set();let amount=0;
    groups.forEach((logs)=>{const first=logs[0]||{},seen=new Set();(first.items||[]).forEach((item,index)=>{const key=item.workItemId||`${first.groupId||first.id}:${index}`;if(seen.has(key))return;seen.add(key);const billable=item.billable!==false&&first.billable!==false&&!first.noInvoice,status=item.billingStatus||first.billingStatus||(first.billingId?'已請款':'未請款');if(!billable||status!=='未請款'||item.billingId||first.billingId)return;projects.add(first.project||first.projectName||key);amount+=number(item.untaxedSubtotal)||number(item.qty)*number(item.price)})});
    return {count:projects.size,amount};
  }

  function derive(data, month) {
    const financialReceivables = data.receivables.map(row=>{const financial=receivableFinancialForDisplay(row.id,data);return financial?.valid===false?{...row,amount:NaN,financial}:financial?{...row,amount:financial.effective.receivable,received:financial.settlement.received,financial}:row});
    const effectiveBilling = row => billingFinancialForDisplay(row.id,data);
    const maps = relationMaps(data);
    const prev = previousMonth(month);
    const periods = revenuePeriods(data);
    const verifiedRevenue = periods.total(month);
    const revenue = Number.isFinite(verifiedRevenue) ? verifiedRevenue : periods.total(month, provisionalBilling);
    const principalSources = { current: 0, prior: 0, retention: 0, review: 0 };
    const credits = window.KusheBanks?.receiptReview?.(data);
    const gaps = Array.from(credits?.gaps?.values() || []);
    const invalidPrincipalMonths = new Set();
    for (const entry of credits?.byRow?.values() || []) {
      if (entry.invalidPrincipalDate)
        for (const key of entry.issue?.months || []) invalidPrincipalMonths.add(key);
    }
    const missingIn = period => invalidPrincipalMonths.has(period) || gaps.some(item=>item.months.includes(period));
    const principal = collectionPrincipalForMonth(data, month, principalSources);
    const collected = missingIn(month) ? NaN : principal;
    if (missingIn(month)) principalSources.review = NaN;
    const revenueBasis = Number.isFinite(verifiedRevenue) ? '未稅' : '稅額待核對';
    const openAR = financialReceivables.filter((row) => row.financial?.valid===false||arAmount(row) > paidAR(row));
    const openAP = data.payables.filter((row) => !/payroll|salary/i.test(row.sourceType || '') && apAmount(row) > paidAP(row));
    const outstandingAR = sum(openAR, (row) => Math.max(0, arAmount(row) - paidAR(row)));
    const confirmedOpenAP = sum(openAP, (row) => Math.max(0, apAmount(row) - paidAP(row)));
    const monthAR = financialReceivables.filter((row) => inMonth(row, month));
    const structureTotal = sum(monthAR, arAmount);
    const structurePaid = Number.isNaN(structureTotal)?NaN:structureTotal ? Math.min(structureTotal, sum(monthAR, paidAR)) : 0;
    const structureOpen = Math.max(0, structureTotal - structurePaid);
    const allAR = sum(financialReceivables, arAmount);
    const allReceived = sum(financialReceivables, paidAR);

    const finance = prepareProjectFinance(data, credits);
    const receivableView = new Map(data.receivables.map((row,i)=>[row,financialReceivables[i]]));
    const allProjects = data.projects.map(project => {
      const id = text(project.id), ars = finance.rows('receivables',project).map(row=>receivableView.get(row));
      const {billed,materialCost:material,laborCost:labor,otherCost:other,customerDeductionCost:customerDeduction,
        totalCost,profit,margin,hasBilling,profitChecks,deductionReview,laborReview,issues,receivableReview} = finance.summary(project);
      const received = receivableReview ? NaN : sum(ars, paidAR);
      const outstanding = receivableReview ? NaN : sum(ars, row => Math.max(0,arAmount(row)-paidAR(row)));
      const activity = [billed,received,outstanding,totalCost].reduce((n,v)=>n+(Number.isFinite(v)?v:0),0);
      return { needsReview:!Number.isFinite(profit)||!Number.isFinite(outstanding)||profitChecks.length>0,issues,id,hasBilling,profitChecks,deductionReview,laborReview,name:text(project.name)||'—',
        customer:window.KuSheERPStore?.customerDisplayName?.(project,project.customerName||'—',data)??entityName(maps.customers,text(project.customer),project.customerName),
        billed,received,outstanding,material,labor,other,customerDeduction,totalCost,profit,margin,status:text(project.status)||'進行中',activity };
    });
    const totals = profitTotals(allProjects,finance.unassigned,finance.deductionReview,finance.laborReview);
    const projectRows = allProjects.filter(row=>row.needsReview||row.activity>0||row.hasBilling).sort((a,b)=>number(b.billed)-number(a.billed)||b.activity-a.activity);
    const projects = projectRows.slice(0, 6);

    const today = businessDate();
    const overdue = openAR.filter((row) => { const due = businessDateValue(row.dueDate); return due && due < today; });
    const overduePayables = openAP.filter((row) => { const due = businessDateValue(row.dueDate); return due && due < today; });
    const missingInvoices = data.billings.filter((row) => invoiceState(row) === 'invoice_pending');
    const missingInvoiceAmount = sum(missingInvoices, (billing) => {
      const ar = financialReceivables.find((row) => text(row.billingId) === text(billing.id) || text(row.sourceNo) === text(billing.number));
      return ar ? Math.max(0, arAmount(ar) - paidAR(ar)) : number(effectiveBilling(billing)?.effective?.receivable??billing.total??billing.grossTotal);
    });
    // Paid history may retain several rows for one employee/month. Use the Store's
    // source-based view so those snapshots are never added together as new wages.
    const payrollGroups=dashboardPayrollGroups(data, month);
    const {rows:payrollRows,notices:payrollNotices}=finance.payroll(month,payrollGroups || data.payroll);
    const sourceReview = row => row.laborPending || row.commissionReviews?.length || row.attendanceReviews?.length;
    const payrollReview = payrollRows.filter(sourceReview);
    const paymentReview = payrollRows.filter(row => row.paymentReview);
    const duePayroll = payrollRows.filter(row => !sourceReview(row) && !row.paymentReview &&
      (payrollGroups ? number(row.outstanding)>0 : payrollPaidAmount(data,row)<number(row.total)));
    const payrollTotal = payrollReview.length ? NaN : sum(payrollRows, (row) => row.total);
    const payrollPaid = paymentReview.length ? NaN : sum(payrollRows, (row) => payrollGroups?row.paid:payrollPaidAmount(data,row));
    const payrollOpen = payrollReview.length || paymentReview.length ? NaN : payrollGroups?sum(payrollRows,(row)=>Math.max(0,number(row.outstanding))):Math.max(0,payrollTotal-payrollPaid);
    const unbilledWork=unbilledWorkSummary(data);
    const retentionOutstanding=row=>{const f=effectiveBilling(row);return f?.valid===false?NaN:f?.settlement?.retentionOutstanding??Math.max(0,number(row.retention)-number(row.retentionReceived))};
    const retentionBillings=data.billings.filter(row=>retentionOutstanding(row)>0);
    const retentionOpen=sum(retentionBillings,retentionOutstanding);
    const financialIssues=financialReceivables.filter(row=>row.financial?.valid===false);
    const evidence = cashEvidence(data, credits);
    const paymentDateCount = evidence.paymentDates?.size || 0;
    const outstandingAP = paymentDateCount ? NaN : confirmedOpenAP;
    const cashIssues = evidence.issues.get(month) || [];
    const cash = monthCash(data, month, evidence);
    const undated = gaps.filter(item=>!item.months.length).length;
    const attentions = [
      { type:'收款月份待核對', count:undated, amount:NaN, module:'banks', tone:'red', icon:'circle-alert' },
      { type:'淨現金流待核對', count:cashIssues.length, amount:NaN, module:'banks', tone:'red', icon:'circle-alert' },
      ...(finance.unassigned.length ? [{type:'案場歸屬待核對', count:finance.unassigned.length, amount:NaN, module:'projects', tone:'red', icon:'circle-alert'}] : []),
      ...(financialIssues.length?[{type:'折讓／應收待核對',count:financialIssues.length,amount:0,module:'receivables',tone:'red',icon:'circle-alert'}]:[]),
      ...(window.KusheCheques?.attentionItems(data)||[]),
      { type: '待請款施工', count: unbilledWork.count, countLabel: `${unbilledWork.count} 個案場`, amount: unbilledWork.amount, module: 'unbilled-work', tone: 'blue', icon: 'clipboard-list' },
      { type: '逾期應收', count: overdue.length, amount: sum(overdue, (row) => Math.max(0, arAmount(row) - paidAR(row))), module: 'receivables', tone: 'red', icon: 'circle-alert' },
      { type: '待收款', count: openAR.length, amount: outstandingAR, module: 'receivables', tone: 'orange', icon: 'arrow-down-to-line' },
      ...(window.KusheRetentionClaims?.attentionItems(data,today)||[{ type: '保留款待收', count: retentionBillings.length, amount: retentionOpen, module: 'receivables', tone: 'blue', icon: 'shield-check' }]),
      { type:'付款日期待核對', count:paymentDateCount, amount:NaN, module:'payables', tone:'red', icon:'circle-alert' },
      { type: '待付款', count: openAP.length, amount: outstandingAP, module: 'payables', tone: 'orange', icon: 'arrow-up-from-line' },
      { type: '逾期應付', count: overduePayables.length, amount: overduePayables.some(row=>evidence.paymentDates?.has(text(row.id))) ? NaN : sum(overduePayables, (row) => Math.max(0, apAmount(row) - paidAP(row))), module: 'payables', tone: 'red', icon: 'circle-alert' },
      { type: '待開發票', count: missingInvoices.length, amount: missingInvoiceAmount, module: 'invoices', tone: 'blue', icon: 'receipt' },
      ...(payrollReview.length ? [{ type:payrollReview.some(row=>row.laborPending || row.attendanceReviews?.length)?'薪資來源待核對':'薪資抽成待核對', count:payrollReview.length, countLabel:payrollReview.length+' 組員工月份', amount:NaN, module:'payroll', tone:'red', icon:'circle-alert' }] : []),
      ...(paymentReview.length ? [{ type:'薪資付款待核對', count:paymentReview.length, countLabel:paymentReview.length+' 組員工月份', amount:NaN, module:'payroll', tone:'red', icon:'circle-alert' }] : []),
      { type: '薪資待結算', count: duePayroll.length, amount: payrollReview.length || paymentReview.length ? sum(duePayroll,row=>row.outstanding) : payrollOpen, module: 'payroll', tone: 'violet', icon: 'wallet' }
    ].filter((row) => row.count || row.amount);

    return {
      data, month, maps, bank: bankTotal(data), revenue, verifiedRevenue, revenueBasis, revenueReview:periods.review, collected, principalSources, outstandingAR, outstandingAP, paymentDateCount,
      cash, cashIssues,
      periodReview: {retentionIssues:credits?.retentionIssues,postingIssues:credits?.postingIssues,chequeIssues:credits?.chequeIssues},
      deltas: {
        bank: { text: '即時', className: 'neutral' }, revenue: delta(verifiedRevenue, periods.total(prev)),
        collected: delta(collected, missingIn(prev) ? NaN : collectionPrincipalForMonth(data, prev)),
        // Current balances span all dates. There is no historical closing snapshot.
        ar: { text: financialIssues.length ? '待核對' : `${nf.format(openAR.length)} 筆未結清`, className: 'neutral' },
        ap: { text: paymentDateCount ? `${paymentDateCount} 筆付款日期待核對` : `${nf.format(openAP.length)} 筆未結清`, className: 'neutral' },
        cash: delta(cash, monthCash(data, prev, evidence))
      }, structureTotal, structurePaid, structureOpen,
      collectionRate: Number.isNaN(structureTotal)?NaN:structureTotal ? structurePaid / structureTotal * 100 : 0,
      recoveryRate: Number.isNaN(allAR)?NaN:allAR ? Math.min(100, allReceived / allAR * 100) : 0,
      projects, reportProjects: projectRows, profitTotals:totals, unassignedProjects:finance.unassigned, attentions, payrollTotal, payrollPaid, payrollOpen, payrollNotices, payrollRows
    };
  }

  function revenueLabel(vm) {
    return vm.revenueBasis === '未稅' ? `${vm.month} 未稅營業額` : `${vm.month} 營業額（稅額待核對）`;
  }

  let lastRevenueNotice='';
  function renderKpis(vm) {
    const host=$('#revenueDateReview');
    if (host) {
      const html=revenueNotice(vm.revenueReview);
      // Leave focus and open details intact across the regular dashboard refresh.
      if (html!==lastRevenueNotice) {
        host.innerHTML=html;
        lastRevenueNotice=html;
      }
      host.hidden=!html;
    }
    const cards = [
      ['銀行總餘額', vm.bank, 'bank', 'banks', 'violet', 'landmark'], [revenueLabel(vm), vm.verifiedRevenue, 'revenue', 'billings', 'green', 'chart-no-axes-combined'],
      [`${vm.month} 已收本金`, vm.collected, 'collected', 'receivables', 'blue', 'arrow-down-to-line'], ['目前未收帳款', vm.outstandingAR, 'ar', 'receivables', 'orange', 'circle-dollar-sign'],
      ['目前應付帳款', vm.outstandingAP, 'ap', 'payables', 'red', 'arrow-up-from-line'], [`${vm.month} 淨現金流`, vm.cash, 'cash', 'banks', 'teal', 'wallet']
    ];
    const scopes = { bank: '資料狀態', ar: '全部月份', ap: '全部月份' };
    $('#kpiGrid').innerHTML = cards.map(([label, value, key, module, tone, icon]) => `<button class="kpi-card tone-${tone}" type="button" data-module="${module}"><div class="kpi-top"><span class="kpi-icon"><i data-icon="${icon}"></i></span><div><span class="kpi-label">${escapeHtml(label)}</span><strong class="kpi-value">${money(value)}</strong></div></div><div class="kpi-meta"><span>${scopes[key] || '較上月'}</span><em class="${vm.deltas[key].className}">${vm.deltas[key].text}</em></div></button>`).join('');
    const review = $('#cashFlowReview');
    if (review) {
      const notice = window.KusheBanks?.periodNotice?.(vm.periodReview,vm.month) || '';
      const items = (vm.cashIssues || []).filter(item=>!item.periodOnly);
      const line = item => escapeHtml([item.date, item.ref, item.reason].filter(Boolean).join(' · '));
      review.hidden = !items.length && !notice;
      review.innerHTML = notice + (!items.length ? '' : `<div data-cash-review role="status">
        <div><strong>${escapeHtml(vm.month)} 淨現金流待核對</strong>
          <p>${line(items[0])}</p>
          ${items.length > 1 ? `<details><summary>另有 ${items.length-1} 筆待核對</summary>
            <ul>${items.slice(1).map(row => `<li>${line(row)}</li>`).join('')}</ul></details>` : ''}
          <p>請比對收付款明細與銀行流水。核對前暫不顯示本月淨額與增減幅度。</p></div>
        <div>${items.some(row=>row.payroll) ? '<button type="button" data-module="payroll">查薪資</button>' : ''}
          ${items.some(row=>row.receipt) ? '<button type="button" data-module="receivables">查應收帳款</button>' : ''}
          ${items.some(row=>!row.payroll&&!row.receipt) ? '<button type="button" data-module="payables">查應付帳款</button>' : ''}
          <button type="button" data-module="banks">查銀行流水</button></div></div>`);
    }
    const sources = $('#principalSources');
    if (sources) {
      sources.querySelector('h2').textContent = `${vm.month} 已收本金來源`;
      for (const [key, amount] of Object.entries(vm.principalSources)) {
        const field = sources.querySelector(`[data-principal="${key}"]`);
        field.textContent = money(amount);
        if (key === 'review') {
          field.parentElement.hidden = amount === 0;
          field.parentElement.querySelector('dt').textContent = Number.isNaN(amount) ? '收款明細缺漏' : '單據月份待核對';
        }
      }
    }
  }

  function trendPoints(data, month, range) {
    // All three views add the same signed monthly amounts, including reversals.
    const periods=revenuePeriods(data);
    const [year,m]=month.split('-').map(Number);
    const size=range===3?12:range===4?3:1;
    const count=size===12?3:size===3?4:12;
    const last=year*12+Math.floor((m-1)/size)*size;
    return Array.from({length:count},(_,index)=>{
      const first=last-(count-1-index)*size;
      const y=String(Math.floor(first/12)).padStart(4,'0');
      const start=first%12+1;
      const monthKey=n=>y+'-'+String(n).padStart(2,'0');
      let value=0;
      for (let i=0;i<size;i+=1) value+=periods.total(monthKey(start+i));
      if (size===12) return {key:y,label:y,value};
      if (size===3) {
        const label='Q'+Math.ceil(start/3);
        return {key:y+' '+label,label,value};
      }
      return {key:monthKey(start),label:start+'月',value};
    });
  }

  let activeVm = null;
  let activeRange = 12;
  let chartPositions = [];
  function renderChart() {
    if (!activeVm) return;
    const canvas = $('#trendChart');
    const wrap = canvas.parentElement;
    const rect = wrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * ratio); canvas.height = Math.round(rect.height * ratio);
    canvas.style.width = `${rect.width}px`; canvas.style.height = `${rect.height}px`;
    const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
    const w = rect.width, h = rect.height, left = 44, right = 18, top = 20, bottom = 30;
    const points = trendPoints(activeVm.data, activeVm.month, activeRange);
    const values = points.map(p=>p.value).filter(Number.isFinite);
    const rawMax = Math.max(...values,0),rawMin=Math.min(...values,0);
    const magnitude = 10 ** Math.floor(Math.log10(Math.max(rawMax,-rawMin,1)));
    const max = Math.max(magnitude,Math.ceil(rawMax/magnitude)*magnitude),min=Math.floor(rawMin/magnitude)*magnitude,span=max-min,zeroY=top+(h-top-bottom)*(max/span);
    ctx.font = '11px Microsoft JhengHei'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i += 1) { const y = top + (h - top - bottom) * i / 4; ctx.strokeStyle = '#e5ebf2'; ctx.setLineDash([3,3]); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(w-right, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = '#50627c'; const value = max - span*i/4; ctx.fillText(Math.abs(value) >= 10000 ? `${Math.round(value / 10000)}萬` : nf.format(Math.round(value)), 1, y); }
    chartPositions = points.map((point, index) => ({ ...point, x: left + (w-left-right) * (points.length === 1 ? .5 : index/(points.length-1)), y: Number.isFinite(point.value) ? top + (h-top-bottom) * ((max-point.value)/span) : zeroY }));
    const area = ctx.createLinearGradient(0, top, 0, h-bottom); area.addColorStop(0, 'rgba(25,95,222,.22)'); area.addColorStop(1, 'rgba(25,95,222,0)');
    // A period without a verifiable tax basis breaks the line instead of plotting zero.
    let segment = [];
    function drawSegment() {
      if (!segment.length) return;
      ctx.beginPath();
      segment.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
      ctx.strokeStyle='#0b5bd6'; ctx.lineWidth=2.5; ctx.lineJoin='round'; ctx.stroke();
      ctx.lineTo(segment.at(-1).x,zeroY); ctx.lineTo(segment[0].x,zeroY);
      ctx.closePath(); ctx.fillStyle=area; ctx.fill(); segment=[];
    }
    for (const point of chartPositions) {
      if (Number.isFinite(point.value)) segment.push(point);
      else drawSegment();
    }
    drawSegment();
    ctx.textAlign='center';
    for (const p of chartPositions) {
      if (Number.isFinite(p.value)) {
        ctx.beginPath();ctx.arc(p.x,p.y,3.5,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#0b5bd6';ctx.lineWidth=2;ctx.stroke();
      } else {ctx.fillStyle='#905000';ctx.fillText('待核對',p.x,top,Math.max(20,(w-left-right)/points.length));}
      ctx.fillStyle='#40536f';ctx.fillText(p.label,p.x,h-11);
    }
    ctx.textAlign='left';
  }

  function renderStructure(vm) {
    const paidRate = Number.isFinite(vm.collectionRate)?Math.max(0,Math.min(100,vm.collectionRate)):0;
    $('#collectionDonut').style.background = `conic-gradient(var(--green) 0 ${paidRate}%,var(--orange) ${paidRate}% 100%)`;
    $('#structureTotal').textContent = money(vm.structureTotal); $('#structurePaid').textContent = money(vm.structurePaid); $('#structureOpen').textContent = money(vm.structureOpen);
    $('#collectionRate').textContent = Number.isFinite(vm.collectionRate)?`${paidRate.toFixed(1)}%`:'待核對'; $('#collectionBar').style.width = `${paidRate}%`;
    $('#recoveryRate').textContent = Number.isFinite(vm.recoveryRate)?`${vm.recoveryRate.toFixed(1)}%`:'待核對'; $('#recoveryBar').style.width = `${Number.isFinite(vm.recoveryRate)?vm.recoveryRate:0}%`;
  }
  let lastProfitStrip='';
  function renderProjects(vm) {
    const totals = $('#dashboardProfit');
    if (totals) {
      const html=profitStrip(vm.profitTotals);
      // The recurring dashboard refresh must not close an open review.
      if (html!==lastProfitStrip || !totals.innerHTML) {
        totals.innerHTML=html;
        lastProfitStrip=html;
      }
    }
    const names = new Map();
    for (const row of vm.reportProjects || vm.projects) names.set(row.name,(names.get(row.name)||0)+1);
    $('#projectRows').innerHTML = vm.projects.length ? vm.projects.map((row) => `<tr data-module="projects"><td title="${escapeHtml([row.customer,row.name,...row.issues].join(' · '))}">${escapeHtml(row.name)}${names.get(row.name)>1?`<small style="display:block">${escapeHtml(row.customer)}</small>`:''}${profitBadge(row)}</td><td>${projectMoney(row.billed)}</td><td>${projectMoney(row.received)}</td><td>${projectMoney(row.outstanding)}</td><td>${projectMoney(row.material)}</td><td>${projectMoney(row.labor)}</td><td>${projectMoney(row.other)}</td><td>${projectMoney(row.customerDeduction)}</td><td>${projectMoney(row.totalCost)}</td><td>${projectMoney(row.profit)}</td><td>${marginLabel(row)}</td><td><span class="status-pill ${/已完工/.test(row.status) ? 'done' : /暫停|未完工/.test(row.status) ? 'hold' : ''}">${escapeHtml(row.status)}</span></td></tr>`).join('') : '<tr><td colspan="12" class="empty-cell">目前沒有可彙整的案場資料</td></tr>';
  }
  function attentionMarkup(rows) {
    return rows.length ? rows.map((row) => `<button class="attention-item" type="button" ${row.retentionFilter?`data-retention-filter="${row.retentionFilter}"`:row.chequeFilter?`data-cheque-filter="${row.chequeFilter}"`:`data-module="${row.module}"`}><span class="attention-icon ${row.tone}"><i data-icon="${row.icon}"></i></span><span class="attention-copy"><strong>${row.type}</strong><small class="count-pill">${row.countLabel||`${row.count} 筆`}</small></span><b class="attention-amount">${money(row.amount)}</b><i class="attention-arrow" data-icon="chevron-right"></i></button>`).join('') : '<div class="all-clear">目前沒有待處理項目</div>';
  }
  function renderAttention(vm) {
    $('#attentionList').innerHTML = attentionMarkup(vm.attentions);
    $('#notificationItems').innerHTML = attentionMarkup(vm.attentions.slice(0, 5));
    const total = vm.attentions.reduce((n, row) => n + row.count, 0);
    $('#notificationCount').textContent = total; $('#noticeTotal').textContent = `${total} 筆`;
  }
  let lastPayrollNotice='';
  function renderPayroll(vm) {
    const notice=$('#dashboardPayrollReview'), html=laborNotice(vm.payrollNotices,true)+dateNotice('payroll',vm.data,vm.month);
    if (notice && (html!==lastPayrollNotice || html && !notice.innerHTML)) {
      notice.innerHTML=html;
      lastPayrollNotice=html;
    }
    $('#payrollSummary').innerHTML = `<div><span>薪資總額</span><strong>${money(vm.payrollTotal)}</strong></div><div><span>已付款</span><strong>${money(vm.payrollPaid)}</strong></div><div><span>未付款</span><strong>${money(vm.payrollOpen)}</strong></div><button type="button" data-module="payroll">查看薪資管理　→</button>`;
  }
  function dashboardData() {
    const storeData=window.KuSheERPStore?.getState?.();
    if(storeData&&typeof storeData==='object')return storeData;
    return window.KuSheLegacyData?.refresh?.()||{};
  }
  function dashboardScore(value) {
    if(window.KuSheLegacyData?.score)return window.KuSheLegacyData.score(value);
    return ['banks','receivables','payables','billings','receipts','payroll','salaryPayments','projects','customers','vendors','dailyLogs','employees','materials','attendance','quotations','commissions','invoices','materialUsages','bankTransactions'].reduce((sum,key)=>sum+(Array.isArray(value?.[key])?value[key].length:0),0);
  }
  function render(vm) {
    activeVm = vm; renderKpis(vm); renderStructure(vm); renderProjects(vm); renderAttention(vm); renderPayroll(vm);
    // Scope captions describe the existing calculations; no date filter or value changes here.
    $('#todayLabel').textContent=`首頁月份 ${vm.month}`;
    const trendLabel=$('#trendCurrent').parentElement.firstChild;
    if(trendLabel?.nodeType===Node.TEXT_NODE)trendLabel.nodeValue=`${revenueLabel(vm)} `;
    $('#dashboard .structure-panel .panel-header h2').textContent=`${vm.month} 應收單結算`;
    $('#dashboard .payroll-panel .panel-header h2').textContent=`${vm.month} 人事成本概況`;
    $('#trendCurrent').textContent = money(vm.verifiedRevenue); const d = vm.deltas.revenue; $('#trendDelta').textContent = d.text; $('#trendDelta').className = d.className;
    // K50: read-only schedule display; never derives real receipt or bank status from expected dates.
    window.KushePaymentCalendar?.mount('#dashboard',vm.data);
    // K69: explicit homepage workbench entrypoint; do not depend on K50/K68 cached hooks.
    window.KusheCollectionsK69?.mount('#dashboard');
    renderChart(); window.KusheIcons?.render(document);
    const count=dashboardScore(vm.data),updatedAt=vm.data?.meta?.updatedAt||'';
    const stamp=updatedAt&&Number.isFinite(Date.parse(updatedAt))?new Date(updatedAt).toLocaleString('zh-TW',{hour12:false}):'—';
    const source=window.KuSheERPStore?.isEphemeralMode?.()?'雲端即時資料（臨時裝置／不落地）':'ERP Store 即時資料';
    $('#dataSourceLabel').textContent = count ? `${source}｜${count} 筆既有資料｜更新 ${stamp}` : '尚未讀取到既有 ERP 資料；所有缺少項目均顯示 0 或 —';
  }
  function refresh() {
    const data = dashboardData();
    window.KushePhase1?.syncDashboardPeriod?.(data);
    render(derive(data, selectedMonth()));
  }
  function setupChart() {
    const canvas = $('#trendChart'); const tooltip = $('#chartTooltip');
    canvas.addEventListener('mousemove', (event) => { if (!chartPositions.length) return; const rect=canvas.getBoundingClientRect(); const x=event.clientX-rect.left; const point=chartPositions.reduce((best,p)=>Math.abs(p.x-x)<Math.abs(best.x-x)?p:best,chartPositions[0]); tooltip.hidden=false; tooltip.textContent=`${point.key}　${money(point.value)}`; tooltip.style.left=`${point.x}px`; tooltip.style.top=`${point.y}px`; });
    canvas.addEventListener('mouseleave',()=>{tooltip.hidden=true});
    window.addEventListener('resize',()=>requestAnimationFrame(renderChart));
    document.querySelectorAll('#trendRange [data-range]').forEach((button)=>button.addEventListener('click',()=>{document.querySelectorAll('#trendRange button').forEach((b)=>b.classList.remove('is-active'));button.classList.add('is-active');activeRange=Number(button.dataset.range);renderChart()}));
  }
  function init() { setupChart(); refresh(); window.addEventListener('pageshow', (event)=>{if(event.persisted)refresh()}); window.addEventListener('focus', refresh); document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()}); window.addEventListener('storage', refresh); window.addEventListener('kushe:data-updated', refresh); setInterval(()=>{if(!document.hidden)refresh()},10000); }
  function readSnapshot(month = businessMonth()) {
    const value = String(month || '');
    const selected = /^\d{4}-\d{2}$/.test(value) ? value : businessMonth();
    return derive(dashboardData(), selected);
  }
  window.KusheDashboard = { init, refresh, render, readSnapshot, getState: () => activeVm };

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.
  function kpiLegacyCollectionRows(data, month) {
    const receivables = Array.isArray(data.receivables) ? data.receivables : [];
    const receipts = Array.isArray(data.receipts) ? data.receipts : [];
    const retentionReceipts = Array.isArray(data.retentionReceipts) ? data.retentionReceipts : [];
    const transactions = Array.isArray(data.bankTransactions) ? data.bankTransactions : [];
    const receiptIds = new Set(receipts.flatMap((row) => [text(row.id), text(row.receiptId)]).filter(Boolean));
    const receiptTransactionIds = new Set(receipts.map((row) => text(row.bankTransactionId)).filter(Boolean));
    const retentionIds = new Set(retentionReceipts.flatMap((row) => [text(row.id), text(row.retentionReceiptId)]).filter(Boolean));
    const retentionTransactionIds = new Set(retentionReceipts.map((row) => text(row.bankTransactionId)).filter(Boolean));
    const usedTransactionIds = new Set();
    const isModernReceiptTransaction = (row) => receiptTransactionIds.has(text(row.id))
      || receiptIds.has(text(row.receiptId))
      || receiptIds.has(text(row.sourceId)) && ['receipt', 'receivable_receipt'].includes(text(row.sourceType).toLowerCase());
    const isRetentionTransaction = (row) => retentionTransactionIds.has(text(row.id))
      || retentionIds.has(text(row.retentionReceiptId))
      || retentionIds.has(text(row.sourceId))
      || text(row.sourceType).toLowerCase() === 'retention_receipt'
      || /保留款/.test(`${row.category || ''} ${row.description || ''} ${row.note || ''}`);
    const isReceivableIncome = (row) => {
      const direction = text(row.direction).toLowerCase();
      const type = text(row.type).toLowerCase();
      const sourceType = text(row.sourceType).toLowerCase();
      const semantic = `${sourceType} ${row.category || ''} ${row.description || ''} ${row.note || ''}`;
      if (direction && direction !== 'in' || /expense|支出|付款/.test(type)) return false;
      if (!direction && !['income', '收入', '收款', '入帳'].some((value) => type.includes(value))) return false;
      if (/payable|salary|payroll|manual|應付|薪資|廠商付款/i.test(semantic)) return false;
      return /receivable|receipt|應收|收款|入帳/i.test(semantic);
    };
    const principalMatches = (row, principal) => {
      const fee = Math.max(0, number(row.fee));
      const values = [row.receiptAmount, row.amount, row.actualCredit, row.netAmount]
        .filter((value) => value !== undefined && value !== null && value !== '')
        .map(number);
      return values.some((value) => value === principal || row.feePayer === 'company' && value + fee === principal);
    };
    const eligible = (row, receivable, principal) => {
      const id = text(receivable.id);
      const sourceType = text(row.sourceType).toLowerCase();
      if (!text(row.id) || isModernReceiptTransaction(row) || isRetentionTransaction(row) || !isReceivableIncome(row) || !principalMatches(row, principal)) return false;
      if (row.receivableId && text(row.receivableId) !== id) return false;
      if (sourceType === 'receivable' && row.sourceId && text(row.sourceId) !== id) return false;
      return true;
    };
    return receivables.reduce((total, receivable) => {
      const principal = number(receivable.legacyReceived);
      const id = text(receivable.id);
      if (principal <= 0 || !id) return total;
      let candidates = transactions.filter((row) => eligible(row, receivable, principal)
        && (text(row.receivableId) === id || text(row.sourceType).toLowerCase() === 'receivable' && text(row.sourceId) === id));
      if (candidates.length > 1) return total;
      if (candidates.length === 0) {
        const sourceNo = text(receivable.sourceNo);
        if (!sourceNo || receivables.filter((row) => text(row.sourceNo) === sourceNo).length !== 1) return total;
        candidates = transactions.filter((row) => eligible(row, receivable, principal) && text(row.sourceNo) === sourceNo);
      }
      if (candidates.length !== 1) return total;
      const transaction = candidates[0];
      const transactionId = text(transaction.id);
      if (usedTransactionIds.has(transactionId) || monthOf(transaction) !== month) return total;
      usedTransactionIds.add(transactionId);
      total.push({id:transactionId,cells:[transaction.date,receivable.sourceNo,window.KuSheERPStore?.customerDisplayName?.(receivable,receivable.customerName||'',data)??receivable.customerName,receivable.projectName,'歷史已核對本金',money(principal)]});return total;
    }, []);
  }

  window.KusheKpi.register('collection',{anchor:'#kpiGrid',read(action,options={}){
    if(action!=='month')return null;const data=dashboardData(),month=options.month||selectedMonth(),used=new Set(),rows=[];
    const review=window.KusheBanks?.receiptReview?.(data);
    const sourceLabel = (row,retention,tx) => {
      if (retention) return '保留款本金';
      if (row.collectionType!=='employee_cash') return '收款本金';
      const date = row.collectedAt || row.date || '待核對';
      const deposit = row.handoverStatus==='completed' ? '繳回入帳日 '+(tx?.date || row.handedOverAt || '待核對') : '待繳回';
      return '員工代收 · 代收日 '+date+' · '+deposit;
    };
    const add=(r,retention=false)=>{if(actualCollectionMonth(data,r,retention)!==month)return;const keys=collectionIdentityKeys(data,r,retention);if([...keys].some(k=>used.has(k)))return;keys.forEach(k=>used.add(k));const ar=data.receivables.find(a=>text(a.id)===text(r.receivableId))||{};const transaction=collectionTransaction(data,r,retention);rows.push({id:r.id,cells:[transaction?.date||r.date,ar.sourceNo,window.KuSheERPStore?.customerDisplayName?.(r,ar.customerName||'',data)??ar.customerName,ar.projectName,sourceLabel(r,retention,transaction)+(review?.byRow.get(r)?.issue?' · 入帳待核對':''),review?.byRow.get(r)?.invalidPrincipalDate?'待核對':money(r.amount)]})};
    data.receipts.forEach(r=>add(r));(data.retentionReceipts||[]).forEach(r=>add(r,true));rows.push(...kpiLegacyCollectionRows(data,month));
    for (const [id,issue] of review?.gaps || []) {
      if (!issue.months.includes(month)) continue;
      const ar = data.receivables.find(row=>text(row.id)===id);
      rows.push({cells:[issue.date,ar.sourceNo,window.KuSheERPStore?.customerDisplayName?.(ar,ar.customerName||'',data)??ar.customerName,
        ar.projectName,'收款明細與銀行流水缺漏','待核對']});
    }
    return {title:month+' 實收本金來源',scope:'依銀行入帳月列示本金。員工代收待繳回時按代收月，繳回後按入帳月。銀行實際入帳另扣手續費。',columns:['入帳／收款日期','請款單','客戶','案場','來源','本金'],rows};
  }});

}());
