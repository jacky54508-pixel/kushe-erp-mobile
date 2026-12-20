/* K36: a pure, read-only projection of existing project source records.
 * No Store, DOM, clock, authentication, network or persistence dependency.
 * Amounts are saved source values, never a new accounting balance or total.
 */
(function () {
  'use strict';

  const TYPES = Object.freeze({
    construction: '施工紀錄', billing: '原請款單', merged_document: '合併請款文件',
    allowance: '折讓／撤銷', receipt: '收款紀錄', retention_receipt: '保留款收回',
    cheque: '支票紀錄', retention_condition: '保留款請領條件'
  });
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const id = value => typeof value === 'string' && value.trim() === value ? value : '';
  const text = value => typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const unique = values => [...new Set(values.filter(value => typeof value === 'string' && value))].sort(order);
  const pair = (label, value) => ({label, value: text(value)});
  const state = (code, label, tone = 'neutral') => ({code, label, tone});
  const numberText = value => String(value);
  const moneyText = value => value === null ? '金額未記錄或待核對' : 'NT$ ' + numberText(value);

  function alias(row, fields) {
    const values = [];
    for (const field of fields) {
      if (!own(row, field) || row[field] === null || row[field] === undefined || row[field] === '') continue;
      const value = id(row[field]);
      if (!value) return {value: '', invalid: true};
      values.push(value);
    }
    return {value: values[0] || '', invalid: new Set(values).size > 1};
  }
  function dateValue(value) {
    if (typeof value !== 'string' || !value) return null;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
    if ((!day && !stamp) || value.slice(0, 4) === '0000') return null;
    const calendar = value.slice(0, 10), parsedDay = Date.parse(calendar + 'T00:00:00Z');
    if (!Number.isFinite(parsedDay) || new Date(parsedDay).toISOString().slice(0, 10) !== calendar) return null;
    return Number.isFinite(Date.parse(value)) ? value : null;
  }
  function numeric(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= Number.MAX_SAFE_INTEGER ? parsed : null;
  }
  function signature(value) {
    if (Array.isArray(value)) return '[' + value.map(signature).join(',') + ']';
    if (object(value)) return '{' + Object.keys(value).sort(order).map(key => JSON.stringify(key) + ':' + signature(value[key])).join(',') + '}';
    return JSON.stringify(value) ?? 'undefined';
  }
  function savedStatus(row, normal) {
    const status = text(row.status).toLowerCase();
    if (['cancelled', 'canceled', 'void', '作廢', '取消', '已取消', '已作廢'].includes(status) || row.cancelledAt || row.canceledAt || row.voidedAt) return state('cancelled', '已取消／作廢', 'warning');
    if (['reversed', '撤銷', '已撤銷'].includes(status) || row.reversedAt) return state('reversed', '已撤銷', 'warning');
    return normal;
  }

  function build(input = {}) {
    const projectId = id(input?.projectId), snapshot = object(input?.snapshot) ? input.snapshot : null;
    const model = {schema: 'kushe.project-history.v1', projectId, project: null, valid: false,
      status: 'unavailable', events: [], counts: Object.fromEntries(Object.keys(TYPES).map(key => [key, 0])),
      summary: {eventCount: 0, undatedCount: 0}, notices: []};
    const noticeKeys = new Set();
    function notice(code, message, sourceIds = []) {
      const sources = unique(sourceIds), key = code + ':' + JSON.stringify(sources);
      if (!noticeKeys.has(key)) { noticeKeys.add(key); model.notices.push({code, message, sourceIds: sources}); }
    }
    if (!snapshot || !projectId) {
      notice('PROJECT_REQUIRED', '找不到可唯一識別的案場，未建立歷程。');
      return model;
    }
    function collection(name, holder = snapshot, key = name) {
      const value = holder?.[key];
      if (value === undefined) return [];
      if (!Array.isArray(value)) { notice('COLLECTION_INVALID', '部分來源資料格式待核對，未將不明資料納入案場歷程。', [name]); return []; }
      if (value.some(row => !object(row))) notice('RECORD_INVALID', '部分來源不是可識別的紀錄，已略過並保留原資料。', [name]);
      return value.filter(object);
    }
    function index(rows) {
      const map = new Map();
      for (const row of rows) { const key = id(row.id); if (key) map.set(key, [...(map.get(key) || []), row]); }
      return map;
    }
    const projects = collection('projects'), projectIndex = index(projects), matches = projectIndex.get(projectId) || [];
    if (matches.length !== 1) {
      notice('PROJECT_IDENTITY_INVALID', matches.length ? '案場識別重複，無法確定資料歸屬，暫不顯示歷程。' : '這個案場已不存在或尚無有效識別，未以同名案場代替。', [projectId]);
      return model;
    }
    const project = matches[0], projectCustomer = alias(project, ['customer', 'customerId']);
    if (projectCustomer.invalid) { notice('PROJECT_CUSTOMER_CONFLICT', '案場客戶關聯不一致，請先核對來源。', [projectId]); return model; }
    model.project = {id: projectId, name: text(project.name) || '案場名稱未填', customerId: projectCustomer.value};
    model.valid = true;
    const logs = collection('dailyLogs'), bills = collection('billings'), ars = collection('receivables');
    const receipts = collection('receipts'), retentionReceipts = collection('retentionReceipts');
    const employees = index(collection('employees')), banks = index(collection('banks'));
    const logIndex = index(logs), billIndex = index(bills), arIndex = index(ars), receiptIndex = index(receipts);
    const meta = object(snapshot.meta) ? snapshot.meta : {};
    if (snapshot.meta !== undefined && !object(snapshot.meta)) notice('METADATA_INVALID', '保存的附屬歷程格式待核對，未建立推測的折讓或條件紀錄。');
    const documents = collection('meta.externalBillingDocuments', meta, 'externalBillingDocuments');
    const allowances = collection('meta.billingAllowances', meta, 'billingAllowances');
    const plans = collection('meta.retentionClaimPlans', meta, 'retentionClaimPlans');
    const documentIndex = index(documents), allowanceIndex = index(allowances), planIndex = index(plans);
    const billCache = new Map(), arCache = new Map();
    const logGroups = new Map();
    for (const row of logs) {
      const key = id(row.groupId) ? 'group:' + JSON.stringify(row.groupId) : 'log:' + JSON.stringify(id(row.id));
      logGroups.set(key, [...(logGroups.get(key) || []), row]);
    }
    function claimsProject(row) {
      const claim = alias(row, ['project', 'projectId']);
      return row.project === projectId || row.projectId === projectId || (!claim.value && text(row.projectName) === model.project.name);
    }
    function directOwner(row) {
      const p = alias(row, ['project', 'projectId']), c = alias(row, ['customer', 'customerId']);
      if (p.invalid || c.invalid) return {error: '來源的案場或客戶識別互相衝突。'};
      if (!p.value) return {error: '來源缺少案場識別，未依相同名稱猜測歸屬。'};
      const found = projectIndex.get(p.value) || [];
      if (found.length !== 1) return {error: '來源找不到唯一案場。'};
      const ownerCustomer = alias(found[0], ['customer', 'customerId']);
      if (ownerCustomer.invalid || c.value && ownerCustomer.value && c.value !== ownerCustomer.value) return {error: '來源客戶與案場客戶不一致。'};
      return {projectId: p.value, customerId: ownerCustomer.value || c.value};
    }
    function agrees(row, relation) {
      const p = alias(row, ['project', 'projectId']), c = alias(row, ['customer', 'customerId']);
      return !p.invalid && !c.invalid && (!p.value || p.value === relation.projectId) && (!c.value || !relation.customerId || c.value === relation.customerId);
    }
    function billInfo(key) {
      if (billCache.has(key)) return billCache.get(key);
      const rows = billIndex.get(key) || [], row = rows[0];
      let result = {error: '原請款單識別缺漏、重複或不存在。'};
      if (key && rows.length === 1) {
        const owner = directOwner(row);
        result = owner.error ? owner : {...owner, row};
        if (!result.error) {
          const lines = Array.isArray(row.lines) ? row.lines : [];
          const refs = [...(Array.isArray(row.sourceItemRefs) ? row.sourceItemRefs : []), ...(Array.isArray(row.sourceContractRefs) ? row.sourceContractRefs : []), ...lines.flatMap(line => object(line) && Array.isArray(line.sourceRefs) ? line.sourceRefs : [])];
          const participants = [...lines, ...refs].filter(object);
          for (const ref of refs.filter(object)) {
            for (const sourceId of unique([ref.sourceId, ref.dailyLogId, ref.logId, ...(Array.isArray(ref.dailyLogIds) ? ref.dailyLogIds : [])])) {
              const linked = logIndex.get(sourceId);
              if (linked?.length > 1) result = {error: '原請款單的施工來源識別重複。'};
              if (linked?.length === 1) participants.push(linked[0]);
            }
            if (id(ref.sourceGroupKey)) participants.push(...(logGroups.get('group:' + JSON.stringify(ref.sourceGroupKey)) || []));
          }
          if (participants.some(part => !agrees(part, owner))) result = {error: '原請款單含不同案場或衝突的施工來源，未將整張金額歸入單一案場。'};
        }
      }
      billCache.set(key, result); return result;
    }
    function arInfo(key) {
      if (arCache.has(key)) return arCache.get(key);
      const found = arIndex.get(key) || [], row = found[0];
      let result = {error: '應收來源識別缺漏、重複或不存在。'};
      if (key && found.length === 1) {
        const explicit = id(row.billingId), inverse = bills.filter(bill => id(bill.receivableId) === key);
        const billingIds = unique([explicit, ...inverse.map(bill => id(bill.id))]);
        if (billingIds.length === 1) {
          const linked = billInfo(billingIds[0]);
          if (linked.error) result = linked;
          else if (linked.row.receivableId && linked.row.receivableId !== key || ars.filter(ar => ar.billingId === linked.row.id).length > 1 || !agrees(row, linked)) result = {error: '應收、原請款單與案場關聯不一致或不唯一。'};
          else result = {...linked, ar: row, billing: linked.row};
        } else result = {error: '應收沒有唯一的原請款單 ID 關聯，未依單號或案場名稱猜測。'};
      }
      arCache.set(key, result); return result;
    }
    function related(row) {
      const relation = arInfo(id(row.receivableId));
      if (relation.error) return relation;
      if (row.billingId && row.billingId !== relation.billing.id || !agrees(row, relation)) return {error: '紀錄與應收、原單的案場歸屬不一致。'};
      return relation;
    }
    function relevantRelation(row) {
      return claimsProject(row) || (arIndex.get(id(row.receivableId)) || []).some(claimsProject) || (billIndex.get(id(row.billingId)) || []).some(claimsProject);
    }
    function money(row, fields, source) {
      const saved = fields.filter(field => own(row, field));
      if (!saved.length) return {value: null, source: null};
      const values = saved.map(field => numeric(row[field]));
      if (values.some(value => value === null) || new Set(values).size !== 1) {
        notice('AMOUNT_UNVERIFIED', '部分保存金額缺漏、格式無效或欄位互相衝突；歷程保留紀錄但不顯示推算金額。', [source.id]);
        return {value: null, source: null};
      }
      return {value: values[0], source: {...source, field: saved[0]}};
    }
    function date(row, field, source) {
      const value = dateValue(row[field]);
      if (row[field] && !value) notice('DATE_UNVERIFIED', '部分來源日期格式無效，已列為日期未記錄，未用今天或其他日期代替。', [source.id]);
      return value;
    }
    function addMoney(details, row, fields, label, source) {
      if (fields.some(field => own(row, field))) details.push(pair(label, moneyText(money(row, fields, source).value)));
    }
    function commonDetails(row) {
      const details = [];
      if (text(row.note)) details.push(pair('備註', row.note));
      if (dateValue(row.createdAt)) details.push(pair('原紀錄建立時間', row.createdAt));
      for (const key of ['cancelledAt', 'canceledAt', 'voidedAt', 'reversedAt']) if (dateValue(row[key])) details.push(pair('取消／撤銷紀錄時間', row[key]));
      if (text(row.cancelReason)) details.push(pair('取消原因', row.cancelReason));
      return details;
    }
    function billLineage(relation) {
      return [pair('原請款單', text(relation.billing?.number || relation.row?.number) || '單號未填'), pair('案場', model.project.name)];
    }
    function emit(type, row, extra, suffix = '') {
      const source = extra.source, event = {
        id: type + ':' + JSON.stringify([source.collection, source.id, suffix]), type, typeLabel: TYPES[type],
        title: TYPES[type], date: null, dateLabel: '原紀錄日期', status: state('recorded', '已保存'),
        amount: null, amountLabel: '原紀錄金額', amountDisplay: 'unknown', amountSource: null, source,
        sourceIds: [source.id], lineage: [], details: [], ...extra
      };
      if (!own(extra, 'amountDisplay')) event.amountDisplay = typeof event.amount === 'number' && Number.isFinite(event.amount) ? 'value' : 'unknown';
      event.sourceIds = unique(event.sourceIds);
      model.events.push(event);
    }

    // Employee copies of one explicit construction group describe one event.
    for (const members of logGroups.values()) {
      if (!members.some(claimsProject)) continue;
      const rows = [...members].sort((a, b) => order(id(a.id), id(b.id))), first = rows[0], sources = rows.map(row => id(row.id));
      const owners = rows.map(directOwner);
      const duplicate = rows.some(row => !id(row.id) || logIndex.get(id(row.id))?.length !== 1);
      const staffIds = rows.map(row => id(row.employee || row.employeeId));
      const duplicateStaff = rows.length > 1 && (staffIds.some(value => !value) || new Set(staffIds).size !== rows.length);
      const same = row => signature({date: row.date, project: alias(row, ['project', 'projectId']), items: row.items, groupTotal: row.groupTotal, status: savedStatus(row, state('recorded', '施工紀錄'))});
      const items = Array.isArray(first.items) ? first.items.filter(object) : [];
      const itemIds = items.map(item => id(item.workItemId)).filter(Boolean);
      if (duplicate || duplicateStaff || owners.some(owner => owner.error || owner.projectId !== projectId) || rows.some(row => same(row) !== same(first)) || new Set(itemIds).size !== itemIds.length || items.some(item => !agrees(item, owners[0]))) {
        notice('CONSTRUCTION_AMBIGUOUS', '施工群組的員工副本、案場、日期或來源識別不一致，已略過這組而未重複計算。', sources); continue;
      }
      const source = {collection: 'dailyLogs', id: first.id}, saved = money(first, ['groupTotal'], source), details = commonDetails(first);
      const people = unique(rows.map(row => text(row.employeeName) || (employees.get(id(row.employee))?.length === 1 ? text(employees.get(row.employee)[0].name) : '姓名未填')));
      details.push(pair('施工人員', people.join('、') || '未記錄'), pair('同組來源紀錄', rows.length + ' 筆，合併展示一次'));
      items.forEach((item, i) => {
        const value = [text(item.house), text(item.item || item.itemName) || '項目未填', text(item.qty) ? text(item.qty) + (text(item.unit) || '') : '數量未記錄'];
        if (own(item, 'untaxedSubtotal')) value.push('保存未稅小計 ' + moneyText(money(item, ['untaxedSubtotal'], source).value));
        details.push(pair('施工項目 ' + (i + 1), value.filter(Boolean).join(' · ')));
      });
      const lineage = [pair('案場', model.project.name)];
      for (const billingId of unique([first.billingId, ...items.map(item => item.billingId)])) {
        const linked = billInfo(billingId);
        if (!linked.error && linked.projectId === projectId) lineage.push(pair('已連結原請款單', text(linked.row.number) || '單號未填'));
        else notice('CONSTRUCTION_BILLING_UNRESOLVED', '施工紀錄的請款關聯待核對，未借用其他原單的資料。', sources);
      }
      emit('construction', first, {source, sourceIds: sources, title: '施工紀錄', date: date(first, 'date', source), dateLabel: '施工日期',
        status: savedStatus(first, state('recorded', '原施工紀錄')), amount: saved.value, amountSource: saved.source,
        amountLabel: '保存的施工未稅合計', lineage, details});
    }

    for (const [billingId, candidates] of billIndex) {
      if (!candidates.some(claimsProject)) continue;
      const relation = billInfo(billingId);
      if (relation.error) { notice('BILLING_AMBIGUOUS', relation.error, [billingId]); continue; }
      if (relation.projectId !== projectId) continue;
      const row = relation.row, source = {collection: 'billings', id: row.id}, gross = ['grossTotal', 'taxIncludedAmount'].some(key => own(row, key));
      const saved = money(row, gross ? ['grossTotal', 'taxIncludedAmount'] : ['total'], source), details = commonDetails(row);
      addMoney(details, row, ['preTaxAmount', 'amount'], '原單未稅金額', source);
      addMoney(details, row, ['taxAmount', 'tax'], '原單稅額', source);
      addMoney(details, row, ['retentionAmount', 'retention'], '原單保留款', source);
      addMoney(details, row, ['total'], '原單本期應收', source);
      if (text(row.dueDate)) details.push(pair('原單預計收款日', dateValue(row.dueDate) || '日期待核對'));
      if (text(row.paymentTerms)) details.push(pair('保存的付款條件', row.paymentTerms));
      if (text(row.invoiceNo)) details.push(pair('原發票號碼', row.invoiceNo));
      details.push(pair('金額口徑', '原單保存金額；正式折讓及收款分列各自紀錄。'));
      const lines = Array.isArray(row.lines) ? row.lines.filter(object) : [];
      lines.forEach((line, i) => details.push(pair('原單項目 ' + (i + 1), [text(line.house), text(line.item || line.itemName) || '項目未填', text(line.qty) ? text(line.qty) + text(line.unit) : '數量未記錄'].filter(Boolean).join(' · '))));
      emit('billing', row, {source, title: '原請款單 · ' + (text(row.number) || '單號未填'), date: date(row, 'date', source), dateLabel: '請款日期',
        status: savedStatus(row, state('original', text(row.status) ? '原單狀態：' + row.status : '原單已保存')),
        amount: saved.value, amountSource: saved.source, amountLabel: gross ? '原單含稅金額' : '原單本期應收', lineage: billLineage(relation), details});
    }

    // A merged document is documentary. It is never a second bill or a new
    // receivable, and its whole amount is not assigned to a display project.
    for (const [documentId, candidates] of documentIndex) {
      if (!candidates.some(row => Array.isArray(row.sourceIds) && row.sourceIds.some(key => (billIndex.get(id(key)) || []).some(claimsProject)))) continue;
      if (candidates.length !== 1) { notice('MERGED_DOCUMENT_AMBIGUOUS', '合併文件識別重複，已保留原單並略過不明文件。', [documentId]); continue; }
      const current = candidates[0], versions = [...(Array.isArray(current.history) ? current.history : []), current];
      if (current.history !== undefined && !Array.isArray(current.history)) {
        notice('MERGED_HISTORY_AMBIGUOUS', '合併文件的保存版本格式待核對，未把缺漏歷程視為完整紀錄。', [documentId]); continue;
      }
      const revisions = versions.map(row => row?.revision);
      if (versions.some(row => !object(row) || row.id !== documentId || !Number.isSafeInteger(row.revision) || row.revision < 1) || new Set(revisions).size !== revisions.length) {
        notice('MERGED_HISTORY_AMBIGUOUS', '合併文件版本識別不完整，未將重複版本列入歷程。', [documentId]); continue;
      }
      for (const row of versions) {
        const sourceIds = Array.isArray(row.sourceIds) ? row.sourceIds : [], relations = sourceIds.map(key => billInfo(id(key)));
        if (sourceIds.length < 2 || sourceIds.some(key => !id(key)) || new Set(sourceIds).size !== sourceIds.length || relations.some(relation => relation.error) || !['draft', 'active', 'archived'].includes(row.status)) {
          notice('MERGED_SOURCES_UNRESOLVED', '合併文件原單識別、版本或案場歸屬待核對，未分配整張文件金額。', [documentId]); continue;
        }
        const selected = relations.filter(relation => relation.projectId === projectId);
        if (!selected.length) continue;
        // Each version owns its saved documentary snapshots. A later edit to
        // an ungrouped bill must not rewrite the amounts shown for an old copy.
        const snapshots = Array.isArray(row.sourceSnapshots) ? row.sourceSnapshots : [];
        const snapshotIds = snapshots.filter(object).map(saved => id(saved.billingId));
        if (row.sourceSnapshots !== undefined && (!Array.isArray(row.sourceSnapshots) || snapshots.length !== sourceIds.length || snapshotIds.length !== snapshots.length || new Set(snapshotIds).size !== snapshots.length || snapshotIds.some(key => !sourceIds.includes(key)) || snapshots.some(saved => !object(saved) || !agrees(saved, relations[sourceIds.indexOf(saved.billingId)])))) {
          notice('MERGED_SNAPSHOT_UNRESOLVED', '合併文件保存版本的原單快照與來源歸屬不一致，未以目前原單金額代替歷史金額。', [documentId]); continue;
        }
        if (!snapshots.length) notice('MERGED_SNAPSHOT_MISSING', '部分合併文件版本未保存可讀的原單金額快照；只列原單關聯，該版金額標示未記錄。', [documentId]);
        const source = {collection: 'meta.externalBillingDocuments', id: documentId}, details = commonDetails(row);
        details.push(pair('文件版本', String(row.revision)), pair('文件範圍', '本案場 ' + selected.length + ' 張原單；整份文件共 ' + sourceIds.length + ' 張原單'), pair('文件性質', '合併呈現既有原單，未新增請款或收款。'));
        const lineage = [];
        for (const relation of selected) {
          const stored = snapshots.find(saved => saved.billingId === relation.row.id);
          const saved = stored && object(stored.anchors) ? money(stored.anchors, ['grossTotal'], source) : {value: null};
          const number = text(stored ? stored.number : relation.row.number) || '單號未填';
          details.push(pair('本案場原單 ' + number, stored ? '該版保存含稅額 ' + moneyText(saved.value) : '該版本原單金額未記錄'));
          lineage.push(pair(stored ? '該版原請款單' : '連結原請款單', number));
        }
        if (text(row.archiveReason)) details.push(pair('解除原因', row.archiveReason));
        if (dateValue(row.archivedAt)) details.push(pair('解除分組時間', row.archivedAt));
        const currentVersion = row === current;
        emit('merged_document', row, {source, sourceIds: [documentId, ...sourceIds], title: '合併請款文件 · 第 ' + row.revision + ' 版',
          date: date(row, 'documentDate', source), dateLabel: '文件日期', status: !currentVersion ? state('superseded', '保存的歷史版本') : row.status === 'archived' ? state('archived', '已解除分組', 'warning') : row.status === 'active' ? state('active', '已確認文件') : state('draft', '文件草稿', 'warning'),
          amountLabel: '各原單分列；不另計合併總額', amountDisplay: 'per_source', lineage, details}, String(row.revision));
      }
    }

    const allowanceCandidates = new Map(), uncertainPosts = new Set(), reversals = new Map();
    for (const [allowanceId, candidates] of allowanceIndex) {
      const relevant = candidates.some(row => Array.isArray(row.sourceBillingIds) && row.sourceBillingIds.some(key => (billIndex.get(id(key)) || []).some(claimsProject)) || Array.isArray(row.allocations) && row.allocations.some(claimsProject));
      if (!relevant) continue;
      const row = candidates[0], allocations = Array.isArray(row.allocations) ? row.allocations : [], sourceIds = Array.isArray(row.sourceBillingIds) ? row.sourceBillingIds : [];
      let bad = candidates.length !== 1 || row.schema !== 'kushe.billing.allowances.v1' || !['post', 'reverse'].includes(row.eventType) || !allocations.length || sourceIds.length !== allocations.length || sourceIds.some(key => !id(key)) || new Set(sourceIds).size !== sourceIds.length;
      const parts = [];
      for (const allocation of allocations) {
        if (!object(allocation)) { bad = true; continue; }
        const relation = related(allocation);
        if (relation.error || !sourceIds.includes(allocation.billingId) || !object(allocation.reductions)) bad = true;
        else parts.push({allocation, relation});
      }
      if (new Set(allocations.map(part => part?.billingId)).size !== allocations.length) bad = true;
      if (row.scope === 'billing' && (sourceIds.length !== 1 || row.billingId !== sourceIds[0]) || !['billing', 'external-document'].includes(row.scope)) bad = true;
      if (row.scope === 'external-document') {
        const docs = documentIndex.get(id(row.externalDocumentId)) || [];
        if (docs.length !== 1 || !Array.isArray(docs[0].sourceIds) || signature(unique(docs[0].sourceIds)) !== signature(unique(sourceIds)) || own(row, 'externalDocumentRevision') && row.externalDocumentRevision !== docs[0].revision) bad = true;
      }
      if (bad) {
        if (id(row.reverseOf)) uncertainPosts.add(row.reverseOf);
        notice('ALLOWANCE_SOURCES_UNRESOLVED', '折讓或撤銷的原單、應收與分攤歸屬待核對，未顯示不明金額。', [allowanceId]); continue;
      }
      allowanceCandidates.set(allowanceId, {row, parts});
    }
    for (const [key, value] of allowanceCandidates) {
      const row = value.row;
      if (row.eventType !== 'reverse') continue;
      const original = allowanceCandidates.get(id(row.reverseOf));
      if (!original || original.row.eventType !== 'post' || signature(row.allocations) !== signature(original.row.allocations) || signature(row.sourceBillingIds) !== signature(original.row.sourceBillingIds) || row.scope !== original.row.scope || row.billingId !== original.row.billingId || row.externalDocumentId !== original.row.externalDocumentId || row.approvedGrossReduction !== original.row.approvedGrossReduction || dateValue(row.date) && dateValue(original.row.date) && row.date < original.row.date) {
        uncertainPosts.add(id(row.reverseOf)); allowanceCandidates.delete(key);
        notice('ALLOWANCE_REVERSAL_UNRESOLVED', '撤銷紀錄缺少唯一且一致的原折讓依據，未推定原折讓已撤銷。', [key, id(row.reverseOf)]); continue;
      }
      reversals.set(row.reverseOf, [...(reversals.get(row.reverseOf) || []), key]);
    }
    for (const [postId, keys] of reversals) if (keys.length > 1) {
      uncertainPosts.add(postId); keys.forEach(key => allowanceCandidates.delete(key));
      notice('ALLOWANCE_REVERSAL_DUPLICATE', '同一折讓有重複撤銷來源，暫不判定有效狀態。', [postId, ...keys]);
    }
    for (const {row, parts} of allowanceCandidates.values()) {
      const selected = parts.filter(part => part.relation.projectId === projectId);
      if (!selected.length) continue;
      const source = {collection: 'meta.billingAllowances', id: row.id}, reverse = row.eventType === 'reverse', details = commonDetails(row);
      details.push(pair('原因', text(row.reason) || '未記錄'), pair('核定依據', text(row.reference) || '未記錄'));
      for (const {allocation, relation} of selected) {
        const number = text(relation.billing.number) || '單號未填';
        for (const [key, label] of [['untaxed', '未稅'], ['tax', '稅額'], ['grossTotal', '含稅'], ['retention', '保留款'], ['receivable', '本期應收']]) {
          details.push(pair(number + ' · ' + (reverse ? '原折讓沖回' : '核定減額') + '（' + label + '）', moneyText(money(allocation.reductions, [key], source).value)));
        }
      }
      const saved = parts.length === 1 && !uncertainPosts.has(row.id) ? money(parts[0].allocation.reductions, ['grossTotal'], source) : {value: null, source: null};
      if (saved.source) saved.source.field = 'allocations[0].reductions.grossTotal';
      let status = reverse ? state('reversal', '已保存撤銷事件', 'warning') : reversals.get(row.id)?.length === 1 ? state('reversed', '此折讓已撤銷') : state('posted', '已保存正式折讓');
      if (uncertainPosts.has(row.id)) status = state('review', '撤銷關聯待核對', 'warning');
      emit('allowance', row, {source, sourceIds: [row.id, ...row.sourceBillingIds, ...(reverse ? [row.reverseOf] : [])], title: reverse ? '撤銷正式折讓' : '正式議價／折讓', date: date(row, 'date', source), dateLabel: reverse ? '撤銷入帳日期' : '折讓入帳日期', status,
        amount: saved.value, amountSource: saved.source, amountDisplay: parts.length > 1 ? 'per_source' : saved.value === null ? 'unknown' : 'value', amountLabel: parts.length === 1 ? reverse ? '保存的折讓沖回額' : '保存的含稅折讓額' : '逐原單分列保存的核定金額', lineage: selected.map(part => pair('原請款單', text(part.relation.billing.number) || '單號未填')), details});
    }

    function receiptEvents(rows, type, collectionName) {
      const rowIndex = index(rows);
      for (const [key, candidates] of rowIndex) {
        if (!candidates.some(relevantRelation)) continue;
        const row = candidates[0], relation = related(row);
        if (candidates.length !== 1 || relation.error || type === 'retention_receipt' && row.retentionReceiptId && row.retentionReceiptId !== key) {
          notice('RECEIPT_SOURCE_UNRESOLVED', '收款紀錄的識別或原單歸屬待核對，未借用其他案場的金額。', [key]); continue;
        }
        if (relation.projectId !== projectId) continue;
        const source = {collection: collectionName, id: key}, saved = money(row, type === 'receipt' ? ['amount', 'cashAmount'] : ['amount'], source), details = commonDetails(row);
        if (text(row.paymentMethod)) details.push(pair('收款方式', row.paymentMethod));
        addMoney(details, row, ['settlementAmount'], '保存的應收沖銷額', source);
        addMoney(details, row, ['deductionAmount'], '保存的客戶扣款額', source);
        addMoney(details, row, ['fee'], '保存的手續費', source);
        addMoney(details, row, ['netAmount'], '保存的銀行淨入帳額', source);
        const bankId = alias(row, ['bankId', 'bankAccountId']);
        const bank = !bankId.invalid && banks.get(bankId.value)?.length === 1 ? banks.get(bankId.value)[0] : null;
        if (bank) details.push(pair('銀行帳戶', text(bank.name) || '帳戶名稱未填'));
        if (Array.isArray(row.deductions)) row.deductions.filter(object).forEach((deduction, i) => details.push(pair('客戶扣款 ' + (i + 1), [text(deduction.category), moneyText(money(deduction, ['amount'], source).value), text(deduction.note)].filter(Boolean).join(' · '))));
        const cash = row.collectionType === 'employee_cash', pending = cash && row.handoverStatus !== 'completed';
        if (cash) details.push(pair('代收繳回狀態', pending ? '現金待繳回；不代表銀行已入帳' : '已記錄繳回'), pair('代收日期', dateValue(row.collectedAt) || '未記錄'));
        if (row.chequeId) details.push(pair('支票兌現收款', text(row.chequeNumber) || '票號未記錄'));
        emit(type, row, {source, sourceIds: [key, relation.ar.id, relation.billing.id], title: type === 'retention_receipt' ? '保留款收回' : row.chequeId ? '支票兌現收款' : cash ? '員工現金代收' : '一般收款',
          date: date(row, 'date', source), dateLabel: '收款日期', status: savedStatus(row, pending ? state('cash_pending_handover', '現金待繳回', 'warning') : state('recorded', '已保存收款紀錄')),
          amount: saved.value, amountSource: saved.source, amountLabel: type === 'retention_receipt' ? '保存的保留款收回額' : '保存的實收金額', lineage: billLineage(relation), details});
      }
    }
    receiptEvents(receipts, 'receipt', 'receipts');
    receiptEvents(retentionReceipts, 'retention_receipt', 'retentionReceipts');

    const retentionIndex = index(retentionReceipts);
    const chequeRecords = ars.flatMap(ar => Array.isArray(ar.receivableCheques) ? ar.receivableCheques.filter(object).map(row => ({row, ar})) : []), chequeIds = new Map();
    for (const entry of chequeRecords) if (id(entry.row.id)) chequeIds.set(entry.row.id, [...(chequeIds.get(entry.row.id) || []), entry]);
    for (const [key, candidates] of chequeIds) {
      if (!candidates.some(entry => claimsProject(entry.ar) || arInfo(id(entry.ar.id)).projectId === projectId)) continue;
      const {row, ar} = candidates[0], relation = arInfo(id(ar.id));
      const retention = row.purpose === 'retention';
      const validKind = retention ? row.schema === 'kushe-retention-cheque-v1' : row.schema === 'kushe-receivable-cheque-v1' && row.purpose === undefined;
      if (candidates.length !== 1 || relation.error || !validKind || !Number.isSafeInteger(row.revision) || row.revision < 1 || !agrees(row, relation) || row.receivableId && row.receivableId !== ar.id || !['pending', 'cleared', 'cancelled'].includes(row.status)) { notice('CHEQUE_SOURCE_UNRESOLVED', '支票識別、保存格式、原單歸屬或狀態待核對，未列為已收款。', [key]); continue; }
      if (relation.projectId !== projectId) continue;
      if (row.status === 'cleared') {
        const linkedReceipts = (retention ? retentionIndex : receiptIndex).get(id(row.receiptId)) || [], linked = linkedReceipts[0];
        if (linkedReceipts.length !== 1 || linked.receivableId !== ar.id || linked.chequeId !== key || related(linked).error ||
            retention && (row.retentionReceiptId !== linked.id || linked.retentionReceiptId !== linked.id ||
              !id(row.bankTransactionId) || row.bankTransactionId !== linked.bankTransactionId ||
              !text(row.number) || row.number !== linked.chequeNumber || !numeric(row.amount) || numeric(row.amount) !== numeric(linked.amount))) {
          notice('CHEQUE_CLEARANCE_UNRESOLVED', '支票標記已兌現，但找不到唯一且一致的實際收款關聯，已略過不明兌現紀錄。', [key, id(row.receiptId)]); continue;
        }
      }
      const source = {collection: 'receivables.receivableCheques', id: key}, saved = money(row, ['amount'], source), details = commonDetails(row);
      details.push(pair('票號', text(row.number) || '票號未填'), pair('票面日期', dateValue(row.dueDate) || '未記錄'), pair('紀錄性質', '票面金額為支票登記；實際兌現的收款另列。'));
      if (dateValue(row.clearedDate)) details.push(pair('已保存的兌現日期', row.clearedDate));
      const status = row.status === 'pending' ? state('pending', '待兌現', 'warning') : row.status === 'cancelled' ? state('cancelled', '已取消／退回', 'warning') : state('cleared', '已兌現；收款另列');
      emit('cheque', row, {source, sourceIds: [key, ar.id, relation.billing.id, id(row.receiptId)], title: (retention ? '保留款支票登記 · ' : '支票登記 · ') + (text(row.number) || '票號未填'), date: date(row, 'receivedDate', source), dateLabel: '收票日期', status,
        amount: saved.value, amountSource: saved.source, amountLabel: '保存的票面金額', lineage: billLineage(relation), details});
    }

    const planGroups = new Map();
    for (const row of plans) if (relevantRelation(row)) planGroups.set(id(row.receivableId), [...(planGroups.get(id(row.receivableId)) || []), row]);
    for (const [arId, records] of planGroups) {
      const rows = [...records].sort((a, b) => Number(a.revision) - Number(b.revision)), relation = arInfo(arId);
      let bad = relation.error || rows.some((row, i) => !id(row.id) || planIndex.get(id(row.id))?.length !== 1 || row.schema !== 'kushe.retention.claim-plan.v1' || related(row).error || !Number.isSafeInteger(row.revision) || row.revision !== i + 1 || row.replacesId !== (rows[i - 1]?.id || '') || typeof row.conditionsConfirmed !== 'boolean' || typeof row.conditionNote !== 'string' || typeof row.claimDate !== 'string' || row.claimDate && !dateValue(row.claimDate));
      if (bad) { notice('RETENTION_CONDITION_UNRESOLVED', '保留款請領條件的來源或修訂鏈不完整，未推定條件已完成。', rows.map(row => id(row.id))); continue; }
      if (relation.projectId !== projectId) continue;
      for (const [i, row] of rows.entries()) {
        const source = {collection: 'meta.retentionClaimPlans', id: row.id}, current = i === rows.length - 1;
        const details = [pair('修訂版次', String(row.revision)), pair('保存的可請領日期', row.claimDate || '未設定'), pair('保存的請領條件', row.conditionNote || '未填寫'), pair('條件確認', row.conditionsConfirmed ? '已勾選請領條件確認' : '尚未確認請領條件'), pair('紀錄用途', '保留款請領規劃')];
        emit('retention_condition', row, {source, sourceIds: [row.id, relation.ar.id, relation.billing.id, id(row.replacesId)], title: row.conditionsConfirmed ? '保留款請領條件確認' : '保留款請領條件更新',
          date: date(row, 'createdAt', source), dateLabel: '規劃儲存時間', status: !current ? state('superseded', '歷史條件版本') : row.conditionsConfirmed ? state('conditions_confirmed', '已確認請領條件') : state('conditions_pending', '條件待確認', 'warning'),
          amountLabel: '條件紀錄，不另計金額', amountDisplay: 'not_applicable', lineage: billLineage(relation), details});
      }
    }

    for (const [name, rows] of [['dailyLogs', logs], ['billings', bills], ['receipts', receipts], ['retentionReceipts', retentionReceipts]]) {
      if (rows.some(row => !id(row.id) && (claimsProject(row) || relevantRelation(row)))) notice('SOURCE_ID_MISSING', '部分相關紀錄缺少來源識別，未建立無法追溯的歷程項目。', [name]);
    }
    for (const [name, rows] of [['meta.externalBillingDocuments', documents], ['meta.billingAllowances', allowances], ['meta.retentionClaimPlans', plans]]) {
      const relevant = row => relevantRelation(row) || [...(Array.isArray(row.sourceIds) ? row.sourceIds : []), ...(Array.isArray(row.sourceBillingIds) ? row.sourceBillingIds : [])].some(key => (billIndex.get(id(key)) || []).some(claimsProject)) || Array.isArray(row.allocations) && row.allocations.some(part => object(part) && relevantRelation(part));
      if (rows.some(row => !id(row.id) && relevant(row))) notice('SOURCE_ID_MISSING', '部分相關歷程缺少來源識別，已略過並保留原資料供核對。', [name]);
    }
    model.events.sort((a, b) => {
      if (!a.date && b.date) return 1;
      if (a.date && !b.date) return -1;
      const time = a.date && b.date ? Date.parse(b.date) - Date.parse(a.date) : 0;
      return time || order(a.id, b.id);
    });
    for (const event of model.events) model.counts[event.type] += 1;
    model.summary = {eventCount: model.events.length, undatedCount: model.events.filter(event => event.date === null).length};
    model.notices.sort((a, b) => order(a.code + JSON.stringify(a.sourceIds), b.code + JSON.stringify(b.sourceIds)));
    model.status = model.notices.length ? 'partial' : 'ready';
    return model;
  }

  window.KusheProjectHistoryModel = Object.freeze({build});
})();
