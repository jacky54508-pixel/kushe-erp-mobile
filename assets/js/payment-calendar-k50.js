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
    if(project?.paymentCalendarMode==='override')return normalize(project.paymentCalendar);
    if(project?.paymentCalendarMode==='disabled')return null;
    return normalize(customer?.paymentCalendar);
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
  function safe(text){return String(text??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
  function fields(value,kind){
    const input=kind==='project'?(value?.paymentCalendar||null):value?.paymentCalendar;
    const mode=kind==='project'?(value?.paymentCalendarMode||'inherit'):(input?'override':'disabled');
    const cfg=input||{cutoffs:'5,25',payments:'15,30',monthOffset:1,weekend:'none',reminderDays:3,note:''};
    const prefix=kind==='project'?'案場':'客戶';
    return '<section class="k50-calendar-fields" data-k50-kind="'+kind+'"><h3>'+prefix+'請款／放款週期</h3>'+
      '<p>固定日期逐期配對，例如每月 5 日請款 → 隔月 15 日放款，25 日 → 隔月 30 日。預計日期僅供提醒，不會直接入帳。</p>'+
      (kind==='project'?'<label><span>設定方式</span><select name="paymentCalendarMode">'+
        [['inherit','沿用建設公司'],['override','此案場另訂'],['disabled','此案場不設定']].map(([v,t])=>'<option value="'+v+'" '+(mode===v?'selected':'')+'>'+t+'</option>').join('')+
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
    if(mode==='inherit')return {mode,calendar:null};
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
  return {normalize,effective,entries,snapshot,fields,read,fill,bind,dateFor,weekdayShift,monthShift};
});
