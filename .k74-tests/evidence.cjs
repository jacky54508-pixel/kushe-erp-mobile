'use strict';
const assert=require('node:assert/strict');
const api=require('../assets/js/collection-evidence-k74.js');
const k57=require('../assets/js/payment-reality-k57.js');
const calendar=require('../assets/js/payment-calendar-k50.js');
const review='發票待核對',issued='已登錄發票號碼';
const row={id:'A',billingId:'B',sourceNo:'SYN-01',customerId:'C',projectId:'P',billingDate:'2026-12-01'};
function fixture(){
  const b={id:'B',number:row.sourceNo,receivableId:'A',customer:'C',project:'P',date:row.billingDate,
    invoiceStatus:'invoiced',grossTotal:2300,hasInvoice:true,invoiceNo:'XY12345678'};
  const a={id:'A',billingId:'B',sourceNo:b.number,date:b.date,customer:'C',project:'P',amount:2300,received:0};
  const c={id:'C'},p={id:'P',customer:'C'};
  const inv={id:'I',type:'銷項',invoiceType:'output',number:b.invoiceNo,invoiceNumber:b.invoiceNo,
    sourceType:'billing',sourceId:b.id,billingId:b.id,sourceNo:b.number,status:'issued'};
  const data={billings:[b],receivables:[a],invoices:[inv],projects:[p],customers:[c]};
  return {data,b,a,c,p,inv};
}
let count=0;
function test(invoice,change=()=>{},reason=/客戶未設定放款週期/){
  const f=fixture();change(f);
  const original=structuredClone(f.data);
  const result=api.createLookup(f.data)(row);
  assert.equal(result.invoice,invoice,change.toString());
  assert.match(result.reason,reason);
  assert.deepEqual(Object.keys(result).sort(),['invoice','reason']);
  assert.doesNotMatch(JSON.stringify(result),/XY12345678|SYN-01|2300|2026-12-01/);
  assert.deepEqual(f.data,original);
  count++;
}
test(issued);
test(issued,({b,inv})=>{b.grossTotal=10.01+1.21;inv.grossAmount=11.22;});
test(review,({b,inv})=>{b.grossTotal=11.22;inv.grossAmount=11.221;});
test(review,({b,inv})=>{b.grossTotal=11.22;inv.grossAmount=11.23;});
test(review,({b,inv})=>{b.grossTotal=inv.grossAmount=Number.MAX_SAFE_INTEGER;});
test(issued,({inv})=>{delete inv.invoiceType;delete inv.billingId;});
test(issued,({inv})=>{delete inv.type;delete inv.sourceId;delete inv.sourceType;});
test('待開票',({b,inv})=>{
  b.invoiceNo=inv.invoiceNumber=inv.number='';b.invoiceStatus='invoice_pending';inv.status='pending';
});
test('未連結銷項',({data,b})=>{data.invoices=[];b.invoiceNo='';b.invoiceStatus='invoice_pending';});
test('免開發票',({data,b})=>{data.invoices=[];b.invoiceNo='';b.invoiceStatus='no_invoice';b.hasInvoice=false;});
for(const patch of [{customer:'Z'},{project:'Z'},{grossAmount:2100},{total:-1},{total:[2300]},{virtual:true},{status:'voided'},{status:'pending'},{status:''},{voided:true},{cancelled:true},{type:'進項'},
  {invoiceType:'input'},{creditNoteId:'CR'},{sourceType:'allowance'},{billingId:'Z'},{sourceId:'Z'},
  {receivableId:'Z'},{customerId:'Z'},{projectId:'Z'},{sourceNo:'other'},{number:'OTHER'},
  {invoiceNumber:'OTHER'},{invoiceNumber:'',number:''},{id:''},{id:{}},{billingId:'',sourceId:''}])
  test(review,({inv})=>Object.assign(inv,patch));
for(const extra of [{billingId:'B'},{id:'I'},{invoiceNumber:'XY12345678'},{sourceNo:'SYN-01'},{receivableId:'A'}])
  test(review,({data})=>data.invoices.push(extra));
test(review,({a})=>{a.invoiceNo='OTHER';});
test(review,({a})=>{a.invoiceStatus='invoice_pending';});
test(issued,({b,inv})=>{b.grossTotal=inv.total=inv.grossAmount=2500;b.retentionAmount=200;});
test(review,({data})=>{delete data.invoices;});
test(issued,({data,inv})=>{data.meta={billingAllowances:[{billingId:'B'}]};inv.grossAmount=2200;});
test(review,({data,inv})=>{data.meta={billingAllowances:[{billingId:'OTHER'}]};inv.grossAmount=2200;});
test(review,({data,inv})=>{data.meta={billingAllowances:[{billingId:'B'}]};inv.grossAmount=2200;inv.total=2100;});
test(review,({b})=>{b.hasInvoice=false;});
test(review,({b})=>{b.invoiceStatus='no_invoice';});
test(review,({data,b})=>{data.invoices=[];b.hasInvoice=false;});
test(review,({data,b})=>data.billings.push({...b}),/日期依據待核對/);
test(issued,({a})=>{a.dueDate='bad';},/到期日需核對/);
test(issued,({p})=>{p.paymentCalendarMode='disabled';},/停用/);
test(issued,({p})=>{p.paymentCalendarMode='unset';},/未選擇/);
test(issued,({p,c})=>{p.paymentCalendarMode='override';c.paymentCalendar={enabled:true};},/案場未設定/);
test(issued,({p})=>{p.paymentCalendarMode='override';p.paymentCalendar={enabled:true};},/案場放款週期需核對/);
test(issued,({p,c})=>{p.paymentCalendarMode='inherit';c.paymentCalendar={enabled:false};});
const {data}=fixture();
const source=k57.project(data,calendar,{today:'2026-12-19'})[0];
assert.equal(source.dueDate,'');
assert.deepEqual(api.createLookup(data)(source),{invoice:issued,reason:'未填到期日，客戶未設定放款週期'});
assert.equal(api.createLookup(null)(null).invoice,review);
console.log('PASS K74 invoice and missing-date evidence',count,'fixtures plus K57 integration');
