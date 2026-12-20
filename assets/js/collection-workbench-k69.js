/* K69: homepage collection workbench. View-only projection of verified K59.2/K62.
   No ERP Store writes, no changes to dates or amounts and no network connections.
   Source buttons retain ownership of the original detail/navigation handlers. */
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KusheCollectionsK69=api;
})(typeof window!=='undefined'?window:null,function(root){
  'use strict';
  const kpiKeys=Object.freeze(['month','overdue','missing']);
  const taskKeys=Object.freeze(['confirmedPast','estimatedPast','missing','review','soon']);
  const value=x=>String(x==null?'':x).trim();
  const text=(node,selector)=>value(node?.querySelector(selector)?.textContent);
  function element(doc,tag,cls,content){
    const node=doc.createElement(tag);
    if(cls)node.className=cls;
    if(content!==undefined)node.textContent=value(content);
    return node;
  }
  // Use the same label palette as the customer view. Keep the existing
  // count, amount and the optional partial-payment reminder separate.
  function taskTitle(doc,key,name,count,view){
    const title=element(doc,'span','k69-task-title');
    const tone={confirmedPast:'confirmed-past',estimatedPast:'estimated-past',
      missing:'missing',review:'missing',retention:'retention',soon:'upcoming'};
    let state=count>0?tone[key]:'empty';
    let today=0;
    if(key==='soon'&&count>0){
      const dated=view.querySelectorAll('.k76-due');
      // A stale source must not imply all dates are still in the future.
      if(dated.length!==count)state='missing';
      else{
        today=view.querySelectorAll('.k76-due.k75-today').length;
        if(today===count)state='today';
      }
    }
    const label=element(doc,'span','k75-date-state k75-'+state+' k76-category',name);
    title.append(label);
    if(today)title.append(element(doc,'span','k76-today-count k75-today','含今日 '+today+' 張'));
    return title;
  }
  // Reorder only the mirrored disclosures. Their K62 originals keep the
  // source order and own every amount, reason and disclosure state.
  function groupItems(doc,key,copy,items,subtotals,historyOpen){
    if(key!=='missing'&&key!=='review')return;
    const review=key==='review';
    const headings=new Map([
      ['unknown','收款狀態待核對'],['partial','帳列部分收款'],['settled','帳列已收']
    ]);
    const groups=new Map();
    for(const item of items){
      const data=item.dataset;
      const id=review?data.k70Review:data.k70Customer;
      const title=review?headings.get(id):data.k70CustomerName;
      // A stale asset must leave the original flat list visible, never merge
      // unrelated customers by display name or guess the payment status.
      if(!id||!title)return;
      if(!groups.has(id))groups.set(id,{title,rows:[]});
      const group=groups.get(id);
      if(group.title!==title)return;
      group.rows.push(item);
    }
    copy.querySelector(':scope > h3')?.remove();
    const note=copy.querySelector('.k62-clarification');
    if(review&&note)note.textContent='僅依應收帳面分類，未確認銀行入帳，不列入金額合計。';
    for(const id of (review?headings:groups).keys()){
      const group=groups.get(id);
      if(!group)continue;
      const history=review&&id==='settled';
      const section=element(doc,history?'details':'section','k70-group');
      if(history)section.open=historyOpen??group.rows.some(item=>item.open);
      section.dataset.k70Group=id;
      const header=element(doc,history?'summary':'div','k70-group-head');
      const title=history?'歷史紀錄（帳列已收）':review&&id==='partial'?
        '帳列部分收款｜差額待核對':group.title;
      header.append(
        element(doc,history?'span':'h4','k70-group-title',title),
        element(doc,'span','k70-group-count',group.rows.length+(review?' 筆':' 張'))
      );
      const subtotal=!review&&subtotals.get(id);
      if(subtotal)header.append(element(doc,'strong','k74-subtotal',subtotal));
      section.append(header);
      if(review){
        const hint={
          unknown:'先核對原單、應收與銀行流水，再判斷收款狀態。',
          partial:'請先核對剩餘款項、收款與扣款憑證，再決定是否追款。',
          settled:'本期帳面已收足，請補核來源，避免重複催收。'
        };
        section.append(element(doc,'p','k72-advice',hint[id]));
      }
      section.append(...group.rows);
      copy.append(section);
      group.section=section;
    }
    return groups;
  }
  // Filter only the copies. The original K62 items keep their order and
  // their K77 actions. Never match by display names or parse displayed money.
  function reasonFilters(doc,copy,items,groups,model,prior){
    if(!groups?.size||model?.codes.length!==items.length)return;
    const note=copy.querySelector('.k62-clarification');
    if(!note)return;
    const [all,...reasons]=model.options;
    if(all?.code!=='all'||all.count!==items.length||!reasons.length)return;
    for(const [key,group] of groups){
      const part=all.forCustomer(key);
      group.count=group.section.querySelector('.k70-group-count');
      group.amount=group.section.querySelector('.k74-subtotal');
      if(part?.count!==group.rows.length||part.amount!==group.amount?.textContent)return;
    }
    const labels={
      all:['全部','只篩選下方明細，首頁總額維持不變。'],
      date:['原單日期待核對','請核對請款日期，以及原單與應收的到期日。'],
      unset:['未設定週期','請確認客戶或案場是否約定請款日與放款日。'],
      disabled:['案場已停用週期','此案場不套用放款週期，請以個別合約和原單為準。'],
      cycle:['週期需核對','請核對請款日、結算日與約定放款日。'],
      other:['其他待核對','請逐張查看原單，確認客戶、案場與付款條件。']
    };
    const bar=element(doc,'div','k78-reasons');
    const result=element(doc,'div','k78-result');
    result.setAttribute('role','status');
    const buttons=new Map();
    function choose(option){
      const code=option.code;
      for(const [name,button] of buttons)button.setAttribute('aria-pressed',String(name===code));
      items.forEach((item,i)=>{item.hidden=code!=='all'&&model.codes[i]!==code;});
      for(const [key,group] of groups){
        const part=option.forCustomer(key);
        group.section.hidden=!part;
        if(!part)continue;
        group.count.textContent=part.count+' 張';
        group.amount.textContent=part.amount;
      }
      const [label,hint]=labels[code];
      result.replaceChildren(
        element(doc,'strong','',label+' · 共 '+option.count+' 張　'+option.amount),
        element(doc,'span','',hint)
      );
    }
    if(reasons.length>1){
      const filters=element(doc,'div','k78-filters');
      filters.setAttribute('role','group');
      filters.setAttribute('aria-label','按待補日期原因篩選');
      for(const option of model.options){
        const button=element(doc,'button','',labels[option.code][0]);
        button.type='button';
        button.dataset.k78Filter=option.code;
        button.append(element(doc,'span','',option.count+' 張'));
        button.addEventListener('click',()=>choose(option));
        buttons.set(option.code,button);
        filters.append(button);
      }
      bar.append(filters);
    }
    bar.append(result);
    choose(reasons.length===1?reasons[0]:reasons.find(o=>o.code===prior)||all);
    note.replaceWith(bar);
  }
  // Disclosure state belongs to these elements only. Never persist customer
  // identifiers, reuse the prior panel's money, or infer a release date.
  const retentionKeys=new WeakMap();
  function retentionRow(doc,list,previous,summary,attach,select){
    if(!summary?.items?.length)return null;
    const oldSlot=previous?.querySelector('#k72-inline-retention');
    const expanded=new Set([...(oldSlot?.querySelectorAll('details[open]')||[])]
      .map(item=>retentionKeys.get(item)));
    const button=element(doc,'button','k69-task-row');
    button.id='k72-retention';
    button.type='button';
    button.dataset.k72Retention='';
    const slot=element(doc,'div','k69-inline-details');
    slot.id='k72-inline-retention';
    slot.setAttribute('role','region');
    slot.setAttribute('aria-labelledby',button.id);
    button.setAttribute('aria-controls',slot.id);
    button.append(taskTitle(doc,'retention','保留款待收',summary.items.length),
      element(doc,'span','k69-task-count',summary.items.length+' 張'),
      element(doc,'strong','k69-task-amount',summary.amount),
      element(doc,'span','k69-task-arrow','›'));
    slot.append(element(doc,'p','k62-clarification',
      '僅列來源可核對的未收保留款。請依合約與驗收條件確認返還日，不列入本期逾期或預計收款。'));
    for(const row of summary.items){
      const item=element(doc,'details','k62-item k72-item');
      retentionKeys.set(item,row.key);
      item.open=expanded.has(row.key);
      const line=element(doc,'summary');
      const origin=element(doc,'span');
      origin.append(element(doc,'strong','',row.customer+'｜'+row.project),
        element(doc,'small','',row.sourceNo?'原單 '+row.sourceNo:'原單編號待核對'));
      const state=element(doc,'span','k72-balance',row.amount);
      state.append(element(doc,'small','',row.closed?'本期已收足':'本期尚未收足'));
      line.append(origin,state);
      const facts=element(doc,'div','k62-facts');
      if(row.date)facts.append(element(doc,'p','','請款日 '+row.date));
      facts.append(element(doc,'p','','保留款原額 '+row.original+'｜已收回 '+row.released));
      attach?.(facts,row,'retention');
      item.append(line,facts);
      slot.append(item);
    }
    function show(open){
      slot.hidden=!open;
      button.setAttribute('aria-expanded',String(open));
      button.setAttribute('aria-pressed',String(open));
    }
    show(Boolean(oldSlot&&!oldSlot.hidden));
    button.addEventListener('click',()=>select(button,slot.hidden));
    list.append(button,slot);
    return {slot,show};
  }
  // K62 already validated the calendar dates. Compare its ISO day strings,
  // without a second clock read or assuming a forecast is a contractual date.
  function dateBadge(doc,item,today){
    const badge=(state,label)=>element(doc,'span','k75-date-state k75-'+state,label);
    if(item.kind==='missing')return badge('missing','待補日期依據');
    const forecast=item.kind==='estimated';
    if(!today||!item.due||(!forecast&&item.kind!=='confirmed'))
      return badge('missing','日期待核對');
    if(item.due<today)return forecast?badge('estimated-past','預估日已過'):badge('confirmed-past','約定日已過');
    if(item.due===today)return badge('today',forecast?'今日預估放款':'今日到期');
    return badge('upcoming',forecast?'預估日未到':'尚未到期');
  }
  // Keep grouping and open state keyed by identity, even for namesakes.
  const customerKeys=new WeakMap();
  function customerPanel(doc,list,heading,previous,view,attach){
    if(!view?.groups?.length)return;
    const expanded=new Set([...(previous?.querySelectorAll('.k74-customer[open]')||[])]
      .map(node=>customerKeys.get(node)));
    const panel=element(doc,'section','k74-customers');
    panel.id='k74-customers';
    const intro=element(doc,'div','k74-overview');
    intro.append(element(doc,'strong','',view.groups.length+' 家客戶 · '+view.count+' 張未收原單'),
      element(doc,'strong','k74-total',view.total));
    panel.append(intro,element(doc,'p','k74-caption',
      '列出各月份可核對的本期未收款，含待補日期原單。未計入保留款與來源待核對項目。'));
    for(const group of view.groups){
      const details=element(doc,'details','k74-customer');
      customerKeys.set(details,group.key);
      details.open=expanded.has(group.key);
      const summary=element(doc,'summary');
      summary.append(element(doc,'strong','k74-name',group.name),
        element(doc,'span','k74-count',group.items.length+' 張'),
        element(doc,'strong','k74-amount',group.amount));
      details.append(summary);
      for(const item of group.items){
        const line=element(doc,'div','k74-original');
        const origin=element(doc,'div','k74-origin');
        const trace=item.sourceNo?'原單 '+item.sourceNo:'原單編號待核對';
        const project=element(doc,'div','k75-project');
        project.append(element(doc,'strong','',item.project||'案場待核對'),dateBadge(doc,item,view.today));
        origin.append(project,
          element(doc,'small','',trace+(item.billingDate?' · 請款 '+item.billingDate:'')));
        const badge=element(doc,'div','k74-balance');
        badge.append(element(doc,'strong','',item.amount));
        if(item.due&&(item.kind==='confirmed'||item.kind==='estimated'))
          badge.append(element(doc,'small','',(item.kind==='estimated'?'週期預估 ':'約定到期 ')+item.due));
        line.append(origin,badge);
        if(item.invoice)line.append(element(doc,'small','k74-source-note',item.invoice+' · '+item.reason));
        attach?.(line,item,'customer');
        details.append(line);
      }
      panel.append(details);
    }
    list.id='k74-tasks';
    const controls=element(doc,'div','k74-switch');
    controls.setAttribute('role','group');
    controls.setAttribute('aria-label','收款清單顯示方式');
    const tasks=element(doc,'button','','依待辦');
    const customers=element(doc,'button','','依客戶');
    function choose(byCustomer){
      tasks.setAttribute('aria-pressed',String(!byCustomer));
      customers.setAttribute('aria-pressed',String(byCustomer));
      list.hidden=byCustomer;
      panel.hidden=!byCustomer;
      heading.querySelector('h3').textContent=byCustomer?'客戶未收款':'收款待辦清單';
      heading.querySelector('p').textContent=byCustomer?'點選客戶展開原單，依未收金額排序':'點選分類查看明細，再點一次收合';
    }
    for(const [control,target] of [[tasks,list],[customers,panel]]){
      control.type='button';
      control.id=target.id+'-toggle';
      control.setAttribute('aria-controls',target.id);
      control.addEventListener('click',()=>choose(target===panel));
      controls.append(control);
    }
    heading.after(controls);
    list.after(panel);
    choose(previous?.querySelector('#k74-customers-toggle')?.getAttribute('aria-pressed')==='true');
  }
  function mount(target){
    const host=typeof target==='string'?root?.document?.querySelector(target):target;
    if(!host||host.id!=='dashboard'||!host.ownerDocument||!host.querySelector)return false;
    const previous=host.querySelector(':scope > #k69-collection-workbench');
    host.querySelectorAll(':scope > .k69-tool-button[data-k69-tool]').forEach(button=>button.remove());
    const summary=host.querySelector(':scope > .k592-panel');
    const review=host.querySelector(':scope > .k62-panel');
    const priority=host.querySelector(':scope > .k63-panel');
    const otherTools=host.querySelector(':scope > .k593-panel');
    const coverage=host.querySelector(':scope > .k59-coverage-panel');
    const toolEntries=[
      {key:'summary',title:'原單金額明細',panel:summary},
      {key:'coverage',title:'日期分類與來源核對',panel:coverage,
        control:summary?.querySelector('[data-k592-original]')},
      {key:'priority',title:'追蹤優先順序與核對建議',panel:priority},
      {key:'k58',title:'同日預計放款彙總',panel:host.querySelector(':scope > .k58-panel'),
        control:otherTools?.querySelector('[data-k593-target="k58"]')},
      {key:'k50',title:'請款／放款行事曆',panel:host.querySelector(':scope > .k50-calendar-panel'),
        control:otherTools?.querySelector('[data-k593-target="k50"]')},
      {key:'k57',title:'預計與實際收款對照',panel:host.querySelector(':scope > .k57-panel'),
        control:otherTools?.querySelector('[data-k593-target="k57"]')}
    ];
    const toolMap=new Map(toolEntries.map(entry=>[entry.key,entry]));
    const kpiNodes=[...(summary?.querySelectorAll('.k592-tiles [data-k592-select]')||[])];
    const taskNodes=[...(review?.querySelectorAll('.k62-grid [data-k62-select]')||[])];
    const kpis=new Map(kpiNodes.map(node=>[node.dataset.k592Select,node]));
    const tasks=new Map(taskNodes.map(node=>[node.dataset.k62Select,node]));
    const details=review?.querySelector('[data-k62-details]');
    const views=new Map([...(details?.querySelectorAll('[data-k62-view]')||[])]
      .map(node=>[node.dataset.k62View,node]));
    // The original review is kept as a direct dashboard child so K62 can
    // replace it and retain the selected category and native item open state.
    const valid=Boolean(summary&&review&&priority&&otherTools&&details&&
      toolEntries.every(e=>e.panel&&(!['coverage','k58','k50','k57'].includes(e.key)||e.control))&&
      priority.querySelectorAll('[data-k63-category]').length===5&&
      views.size===taskKeys.length&&
      taskKeys.every(key=>views.has(key)&&!views.get(key).querySelector(
        'button,input,select,textarea,a,[id],[contenteditable]'))&&
      kpiNodes.length===4&&taskNodes.length===5&&kpis.size===4&&tasks.size===5&&
      kpiKeys.every(key=>kpis.has(key)&&text(kpis.get(key),'span')&&text(kpis.get(key),'strong'))&&
      taskKeys.every(key=>tasks.has(key)&&text(tasks.get(key),'span')&&
        text(tasks.get(key),'strong')&&/^\d+\s*張/.test(text(tasks.get(key),'small'))));
    if(!valid){
      // Fail open to untouched original K59/K62/K63 UI; never display invented totals.
      previous?.remove();
      host.classList.remove('k69-enterprise','k68-workbench');
      delete host.dataset.k69DetailsOpen;
      delete host.dataset.k69SourceOpen;
      delete host.dataset.k69ActiveTool;
      return false;
    }
    summary.id='k69-source-panels-dashboard';
    const doc=host.ownerDocument;
    const box=element(doc,'section','k69-workbench');
    box.id='k69-collection-workbench';
    box.setAttribute('aria-label','K69 工程款收款工作台');
    const head=element(doc,'header','k69-header');
    const heading=element(doc,'div','k69-heading');
    heading.append(
      element(doc,'h2','k69-title','工程款收款工作台'),
      element(doc,'p','k69-lead','本月資金預估、原單到期與待核對工作集中管理')
    );
    const sourceToggle=element(doc,'button','k69-source-toggle','展開進階核對工具');
    sourceToggle.type='button';
    sourceToggle.setAttribute('aria-controls',toolEntries.map(entry=>'k70-tool-'+entry.key).join(' '));
    head.append(heading);
    const kpisRegion=element(doc,'div','k69-kpis');
    kpisRegion.setAttribute('aria-label','三項關鍵收款指標');
    kpiKeys.forEach(key=>{
      const origin=kpis.get(key);
      const tile=element(doc,'div','k69-kpi');
      tile.dataset.k69Kpi=key;
      tile.append(
        element(doc,'span','k69-kpi-label',text(origin,'span')),
        element(doc,'strong','k69-kpi-value',text(origin,'strong')),
        element(doc,'small','k69-kpi-hint',text(origin,'small'))
      );
      kpisRegion.append(tile);
    });
    const listHeader=element(doc,'div','k69-list-head');
    const listHeading=element(doc,'div','k69-list-heading');
    listHeading.append(
      element(doc,'h3','','收款待辦清單'),
      element(doc,'p','','點選分類查看明細，再點一次收合')
    );
    const goAr=element(doc,'button','k69-go-ar','前往應收帳款');
    goAr.type='button';
    goAr.addEventListener('click',()=>root?.KushePhase1?.navigate?.('receivables'));
    listHeader.append(listHeading,goAr);
    const list=element(doc,'div','k69-list');
    function revealSelection(button){
      if(button.getAttribute('aria-expanded')!=='true')return;
      // Closing the previous row may have pulled the selection above the
      // sticky header. Keep some room for its contents on a small screen.
      const rect=button.getBoundingClientRect();
      const frame=host.closest('.page-frame')?.getBoundingClientRect();
      const bar=doc.querySelector('#appShell .topbar')?.getBoundingClientRect();
      const top=Math.max(0,frame?.top||0,bar?.bottom||0);
      const bottom=Math.min(doc.documentElement.clientHeight,frame?.bottom||Infinity);
      if(rect.top<top||rect.bottom>bottom-120)
        button.scrollIntoView({block:'center',behavior:'instant'});
    }
    list.setAttribute('role','group');
    list.setAttribute('aria-label','原單核對分類');
    const columns=element(doc,'div','k69-columns');
    columns.setAttribute('aria-hidden','true');
    ['待辦分類','筆數','未收金額',''].forEach(v=>columns.append(element(doc,'span','',v)));
    list.append(columns);
    const rendered=new Map(),slots=new Map();
    const api=root?.KushePaymentReviewK62;
    const byCustomer=api?.customersFor?.(review);
    const attach=api?.actionsFor?.(review);
    const subtotals=new Map((byCustomer?.groups||[]).map(g=>[g.key,g.missing]));
    let historyOpen=previous?.querySelector('#k69-inline-review details[data-k70-group="settled"]')?.open;
    let priorReason=previous?.querySelector('#k69-inline-missing [data-k78-filter][aria-pressed="true"]')?.dataset.k78Filter;
    const restoreFilterFocus=previous?.contains(doc.activeElement)&&doc.activeElement?.hasAttribute('data-k78-filter');
    let retention;
    function sync(){
      const selected=value(review.dataset.k62Selected);
      const view=views.get(selected);
      const active=Boolean(view&&!details.hidden&&!view.hidden);
      if(active)retention?.show(false);
      host.dataset.k69DetailsOpen=String(active||Boolean(retention&&!retention.slot.hidden));
      rendered.forEach((node,key)=>{
        const selectedRow=key===selected&&active;
        const slot=slots.get(key);
        node.setAttribute('aria-pressed',String(selectedRow));
        node.setAttribute('aria-expanded',String(selectedRow));
        slot.hidden=!selectedRow;
        if(key==='review'){
          const history=slot.querySelector('details[data-k70-group="settled"]');
          if(history)historyOpen=history.open;
        }
        slot.replaceChildren();
        if(!selectedRow)return;
        // K62 owns every source label, date, amount and disclosure state.
        // Its verified read-only view contains only native details and text.
        // Mirror that exact markup in the selected row's adjacent slot, never
        // move the upstream nodes out of their panel or duplicate source IDs.
        const copy=view.cloneNode(true);
        copy.removeAttribute('data-k62-view');
        copy.hidden=false;
        const originals=[...view.querySelectorAll('details.k62-item')];
        const projected=[...copy.querySelectorAll('details.k62-item')];
        projected.forEach((item,i)=>{
          const original=originals[i];
          item.removeAttribute('data-k62-item');
          item.open=original.open;
          if(key!=='review')attach?.(item.querySelector('.k62-facts'),original,'task');
          const gap=key==='review'&&api?.gapFor?.(original);
          function mirror(){
            original.open=item.open;
            if(!gap)return;
            item.querySelector('.k74-gap')?.remove();
            if(item.open)item.querySelector('.k62-facts')?.prepend(element(doc,'p','k74-gap',
              '帳列差額 '+gap+'｜舊收款待核對，不列計。請先查是否另行結清。'));
          }
          if(item.open&&gap)mirror();
          item.addEventListener('toggle',mirror);
        });
        const groups=groupItems(doc,key,copy,projected,subtotals,historyOpen);
        if(key==='missing')reasonFilters(doc,copy,projected,groups,api?.reasonsFor?.(review),priorReason);
        slot.appendChild(copy);
      });
    }
    taskKeys.forEach(key=>{
      const source=tasks.get(key);
      const name=text(source,'span'),amount=text(source,'strong');
      const note=text(source,'small');
      const count=(note.match(/^(\d+)\s*張/)||[])[1];
      const button=element(doc,'button','k69-task-row');
      button.type='button';
      button.dataset.k69Task=key;
      button.id='k69-task-'+key;
      const slot=element(doc,'div','k69-inline-details');
      slot.id='k69-inline-'+key;
      slot.hidden=true;
      slot.setAttribute('role','region');
      slot.setAttribute('aria-labelledby',button.id);
      button.setAttribute('aria-controls',slot.id);
      button.setAttribute('aria-pressed','false');
      button.setAttribute('aria-expanded','false');
      button.append(
        taskTitle(doc,key,name,Number(count),views.get(key)),
        element(doc,'span','k69-task-count',count+(key==='review'?' 筆':' 張')),
        element(doc,'strong','k69-task-amount',key==='review'?'不列計':amount),
        element(doc,'span','k69-task-arrow','›')
      );
      if(key==='review'){
        const count=views.get(key).querySelectorAll('[data-k70-review="partial"]').length;
        if(count)button.querySelector('.k69-task-title').append(
          element(doc,'span','k74-alert','差額待核對 '+count+' 筆'));
      }
      button.title=key==='review'?'來源或金額尚待核對，不列入金額合計':note;
      button.addEventListener('click',()=>{
        source.click(); // Original K62 handler owns the disclosure and source details.
        sync();
        revealSelection(button);
      });
      list.append(button,slot);
      rendered.set(key,button);
      slots.set(key,slot);
    });
    retention=retentionRow(doc,list,previous,api?.retentionFor?.(review),attach,
      (button,open)=>{
        const selected=value(review.dataset.k62Selected);
        if(open&&selected)tasks.get(selected)?.click();
        retention.show(open);
        sync();
        revealSelection(button);
      });
    const note=element(doc,'p','k69-footnote',
      '分類可能重疊，金額不可相加。週期預估不代表已確認逾期；實際收款以原單、應收與銀行核對為準。');
    // The compact workbench owns the entry points, not the financial logic.
    // Source panels stay direct children of dashboard and retain their original
    // handlers and native open states; only the explicitly selected tool is shown.
    const toolsFooter=element(doc,'div','k69-tools-footer');
    const toolButtons=new Map();
    toolEntries.forEach(entry=>{
      if(!entry.panel.id)entry.panel.id='k69-tool-source-'+entry.key;
      const button=element(doc,'button','k69-tool-button',entry.title);
      button.type='button';
      button.id='k70-tool-'+entry.key;
      button.hidden=true;
      button.dataset.k69Tool=entry.key;
      button.setAttribute('aria-controls',entry.panel.id);
      button.setAttribute('aria-expanded','false');
      button.addEventListener('click',()=>{
        host.dataset.k69ActiveTool=host.dataset.k69ActiveTool===entry.key?'':entry.key;
        showSource();
        revealSelection(button);
      });
      toolButtons.set(entry.key,button);
    });
    toolsFooter.append(sourceToggle);
    box.append(head,kpisRegion,listHeader,list,note,toolsFooter);
    customerPanel(doc,list,listHeading,previous,byCustomer,attach);
    const openBefore=host.dataset.k69SourceOpen==='true';
    const toolBefore=value(host.dataset.k69ActiveTool);
    function showSource(){
      const open=host.dataset.k69SourceOpen==='true';
      const chosen=open&&toolMap.has(host.dataset.k69ActiveTool)?host.dataset.k69ActiveTool:'';
      host.dataset.k69ActiveTool=chosen;
      sourceToggle.textContent=open?'收合進階核對工具':'展開進階核對工具';
      sourceToggle.setAttribute('aria-expanded',String(open));
      host.dataset.k68Advanced=String(chosen==='priority');
      toolEntries.forEach(entry=>{
        const selected=entry.key===chosen;
        const button=toolButtons.get(entry.key);
        button.hidden=!open;
        button.setAttribute('aria-expanded',String(selected));
        // Forward only the existing K59.2 and K59.3 disclosure actions; never
        // synthesize source data or replace any of their control handlers.
        if(entry.control){
          const was=entry.key==='coverage'?!entry.panel.hidden:
            entry.control.getAttribute('aria-expanded')==='true';
          if(was!==selected)entry.control.click();
        }
      });
      if(chosen==='summary'&&!summary.dataset.k592Selection)kpis.get('month')?.click();
      if(chosen==='priority'&&!priority.dataset.k63Selection)
        priority.querySelector('[data-k63-category="confirmedPast"]')?.click();
    }
    sourceToggle.addEventListener('click',()=>{
      host.dataset.k69SourceOpen=host.dataset.k69SourceOpen==='true'?'false':'true';
      showSource();
    });
    // No replacement of K59.2/K62/K63 source nodes. Moving them preserves all
    // original event handlers; selected read-only details are projected inline.
    const footer=host.querySelector(':scope > .page-footer');
    previous?.remove();
    if(footer)host.insertBefore(box,footer);
    else host.appendChild(box);
    // Remounts use :scope > selectors. Each tool and its original panel must
    // remain adjacent direct children, even after a dashboard refresh.
    let cursor=box;
    toolEntries.forEach(entry=>{
      const button=toolButtons.get(entry.key);
      cursor.insertAdjacentElement('afterend',button);
      button.insertAdjacentElement('afterend',entry.panel);
      cursor=entry.panel;
    });
    cursor.after(review,otherTools);
    // Marker is applied only after all source projections and actions are ready.
    host.classList.add('k69-enterprise');
    host.dataset.k69SourceOpen=String(openBefore);
    host.dataset.k69ActiveTool=toolBefore;
    showSource();
    sync();
    priorReason=undefined;
    if(restoreFilterFocus)box.querySelector('[data-k78-filter][aria-pressed="true"]')?.focus({preventScroll:true});
    return true;
  }
  return Object.freeze({mount});
});
