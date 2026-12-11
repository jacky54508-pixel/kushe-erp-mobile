(function(){
  'use strict';
  const QUOTATION_EXPORT_VERSION='k63-customer-name-20261211';
  const BILLING_EXPORT_VERSION='k63-customer-name-20261211';
  const num=value=>Number(value)||0;
  const text=value=>String(value??'').trim();
  const safeFile=value=>text(value).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'');
  function companyView(){return {name:'酷舍企業有限公司',englishName:'Cool Sir Limited Company',taxId:'82980636',address:'台中市豐原區瑞興路 62 號',line:'eing0519'}}
  // Backup pricing is separate from the public work-scope note. Match only the
  // immutable history ID saved on this quotation; never look up today's price.
  function quotationBackupPrice(line,record,history){
    if(text(line.note)==='備用單價')return true;
    const source=text(line.priceSource),id=text(line.priceId);
    if(line.manualPrice===true||!id||!['company','customer','project'].includes(source))return false;
    const matches=history.filter(row=>text(row?.id)===id);
    if(matches.length!==1)return false;
    const saved=matches[0],readPrice=value=>!['string','number'].includes(typeof value)||text(value)===''?null:Number(value);
    const linePrice=readPrice(line.price??line.unitPrice),savedPrice=readPrice(saved.price);
    if(saved.isBackupPrice!==true||text(saved.scope)!==source||
      text(saved.item)!==text(line.item||line.name||line.description)||text(saved.unit)!==text(line.unit)||
      linePrice===null||savedPrice===null||!Number.isFinite(linePrice)||!Number.isFinite(savedPrice)||linePrice!==savedPrice)return false;
    if(source==='company'&&(text(saved.customerId)||text(saved.projectId)))return false;
    if(source==='customer'&&text(saved.projectId))return false;
    if(source!=='company'&&(!text(record.customer)||text(saved.customerId)!==text(record.customer)))return false;
    if(source==='project'&&(!text(record.project)||text(saved.projectId)!==text(record.project)))return false;
    return true;
  }
  // Quotation line.note is the editor's public work-scope field. Never forward internal fields.
  function publicLines(record,type,history){const mode=type==='quotation'?text(record.pricingMode):'',lines=(type==='billing'&&window.KuSheERPStore.billingDocumentLines?window.KuSheERPStore.billingDocumentLines(record):(Array.isArray(record.lines)?record.lines:[])).map(line=>{const pricingType=mode==='mixed'?(line.pricingType==='lump_sum'?'lump_sum':'actual'):mode,rawQty=line.qty??line.quantity,hasQty=rawQty!==null&&rawQty!==undefined&&String(rawQty).trim()!==''&&num(rawQty)>0,amount=line.sourceType==='historical-supplement'?num(line.subtotal):pricingType==='lump_sum'?num(line.lumpSumAmount??line.amount):hasQty?num(line.amount??num(rawQty)*num(line.price??line.unitPrice)):0;return {house:text(line.house||line.unitName||line.building),item:text(line.item||line.name||line.description),unit:text(line.unit),qty:hasQty?num(rawQty):null,price:line.price===null||line.price===undefined?(line.unitPrice===null||line.unitPrice===undefined?null:num(line.unitPrice)):num(line.price),amount,pricingType,...(type==='billing'?{sourcePricingType:line.sourceType==='historical-supplement'?'historical-supplement':text(line.pricingType)}:{}),...(type==='quotation'?{note:text(line.note)}:{}),isBackupPrice:type==='quotation'&&quotationBackupPrice(line,record,history)}}).filter(line=>line.item||line.amount||line.qty);return window.KusheDisplaySort?.sortWorkRows?window.KusheDisplaySort.sortWorkRows(lines):lines}
  function externalView(record,data,type,options={}){
    let billingAdjustment=null;
    const adjustmentPrint=window.KusheBillingAdjustmentPrint;
    if(type==='billing'){
      const ledger=data?.meta?.billingAllowances,requiresAdjustmentModule=ledger!==undefined&&(!Array.isArray(ledger)||ledger.length>0);
      if(typeof adjustmentPrint?.forBilling!=='function'){
        if(requiresAdjustmentModule)throw new Error('折讓列印核對元件未載入，請重新整理後再匯出');
      }else{
        billingAdjustment=adjustmentPrint.forBilling(record.id,{edition:options.edition||'current'});
        if(billingAdjustment){
          const matches=(data.billings||[]).filter(row=>String(row.id)===String(record.id));
          if(matches.length!==1)throw new Error('找不到唯一的目前請款資料，請重新開啟單據');
          record=matches[0];
        }
      }
    }
    const documentInfo=type==='billing'?window.KuSheERPStore.billingDocumentState?.(record.id):null;if(documentInfo?.protected&&documentInfo.issues.length)throw new Error('歷史請款金額或來源待核對，暫停匯出');const lines=publicLines(record,type,Array.isArray(data.quotationPrices)?data.quotationPrices:[]),sales=documentInfo?.protected?documentInfo.amounts.untaxed:num(record.amount)||lines.reduce((sum,line)=>sum+line.amount,0),tax=documentInfo?.protected?documentInfo.amounts.tax:num(record.tax),total=documentInfo?.protected?documentInfo.amounts.grossTotal:num(record.grossTotal)||num(record.total)||sales+tax;
    const legacyNote=text(record.note),publicNote=text(record.publicNote||(type==='quotation'||!/每日業績|施工紀錄.*彙總|確認後儲存|內部|ERP/i.test(legacyNote)?legacyNote:''));
    const pricing=text(record.pricingMode),savedCustomerName=text(record.customerName||record.customerLabel);
    const customer=options.edition==='original'?savedCustomerName:text(window.KuSheERPStore.customerDisplayName?.(record,savedCustomerName,data)??savedCustomerName);
    const view={schema:'kushe-external-document-v1',documentType:type==='quotation'?'quotation':'billing',title:type==='quotation'?'報價單':'請款單',number:text(record.number||record.externalNo),customer,project:text(record.projectName||record.projectLabel),date:text(record.date),taxMode:text(documentInfo?.supplement?.taxMode||record.taxMode),pricingMode:pricing,invoiceStatus:text(record.invoiceStatus),lines,salesAmount:sales,taxAmount:tax,totalAmount:total,retentionAmount:type==='billing'?(documentInfo?.protected?documentInfo.amounts.retention:num(record.retentionAmount??record.retention)):0,receivableAmount:type==='billing'?(documentInfo?.protected?documentInfo.amounts.receivable:num(record.total)):total,publicNote,company:companyView(data.settings)};
    if(billingAdjustment){
      if(typeof adjustmentPrint.validate!=='function'||typeof adjustmentPrint.amountsFromView!=='function')throw new Error('折讓列印核對元件不完整，請重新整理後再匯出');
      view.billingAdjustment=adjustmentPrint.validate(billingAdjustment,adjustmentPrint.amountsFromView(view));
    }
    return view;
  }
  function quotationNoteSnapshot(record){
    const lines=(Array.isArray(record.lines)?record.lines:[]).filter(line=>line&&text(line.note)).map(line=>{
      const qty=line.qty??line.quantity,price=line.price??line.unitPrice;
      return JSON.stringify([text(line.house||line.unitName||line.building),text(line.item||line.name||line.description),
        text(line.unit),num(qty)>0?num(qty):null,price===null||price===undefined?null:num(price),text(line.note)]);
    }).sort();
    return {publicNote:text(record.publicNote||record.note||''),lines};
  }
  function assertQuotationNotes(expected,view){
    const actual=quotationNoteSnapshot(view);
    if(view.documentType!=='quotation'||!Array.isArray(view.lines)||expected.publicNote!==actual.publicNote||
      JSON.stringify(expected.lines)!==JSON.stringify(actual.lines))throw new Error('報價備註未完整帶入，已停止匯出，請重新整理後再試。');
  }
  function prepareQuotation(record){
    if(!record)throw new Error('找不到報價內容，請重新開啟報價單。');
    const expected=quotationNoteSnapshot(record),view=externalView(record,window.KuSheERPStore.getState(),'quotation');
    assertQuotationNotes(expected,view);
    view.lines.forEach(Object.freeze);Object.freeze(view.lines);Object.freeze(view.company);Object.freeze(view);
    const send=autoPrint=>{assertQuotationNotes(expected,view);openView(view,autoPrint)};
    return Object.freeze({view,export(){send(true)},print(){send(false)}});
  }
  function openView(view,autoPrint,options={}){const project=view.project||view.customer||'',month=view.date.slice(0,7),prefix=view.documentType==='quotation'?'酷舍_報價單':'酷舍_請款單',edition=view.billingAdjustment?(view.billingAdjustment.edition==='original'?'原請款留存':'調整後'):'',fileName=safeFile([prefix,project,month,edition].filter(Boolean).join('_'))+'.pdf',payload=encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify({...view,fileName}))))),url=new URL('billing-print.html?v='+(view.documentType==='quotation'?QUOTATION_EXPORT_VERSION:BILLING_EXPORT_VERSION)+'&print='+(autoPrint?'1':'0'),location.href);url.hash=payload;if(options.newTab===true){const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener';document.body.append(link);link.click();link.remove()}else location.assign(url.href)}
  function openRecord(record,type,autoPrint,options={}){if(!record)return;try{if(type==='quotation'){const prepared=prepareQuotation(record);autoPrint?prepared.export():prepared.print()}else openView(externalView(record,window.KuSheERPStore.getState(),type,options),autoPrint,options)}catch(error){window.KushePhase1?.toast(error.message||'請款資料待核對，暫停匯出')}}
  window.KusheBillingPrint={export(row,options){openRecord(row,'billing',true,options)},print(row,options){openRecord(row,'billing',false,options)},buildExternalView(row,options){return externalView(row,window.KuSheERPStore.getState(),'billing',options)}};
  window.KusheQuotationPrint={version:QUOTATION_EXPORT_VERSION,prepare:prepareQuotation,export(row){openRecord(row,'quotation',true)},print(row){openRecord(row,'quotation',false)},buildExternalView(row){return externalView(row,window.KuSheERPStore.getState(),'quotation')}};
})();
