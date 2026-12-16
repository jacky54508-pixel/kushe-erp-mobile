/* K50 — customer/project billing cadence. No storage, network, or accounting writes. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KushePaymentCalendar=api;
})(typeof window!=='undefined'?window:null,function(){
  'use strict';
  const allowedAdjust=['none','previous-weekday','next-weekday'];
  function isDate(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}
  function dayOf(month,day){
    if(!/^\d{4}-\d{2}$/.test(month))throw Error('月份格式不正確');
    const year=Number(month.slice(0,4)),m=Number(month.slice(5));
    if(m<1||m>12)throw Error('月份格式不正確');
    const last=new Date(Date.UTC(year,m,0)).getUTCDate();
    if(day==='EOM')return last;
    const d=Number(day);
    if(!Number.isInteger(d)||d<1||d>31)throw Error('日期只能是 1～31 或月底');
    return Math.min(d,last);
  }
  function iso(year,month,day){return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');}
  function monthShift(value,offset){
    if(!/^\d{4}-\d{2}$/.test(value))throw Error('月份格式不正確');
    const date=new Date(Date.UTC(Number(value.slice(0,4)),Number(value.slice(5))-1+offset,1));
    return iso(date.getUTCFullYear(),date.getUTCMonth()+1,1).slice(0,7);
  }
  function dateFor(month,day){return month+'-'+String(dayOf(month,day)).padStart(2,'0');}
  function weekdayShift(date,mode){
    if(!isDate(date))throw Error('日期格式不正確');
    if(mode==='none')return date;
    if(!allowedAdjust.includes(mode))throw Error('工作日設定無效');
    const t=new Date(date+'T12:00:00Z'),w=t.getUTCDay();
    if(w===0)t.setUTCDate(t.getUTCDate()+(mode==='previous-weekday'?-2:1));
    if(w===6)t.setUTCDate(t.getUTCDate()+(mode==='previous-weekday'?-1:2));
    return t.toISOString().slice(0,10);
  }
  function dayList(value){
    if(typeof value!=='string'||!value.trim())return [];
    const list=value.split(',').map(x=>x.trim()).filter(Boolean);
    if(list.length>5||new Set(list).size!==list.length)throw Error('請款日不能重複，最多 5 期');
    list.forEach(day=>dayOf('2026-01',day));
    return list;
  }
  function normalize(input){
    if(!input||input.enabled===false||input.enabled==='false'||input.enabled==='')return null;
    const cutoffs=dayList(input.cutoffs);
    const payments=dayList(input.payments);
    if(!cutoffs.length||cutoffs.length!==payments.length)throw Error('請款日和對應放款日必須逐期一致');
    const offset=Number(input.monthOffset);
    if(!Number.isInteger(offset)||offset<0||offset>12)throw Error('放款月份需設定在當月至 12 個月後');
    const weekend=input.weekend||'none';
    if(!allowedAdjust.includes(weekend))throw Error('假日調整設定無效');
    const reminder=Number(input.reminderDays??3);
    if(!Number.isInteger(reminder)||reminder<0||reminder>30)throw Error('提醒天數必須是 0～30');
    return {schema:'kushe-payment-calendar-v1',enabled:true,cutoffs:cutoffs.join(','),
      payments:payments.join(','),monthOffset:offset,weekend,reminderDays:reminder,
      note:String(input.note||'').trim().slice(0,500)};
  }
  function effective(project,customer){
    // Legacy projects with no explicitly saved K50 choice must remain unconfigured.
    if(!project || !Object.prototype.hasOwnProperty.call(project,'paymentCalendarMode'))return null;
    if(project.paymentCalendarMode==='override')return normalize(project.paymentCalendar);
    if(project.paymentCalendarMode==='inherit')return normalize(customer?.paymentCalendar);
    return null;
  }
  function entries(config,month){
    const value=normalize(config);
    if(!value)return [];
    const cutoffs=dayList(value.cutoffs),payments=dayList(value.payments);
    return cutoffs.map((cutoff,index)=>{
      const billingDate=dateFor(month,cutoff),paymentMonth=monthShift(month,value.monthOffset);
      let expected=dateFor(paymentMonth,payments[index]);
      // A same-month payment must not precede the billing cutoff; roll forward to next month.
      if(value.monthOffset===0&&expected<billingDate)expected=dateFor(monthShift(month,1),payments[index]);
      return {index:index+1,billingDate,expectedPaymentDate:weekdayShift(expected,value.weekend),
        rawPaymentDate:expected,reminderDays:value.reminderDays,needsHolidayConfirmation:true,
        note:value.note};
    });
  }
  function snapshot(project,customer,month){return entries(effective(project,customer),month)}
  // K61 read-only suggestion: legacy projects remain UNCONFIGURED in Store/K50;
  // a customer's configured cycle may be shown ONLY as an unconfirmed estimate.
  function proposalRule(project,customer){
    if(!project||!customer)return null;
    if(!Object.prototype.hasOwnProperty.call(project,'paymentCalendarMode')){
      const rule=normalize(customer.paymentCalendar);
      return rule?{rule,provisional:true,scope:'customer-legacy'}:null;
    }
    const rule=effective(project,customer);
    return rule?{rule,provisional:false,
      scope:project.paymentCalendarMode==='override'?'project':'customer'}:null;
  }
  function propose(project,customer,issued){
    if(!isDate(issued))return null;
    try{
      const source=proposalRule(project,customer);
      if(!source)return null;
      const month=issued.slice(0,7);
      // First eligible builder submission deadline, never the issue day unless it is exact.
      const matching=[...entries(source.rule,month),
        ...entries(source.rule,monthShift(month,1))]
        .filter(e=>e.billingDate>=issued&&isDate(e.expectedPaymentDate)&&
          e.expectedPaymentDate>=issued)
        .sort((a,b)=>a.billingDate.localeCompare(b.billingDate)||
          a.expectedPaymentDate.localeCompare(b.expectedPaymentDate));
      if(!matching.length)return null;
      const selected=matching[0],exact=issued===selected.billingDate;
      return {
        billingDate:selected.billingDate,expectedPaymentDate:selected.expectedPaymentDate,
        provisional:source.provisional,scope:source.scope,exactCutoff:exact,
        note:source.provisional?
          '案場尚未確認沿用建商週期；僅供暫估，請核對建商實際請款批次':
          exact?'依已設定建商週期暫估，非建商核定放款日':
          '請款日期不是截止日；請核對實際歸屬批次與放款約定'
      };
    }catch(_){
      // Invalid schedule, ambiguous date or disabled rule must not fabricate a date.
      return null;
    }
  }

  function safe(text){return String(text??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
  function fields(value,kind,editing=false){
    const input=kind==='project'?(value?.paymentCalendar||null):value?.paymentCalendar;
    const mode=kind==='project'?(value?.paymentCalendarMode||(editing?'unset':'inherit')):(input?'override':'disabled');
    const cfg=input||{cutoffs:'5,25',payments:'15,30',monthOffset:1,weekend:'none',reminderDays:3,note:''};
    const prefix=kind==='project'?'案場':'客戶';
    return '<section class="k50-calendar-fields" data-k50-kind="'+kind+'"><h3>'+prefix+'請款／放款週期</h3>'+
      '<p>固定日期逐期配對，例如每月 5 日請款 → 隔月 15 日放款，25 日 → 隔月 30 日。預計日期僅供提醒，不會直接入帳。</p>'+
      (kind==='project'?'<label><span>設定方式</span><select name="paymentCalendarMode">'+
        (editing&&mode==='unset'?[['unset','尚未設定（保留舊案場）']]:[]).concat([['inherit','沿用建設公司'],['override','此案場另訂'],['disabled','此案場不設定']]).map(([v,t])=>'<option value="'+v+'" '+(mode===v?'selected':'')+'>'+t+'</option>').join('')+
        '</select></label>':'<label><span>是否啟用</span><select name="paymentCalendarMode"><option value="disabled" '+(mode==='disabled'?'selected':'')+'>暫不設定</option><option value="override" '+(mode==='override'?'selected':'')+'>設定請款／放款日</option></select></label>')+
      '<div class="k50-calendar-rule"><label><span>每期請款截止日（逗號分隔）</span><input name="paymentCalendarCutoffs" value="'+safe(cfg.cutoffs||'')+'" placeholder="5,25"></label>'+
      '<label><span>逐期對應放款日</span><input name="paymentCalendarPayments" value="'+safe(cfg.payments||'')+'" placeholder="15,30"></label>'+
      '<label><span>放款月份</span><select name="paymentCalendarOffset">'+[0,1,2,3,4,5,6,12].map(n=>'<option value="'+n+'" '+(Number(cfg.monthOffset)===n?'selected':'')+'>'+(n===0?'當月':n===1?'隔月':'隔 '+n+' 個月')+'</option>').join('')+'</select></label>'+
      '<label><span>週末處理</span><select name="paymentCalendarWeekend">'+[['none','不調整，人工確認'],['previous-weekday','提前至前一工作日'],['next-weekday','順延至下一工作日']].map(([v,t])=>'<option value="'+v+'" '+(cfg.weekend===v?'selected':'')+'>'+t+'</option>').join('')+'</select></label>'+
      '<label><span>提前提醒（日）</span><input type="number" name="paymentCalendarReminder" min="0" max="30" value="'+safe(cfg.reminderDays??3)+'"></label>'+
      '<label class="wide"><span>付款條件備註</span><input name="paymentCalendarNote" maxlength="500" value="'+safe(cfg.note||'')+'"></label></div>'+
      '<small>國定假日需依建商約定人工核對；既有單據日期、實際收款與銀行帳務均不會改變。</small></section>';
  }
  function read(form){
    const fd=new FormData(form),mode=String(fd.get('paymentCalendarMode')||'disabled');
    if(mode==='disabled')return {mode,calendar:null};
    if(mode==='inherit'||mode==='unset')return {mode,calendar:null};
    if(mode!=='override')throw Error('請選擇付款條件設定方式');
    return {mode,calendar:normalize({enabled:true,cutoffs:String(fd.get('paymentCalendarCutoffs')||''),
      payments:String(fd.get('paymentCalendarPayments')||''),monthOffset:Number(fd.get('paymentCalendarOffset')),
      weekend:String(fd.get('paymentCalendarWeekend')||'none'),
      reminderDays:Number(fd.get('paymentCalendarReminder')),note:String(fd.get('paymentCalendarNote')||'')})};
  }
  function fill(form,config){
    if(!form)return;
    const cfg=normalize(config);
    if(!cfg)return;
    for(const [name,value] of Object.entries({paymentCalendarCutoffs:cfg.cutoffs,paymentCalendarPayments:cfg.payments,
      paymentCalendarOffset:cfg.monthOffset,paymentCalendarWeekend:cfg.weekend,
      paymentCalendarReminder:cfg.reminderDays,paymentCalendarNote:cfg.note})){
      const field=form.elements.namedItem(name);if(field)field.value=value;
    }
  }
  function bind(form,customerProvider){
    if(!form)return;
    const select=form.elements.namedItem('paymentCalendarMode');
    const rule=form.querySelector('.k50-calendar-rule');
    const refresh=()=>{if(rule)rule.hidden=select.value!=='override'};
    select?.addEventListener('change',()=>{if(select.value==='override'&&customerProvider)fill(form,customerProvider());refresh()});
    refresh();
  }
  function todayTaipei(){
    const bits=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
    return bits.year+'-'+bits.month+'-'+bits.day;
  }
  function upcoming(data,now=todayTaipei()){
    if(!isDate(now))throw Error('今天日期無效');
    const customers=new Map((data.customers||[]).map(c=>[c.id,c]));
    const month=now.slice(0,7);
    const result=[];
    for(const project of data.projects||[]){
      const rule=effective(project,customers.get(project.customer));
      if(!rule||project.status==='已完工')continue;
      // A current-month deposit may belong to a previous-month construction bill.
      for(let offset=-Math.max(1,rule.monthOffset);offset<=2;offset++)for(const cycle of entries(rule,monthShift(month,offset))){
        // A schedule expresses expected dates, not a promise that payment happened.
        for(const [kind,date] of [['billing',cycle.billingDate],['payment',cycle.expectedPaymentDate]]){
          const horizon=new Date(now+'T12:00:00Z').getTime(),target=new Date(date+'T12:00:00Z').getTime();
          const days=Math.round((target-horizon)/86400000);
          if(days < -7 || days > 45)continue;
          result.push({projectId:project.id,projectName:project.name,customerName:(typeof window!=='undefined'?window.KuSheERPStore?.customerDisplayName?.(project,project.customerName||'',data):undefined)??(project.customerName||customers.get(project.customer)?.name||''),
            kind,date,days,cycle:cycle.index,reminderDays:cycle.reminderDays,needsHolidayConfirmation:true});
        }
      }
    }
    return result.sort((a,b)=>a.date.localeCompare(b.date)||a.kind.localeCompare(b.kind)||a.projectName.localeCompare(b.projectName,'zh-Hant'));
  }
  function scheduleMarkup(data){
    const items=upcoming(data),soon=items.filter(x=>x.kind==='billing'&&x.days>=0&&x.days<=x.reminderDays),
      payment=items.filter(x=>x.kind==='payment'&&x.days>=0&&x.days<=30),
      late=items.filter(x=>x.kind==='payment'&&x.days<0);
    // K61: expose legacy project opt-in gaps without changing master data.
    // Their schedules are NOT enrolled as actual K50 reminders until confirmed.
    const customerMap=new Map((data.customers||[]).map(c=>[c.id,c]));
    const legacy=(data.projects||[]).filter(p=>
      p&&!Object.prototype.hasOwnProperty.call(p,'paymentCalendarMode')
    ).flatMap(p=>{
      const c=customerMap.get(p.customer);
      try{return c&&normalize(c.paymentCalendar)?
        [{projectName:p.name||'未命名案場',customerName:(typeof window!=='undefined'?window.KuSheERPStore?.customerDisplayName?.(p,p.customerName||c.name||'未命名建商',data):undefined)??(c.name||'未命名建商')}]:[];}
      catch(_){return [];}
    }).sort((a,b)=>a.customerName.localeCompare(b.customerName,'zh-Hant')||
      a.projectName.localeCompare(b.projectName,'zh-Hant'));
    const legacyNotice=legacy.length?
      '<details class="k50-legacy-review"><summary>另有 '+legacy.length+
      ' 個既有案場尚未確認沿用建商週期（僅暫估，不自動設定）</summary>'+
      '<ul>'+legacy.map(p=>'<li>'+safe(p.customerName)+'｜'+safe(p.projectName)+'</li>').join('')+
      '</ul><p>請至案場設定確認是否「沿用建設公司」；未確認前仍保留原單與案場設定。</p></details>':'';

    // Never label a scheduled date as a verified overdue invoice; reminders require actual receivables reconciliation.
    return '<section class="k50-calendar-panel commission-panel" aria-label="建設公司請款與放款行事曆">'+
      '<header><h2>請款與放款行事曆</h2><p>預計日期僅供追蹤；放款是否到帳，請以應收及銀行流水為準。</p></header>'+
      '<div class="k50-calendar-kpis"><article><span>近期請款</span><strong>'+soon.length+'</strong></article>'+
      '<article><span>30 日內預計放款</span><strong>'+payment.length+'</strong></article>'+
      '<article><span>需查核的過去預計日</span><strong>'+late.length+'</strong></article></div>'+
      legacyNotice+
      (items.length?'<div class="k50-calendar-list">'+items.slice(0,20).map(item=>
        '<div class="k50-calendar-entry"><time datetime="'+safe(item.date)+'">'+safe(item.date)+'</time>'+
        '<span>'+safe(item.customerName+'｜'+item.projectName)+'</span><b>'+
        (item.kind==='billing'?'請款截止':'預計放款')+'</b></div>').join('')+'</div>':
        '<p class="k50-calendar-empty">尚未設定建設公司付款週期；可在「客戶主檔」或新增案場時設定。</p>')+
      '<small>遇週末以設定方式推算；國定假日及建商實際撥款日仍須人工確認。</small></section>';
  }
  function mount(selector,data){
    const host=document.querySelector(selector);
    if(!host)return;
    const old=host.querySelector(':scope > .k50-calendar-panel');
    old?.remove();
    const holder=document.createElement('div');
    holder.innerHTML=scheduleMarkup(data);
    const panel=holder.firstElementChild;
    // Insert before project search/list, preserving existing navigation and handlers.
    const target=host.querySelector(':scope > .commission-filters');
    if(target)host.insertBefore(panel,target);
    else host.appendChild(panel);
    // K57 candidate: optional read-only projection only; never mutates Store or receipts.
    if(typeof window!=='undefined'&&window.KushePaymentReality?.mount)
      window.KushePaymentReality.mount(host,data,{calendar:window.KushePaymentCalendar});
    // K58 uses the verified K57 projection; it is display-only and never posts funds.
    if(typeof window!=='undefined'&&window.KushePaymentDayK58?.mount)
      window.KushePaymentDayK58.mount(host,data,{calendar:window.KushePaymentCalendar});
    // K59.1 read-only date coverage, never writes the existing original bills.
    if(typeof window!=='undefined'&&window.KushePaymentDateCoverageK59?.mount)
      window.KushePaymentDateCoverageK59.mount(host,data,{calendar:window.KushePaymentCalendar});
    // K59.2 separate read-only summary; K59.1 source implementation stays unchanged.
    if(typeof window!=='undefined'&&window.KushePaymentCompactK592?.mount)
      window.KushePaymentCompactK592.mount(host,data,{calendar:window.KushePaymentCalendar});
    // K59.3 only collapses existing read-only panels; keeps original DOM/data.
    if(typeof window!=='undefined'&&window.KushePaymentSectionsK593?.mount)
      window.KushePaymentSectionsK593.mount(host);
    // K62 read-only review uses validated K57/K58/K59 original sources, never writers.
    if(typeof window!=='undefined'&&window.KushePaymentReviewK62?.mount)
      window.KushePaymentReviewK62.mount(host,data,{calendar:window.KushePaymentCalendar});
    // K68-02: presentation-only enterprise workbench, after original read-only panels mount.
    if(typeof window!=='undefined'&&window.KushePaymentWorkbenchK68?.mount)
      window.KushePaymentWorkbenchK68.mount(host);
  }
  return {normalize,effective,entries,snapshot,propose,fields,read,fill,bind,dateFor,weekdayShift,monthShift,upcoming,scheduleMarkup,mount};
});
