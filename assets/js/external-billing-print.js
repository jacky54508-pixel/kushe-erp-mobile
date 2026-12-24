(async function(){
  'use strict';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=v=>'$'+v.toLocaleString('zh-TW',{maximumFractionDigits:0}),decimal=v=>v.toLocaleString('zh-TW',{maximumFractionDigits:4}),paper=document.getElementById('paper');
  function validate(payload){
    const d=payload?.document,unified=d?.schema==='kushe-external-billing-group-v2';
    if(payload?.schema!=='kushe-external-billing-print-v1'||!['kushe-external-billing-group-v1','kushe-external-billing-group-v2'].includes(d?.schema)||!['active','archived'].includes(d.status)||!Array.isArray(d.sourceSnapshots)||!Array.isArray(d.settlementSnapshots)||d.sourceSnapshots.length<2||d.sourceSnapshots.length>30||d.settlementSnapshots.length!==d.sourceSnapshots.length||d.status==='archived'&&!payload.historical)throw new Error('文件尚未確認或資料格式不完整');
    if(unified?(d.detailMode!=='unified'||d.sections!==undefined):(!Array.isArray(d.sections)||d.sections.length!==d.sourceSnapshots.length||d.unified!==undefined))throw new Error('對外明細模式不一致');
    const keys=['untaxed','tax','grossTotal','retention','receivable','received','outstanding','retentionReceived','retentionOutstanding','pendingCheque','availableToCollect'],sums=Object.fromEntries(keys.map(k=>[k,0])),ids=new Set();let count=0;
    function lineTotal(lines){
      if(!Array.isArray(lines)||!lines.length||lines.length>300)throw new Error('對外明細未完成');
      return lines.reduce((sum,l)=>{
        count++;if(!l||typeof l.item!=='string'||!l.item.trim()||l.item.length>200||typeof l.unit!=='string'||!l.unit.trim()||l.unit.length>20||!Number.isFinite(l.qty)||l.qty<=0||l.qty>1e10||!Number.isFinite(l.price)||l.price<0||l.price>1e10||Math.abs(l.qty*10000-Math.round(l.qty*10000))>0.001||Math.abs(l.price*10000-Math.round(l.price*10000))>0.001||!Number.isSafeInteger(l.amount)||Math.round(l.qty*l.price)!==l.amount)throw new Error('對外品項金額無法核對');
        if(!Number.isSafeInteger(sum+l.amount))throw new Error('對外合計超過安全範圍');return sum+l.amount;
      },0);
    }
    d.sourceSnapshots.forEach(source=>{
      if(!source.billingId||ids.has(source.billingId))throw new Error('原單重複');ids.add(source.billingId);
      const a=source.anchors,settlements=d.settlementSnapshots.filter(p=>p.billingId===source.billingId),p=settlements[0];
      if(!a||settlements.length!==1)throw new Error('收款快照無法對應原單');
      keys.forEach(k=>{const v=a[k]??p[k];if(!Number.isSafeInteger(v)||v<0)throw new Error('原帳款金額無法核對');sums[k]+=v});
      if(a.untaxed+a.tax!==a.grossTotal||a.grossTotal-a.retention!==a.receivable||p.received+p.outstanding!==a.receivable||p.retentionReceived+p.retentionOutstanding!==a.retention||p.availableToCollect+p.pendingCheque!==p.outstanding)throw new Error('原帳款與收款合計不一致');
      if(!unified){
        const sections=d.sections.filter(s=>s.billingId===source.billingId);if(sections.length!==1)throw new Error('明細無法對應原單');
        const s=sections[0];if(!['未稅','含稅'].includes(s.taxMode))throw new Error('對外單價方式待核對');
        if(lineTotal(s.lines)!==(s.taxMode==='未稅'?a.untaxed:a.grossTotal))throw new Error('對外品項與原單金額不同');
      }
    });
    if(unified){
      const u=d.unified;if(!u||!['未稅','含稅'].includes(u.taxMode))throw new Error('整份對外單價方式待核對');
      const target=u.taxMode==='未稅'?sums.untaxed:sums.grossTotal,total=lineTotal(u.lines);
      if(total!==target||u.total!==total||u.target!==target)throw new Error('整份對外明細與 A＋B 原帳款合計不同');
      if(typeof u.reason!=='string'||u.reason.length>1000)throw new Error('合併編排說明格式錯誤');
      const shape=l=>({house:l.house||'',item:l.item,unit:l.unit,qty:l.qty,price:l.price});
      const same=d.sourceSnapshots.every(s=>s.taxMode===u.taxMode)&&JSON.stringify(d.sourceSnapshots.flatMap(s=>s.originalLines.map(shape)))===JSON.stringify(u.lines.map(shape));
      if(!same&&!u.reason.trim())throw new Error('重新編排的對外明細缺少核對說明');
    }
    if(count>300||!d.totals||keys.some(k=>!Number.isSafeInteger(sums[k])||sums[k]!==d.totals[k]))throw new Error('總額與原單加總不同');
    if(!Array.isArray(d.sourceIds)||d.sourceIds.length!==ids.size||new Set(d.sourceIds).size!==ids.size||d.sourceIds.some(id=>!ids.has(id))||!d.sourceSnapshots.some(s=>s.billingId===d.targetBillingId&&s.projectName===d.displayProjectName)||new Set(d.sourceSnapshots.map(s=>s.customerId)).size!==1)throw new Error('客戶／對外案場來源不一致');
    // Older print payloads may only carry a saved name. A current name
    // projection must always be bound to the same ID as every source.
    if(!payload.historical&&(payload.displayCustomerName!==undefined||d.customerId!==undefined)){
      const id=d.customerId;
      if(typeof id!=='string'||!id.trim()||d.sourceSnapshots.some(s=>s.customerId!==id)||
          [d,...d.sourceSnapshots].some(s=>s.customer!=null&&s.customer!==''&&String(s.customer)!==id))
        throw new Error('合併文件的客戶與原單不符，已停止匯出');
    }
    return d;
  }
  // P40-16AW DRAFT ONLY: fail closed for KNOWN original invoice/source tokens
  // or other-region names in the CURRENT customer-facing note. Do not edit
  // the note, source bill, invoice, finance or historical archive render.
  // This is NOT a general DLP system: free text still needs human review.
  function assertCurrentCustomerNotePrivacy(payload,d,note){
    if(payload?.historical)return;
    if(typeof note!=='string'||note.length>2000)
      throw new Error('對外備註格式或長度待核對，請先檢查後再列印');
    const normalize=v=>String(v??'').normalize('NFKC').toLowerCase()
      .replace(/[\s\u200b-\u200d\ufeff_\-－]/g,'');
    const value=normalize(note);
    if(!value)return;
    const hidden=new Set();
    function add(raw,minimum=4){
      const token=normalize(raw);
      if(token.length>=minimum)hidden.add(token);
    }
    for(const source of d.sourceSnapshots||[]){
      if(String(source.projectName||'').trim()!==String(d.displayProjectName||'').trim())
        add(source.projectName,2);
      for(const key of ['invoiceNo','invoiceId','invoiceDate','billingId','receivableId','number'])
        add(source[key]);
      for(const line of source.originalLines||[]){
        if(line&&typeof line==='object'){
          add(line.invoiceNo);
          add(line.invoiceId);
        }
      }
    }
    if([...hidden].some(token=>value.includes(token)))
      throw new Error('對外備註包含原發票、原單識別或其他區域資訊，請人工確認並修改備註後再列印；原始資料不變');
  }
  // P31-4: adapt validated document data to the existing single-billing renderer.
  // No independent public layout, no tax recomputation, no Store/database access.
  function originalTemplateView(payload,d){
    // Do not send per-original invoice numbers, dates, or amounts to a customer PDF URL.
    // Keep only the public merged-project scope. All internal snapshots stay unchanged.
    // P39-3K-11: disclose only the verified target project in customer PDF.
    // Keep original source snapshots and invoice reconciliation internal.
    const mergedBillingProjects=[String(d.displayProjectName||'').trim()];
    const template=payload.template;
    if(template&&(template.schema!=='kushe-original-billing-template-v1'||template.billingId!==d.targetBillingId))throw new Error('所選案場與原請款模板不一致，請重新開啟 PDF');
    const unified=d.schema==='kushe-external-billing-group-v2',modes=unified?[d.unified.taxMode]:[...new Set(d.sections.map(section=>section.taxMode))];
    if(modes.length!==1)throw new Error('此舊版文件使用不同單價稅別，請在對外明細修訂為統一單價方式後再匯出；不會自動換算或修改原單');
    const taxMode=modes[0],t=d.totals;
    const raw=unified?d.unified.lines:d.sections.flatMap(section=>section.lines);
    const lines=raw.map(l=>({house:String(l.house||''),item:l.item,unit:l.unit,qty:l.qty,price:l.price,amount:l.amount,pricingType:'',sourcePricingType:template?.historicalDetails?'historical-supplement':'external-document'}));
    const company={name:'酷舍企業有限公司',englishName:'Cool Sir Limited Company',taxId:'82980636',address:'台中市豐原區瑞興路 62 號',line:'eing0519'};
    if(template?.company){for(const key of ['name','englishName','taxId','address','phone','line'])if(typeof template.company[key]==='string')company[key]=template.company[key];}
    const publicNote=String(d.note||template?.publicNote||'');
    assertCurrentCustomerNotePrivacy(payload,d,publicNote);
    // invoiceStatus is a print-only switch for the existing template's tax rows.
    // Individual invoice numbers/statuses/amounts stay exclusively in the originals.
    const invoiceStatus=t.tax===0&&d.sourceSnapshots.every(s=>s.invoiceStatus==='no_invoice')?'no_invoice':'invoice_pending';
    const fileName=('酷舍_請款單_'+d.displayProjectName+'_'+String(d.documentDate).slice(0,7)).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.pdf';
    const customer=!payload.historical&&typeof payload.displayCustomerName==='string'&&payload.displayCustomerName.trim()?payload.displayCustomerName:d.customerName;
    const view={schema:'kushe-external-document-v1',documentType:'billing',title:'請款單',number:'',customer,project:d.displayProjectName,date:d.documentDate,taxMode,pricingMode:'',invoiceStatus,lines,salesAmount:t.untaxed,taxAmount:t.tax,totalAmount:t.grossTotal,retentionAmount:t.retention,receivableAmount:t.receivable,publicNote,company,fileName,mergedBillingProjects,isMergedExternalBilling:true,referenceTemplateStyle:'dali-standard-2026-11'};
    if(payload.billingAdjustment!==undefined){
      const adjustmentPrint=window.KusheBillingAdjustmentPrint;
      if(typeof adjustmentPrint?.validate!=='function'||typeof adjustmentPrint?.amountsFromView!=='function')throw new Error('折讓列印核對元件未載入，請由 ERP 重新開啟');
      const projection=adjustmentPrint.validate(payload.billingAdjustment,adjustmentPrint.amountsFromView(view));
      if(payload.historical&&projection.edition!=='original')throw new Error('歷史保存版本不能作為目前調整後請款，請由原文件重新開啟');
      view.billingAdjustment=projection;
      view.fileName=view.fileName.replace(/\.pdf$/,'_'+(projection.edition==='original'?'原請款留存':'調整後')+'.pdf');
    }
    return view;
  }
  document.getElementById('close').onclick=()=>window.close();
  // P40-16BU: the protected source stays in the ERP tab's transient memory.
  // One-use random ticket in URL is NOT a shareable link, and contains no billing JSON.
  async function receiveOneTimePrint(){
    if(location.hash)throw new Error('舊式請款快照網址不安全，請由 ERP 重新開啟；原資料未修改');
    const ticket=new URLSearchParams(location.search).get('ksprint')||'';
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticket)
       ||typeof window.BroadcastChannel!=='function')
      throw new Error('安全列印憑證不存在或瀏覽器不支援；請由 ERP 重新開啟');
    const transport=new window.BroadcastChannel('kushe-external-print-'+ticket);
    const serialized=await new Promise((resolve,reject)=>{
      let finished=false;
      const finish=(err,value)=>{if(finished)return;finished=true;
        try{transport.close()}catch(_){}
        if(err)reject(err);else resolve(value);
      };
      window.setTimeout(()=>finish(new Error('安全列印請求已過期，請由 ERP 重新開啟')),12000);
      transport.onmessage=event=>{
        const msg=event?.data;
        if(msg?.type!=='KUSHE_PRINT_DATA'||msg.ticket!==ticket)return;
        if(typeof msg.serialized!=='string'||msg.serialized.length>1500000)
          return finish(new Error('安全列印內容格式錯誤'));
        finish(null,msg.serialized);
      };
      transport.postMessage({type:'KUSHE_PRINT_GET',ticket});
    });
    try{history.replaceState(null,'',location.pathname+'?v=p40-16bu-memory-handoff')}catch(_){}
    return JSON.parse(serialized);
  }
  try{
    const payload=await receiveOneTimePrint(),d=validate(payload);
    // P40-16BT: route ALL validated customer outputs through the UNMODIFIED
    // original billing-print.html template (LOGO, four info boxes, matrix,
    // construction summary, formal seals and client signature).
    // Never reconstruct a separate historical PDF layout here.
    const view=originalTemplateView(payload,d);
    if(payload.historical){
      // This is a saved historical copy, NOT a new payment request.
      // Keep the native billing-template note style rather than a new header.
      const notice='歷史保存版本 v'+String(d.revision)+'｜僅供查閱，非本次付款通知';
      view.publicNote=notice+(view.publicNote?'\n'+view.publicNote:'');
      view.fileName=view.fileName.replace(/\.pdf$/,'_歷史保存v'+String(d.revision)+'.pdf');
      // For short historical bills, use the EXACT regular billing layout.
      // Large merged bills keep the existing dense-detail + bottom summary
      // layout in the SAME formal billing renderer, without invoice details.
      const houses=new Set(view.lines.map(line=>line.house)).size;
      const items=new Set(view.lines.map(line=>line.item)).size;
      view.isMergedExternalBilling=(houses>9||items>5||view.lines.length>12);
      view.mergedBillingProjects=[d.displayProjectName];
    }
    const url=new URL('billing-print.html?v=k63-customer-name-20261211&print=0',location.href);
    url.hash=encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(view)))));
    if(url.href.length>1500000)throw new Error('文件內容過大，請減少對外明細後再匯出');
    location.replace(url.href);return;
  }catch(error){paper.classList.add('empty');paper.innerHTML='<p class="error">無法匯出：'+esc(error.message)+'。請返回文件重新核對；不會讀寫帳務資料。</p>';}
}());
