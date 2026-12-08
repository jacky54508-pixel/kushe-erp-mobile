'use strict';
/* K57 synthetic-only finance projection acceptance; no real user backup. */
const assert=require('node:assert/strict');
const cal=require('../assets/js/payment-calendar-k50.js');
const api=require('../assets/js/payment-reality-k57.js');
let pass=0;
function check(name,ok){assert.ok(ok,name);pass++;}
const cfg=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',monthOffset:1,
 weekend:'none',reminderDays:3,note:'SYN-K57-ONLY'});
function base(){
 const data={
  meta:{updatedAt:'2026-12-06T00:00:00Z'},
  customers:[{id:'SYN-C',name:'SYN建設',paymentCalendar:cfg}],
  projects:[{id:'SYN-P',name:'SYN-L區',customer:'SYN-C',paymentCalendarMode:'inherit',status:'進行中'}],
  billings:[
   {id:'SYN-B1',number:'SYN-B20261105',receivableId:'SYN-AR1',project:'SYN-P',customer:'SYN-C',
    date:'2026-11-05',retentionAmount:1000},
   {id:'SYN-B2',number:'SYN-B20261125',receivableId:'SYN-AR2',project:'SYN-P',customer:'SYN-C',
    date:'2026-11-25',retentionAmount:0}
  ],
  receivables:[
   {id:'SYN-AR1',billingId:'SYN-B1',project:'SYN-P',customer:'SYN-C',sourceNo:'SYN-B20261105',
    date:'2026-11-05',amount:9000,received:5000,retention:1000,retentionReceived:200},
   {id:'SYN-AR2',billingId:'SYN-B2',project:'SYN-P',customer:'SYN-C',sourceNo:'SYN-B20261125',
    date:'2026-11-25',dueDate:'2026-12-22',amount:6000,received:6000,retention:0,retentionReceived:0}
  ],
  receipts:[
   {id:'SYN-R1',receivableId:'SYN-AR1',amount:5000,fee:0,netAmount:5000,bankTransactionId:'SYN-T1'},
   {id:'SYN-R2',receivableId:'SYN-AR2',amount:6000,fee:0,netAmount:6000,bankTransactionId:'SYN-T2'}
  ],
  retentionReceipts:[
   {id:'SYN-RET1',receivableId:'SYN-AR1',amount:200,fee:0,netAmount:200,bankTransactionId:'SYN-TRET1'}
  ],
  bankTransactions:[
   {id:'SYN-T1',sourceType:'receipt',sourceId:'SYN-R1',receiptId:'SYN-R1',direction:'in',amount:5000},
   {id:'SYN-T2',sourceType:'receipt',sourceId:'SYN-R2',receiptId:'SYN-R2',direction:'in',amount:6000},
   {id:'SYN-TRET1',sourceType:'retention_receipt',sourceId:'SYN-RET1',
    retentionReceiptId:'SYN-RET1',direction:'in',amount:200}
  ],
  salaryPayments:[],payables:[],payroll:[],invoices:[],audit:[]
 };
 return data;
}
const state=base(),before=JSON.stringify(state);
const all=api.project(state,cal,{today:'2026-12-06'});
check('each original AR is separately retained without group double count',all.length===2);
check('one customer-project group contains two original AR documents',api.groupRows(all).length===1&&api.groupRows(all)[0].rows.length===2);
const ar1=all.find(x=>x.id==='SYN-AR1'),ar2=all.find(x=>x.id==='SYN-AR2');
check('builder cycle only gives estimated date for exact 5th cutoff',ar1.dueDate==='2026-12-15' && ar1.dueKind==='建商週期預估' && ar1.isEstimated);
check('explicit bill due date overrides project payment cycle',ar2.dueDate==='2026-12-22'&&ar2.dueKind==='約定到期日'&&ar2.dueConfirmed);
check('partial receivable is labeled partial, with remaining amount 4000',ar1.status==='本期部分收款'&&ar1.outstanding===4000);
check('fully settled original document remains separate from other month AR',ar2.status==='本期已沖銷'&&ar2.outstanding===0);
check('retention outstanding is separate, no re-add into principal due',ar1.retentionDue===800&&ar1.outstanding===4000);
check('normal receipts reconcile to their own in-direction bank rows',
  ar1.bankCredit===5000&&ar1.bankStatus==='銀行已核對'&&ar2.bankCredit===6000);
check('retention receipt credits only retention bank column',
  ar1.retentionCredit===200&&ar1.retentionBankStatus==='銀行已核對');
check('project forecast alone is not verified overdue',ar1.actualOverdue===false);
check('read-only data source never changed',JSON.stringify(state)===before);
const output=api.markup(state,cal,{today:'2026-12-06'});
check('rendered card keeps two distinct original billing numbers',output.includes('SYN-B20261105')&&output.includes('SYN-B20261125'));
check('mobile/desktop markup is accessible and read only',output.includes('aria-label="建商預計放款與實際收款唯讀對照"')&&output.includes('<details')&&!output.includes('type="submit"'));
check('button navigates to existing AR module instead of mutating',output.includes('data-k57-ar-open')&&output.includes('前往應收帳款查核'));

// A synthetic builder cycle without a uniquely associated original must not
// guess the bill due date or assign its bank credit.
{
 const x=base();
 x.billings[0].date='2026-11-08';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('off-cutoff billing produces unconfirmed next cutoff suggestion',row.dueDate==='2026-12-30'&&row.cycleCutoffDate==='2026-11-25'&&row.dueKind==='建商週期預估'&&!row.dueConfirmed);
}
{
 const x=base();
 delete x.projects[0].paymentCalendarMode;
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('legacy master unchanged, but projection remains provisional',row.dueDate==='2026-12-15'&&row.cycleProvisional===true&&row.cycleCutoffDate==='2026-11-05'&&!row.dueConfirmed&&!Object.prototype.hasOwnProperty.call(x.projects[0],'paymentCalendarMode'));
}
{
 const x=base();
 x.billings.push({...x.billings[0],id:'SYN-B1',number:'SYN-DUP'});
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('duplicate billing source id fails closed',row.status==='待核對'&&row.issues.some(s=>s.includes('不唯一')));
}
{
 const x=base();
 x.receivables.push({...x.receivables[0],id:'SYN-AR3',sourceNo:'SYN-AR3'});
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR3');
 check('two receivables pointing to same billing never silently merge',
  row.status==='待核對'&&row.issues.some(s=>s.includes('多筆應收')||s.includes('相互指向不一致')));
}
{
 const x=base();
 x.receivables[0].project='SYN-OTHER-P';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('cross-project mismatch labeled review, not accepted by name',
  row.status==='待核對'&&row.issues.some(s=>s.includes('案場')));
}
{
 const x=base();
 x.bankTransactions[0].direction='out';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('outbound bank transaction never counted as incoming cash',
  row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();
 x.bankTransactions.push({...x.bankTransactions[0],id:'SYN-T1-DUP'});
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 // The receipt explicitly records bankTransactionId SYN-T1; distinct unrelated
 // row with another ID cannot be used to fabricate or double count receipts.
 check('explicit bankTransactionId ignores unrelated bank row even same source',
  row.bankCredit===5000&&row.bankVerifiedCount===1);
}
{
 const x=base();
 delete x.receipts[0].bankTransactionId;
 x.bankTransactions.push({...x.bankTransactions[0],id:'SYN-T1-DUP'});
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('two competing bank sources without exact bank ID fail closed',
  row.bankStatus==='待核對'&&row.bankCredit===0);
}
{
 const x=base();
 x.bankTransactions[0].amount=4999;
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('bank receipt net amount mismatch fails closed',row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();
 x.receipts[0].chequeId='SYN-CHEQUE-UNCASHED';
 x.bankTransactions=x.bankTransactions.filter(tx=>tx.id!=='SYN-T1');
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('uncredited cheque is not reported as bank received',
  row.bankCredit===0&&row.bankStatus==='支票／代收未入帳');
}
{
 const x=base();
 x.receipts=x.receipts.filter(r=>r.id!=='SYN-R1');
 x.bankTransactions=x.bankTransactions.filter(tx=>tx.id!=='SYN-T1');
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('historical AR with receipt amount but missing source is review',
  row.status==='待核對'&&row.bankCredit===0);
}
{
 const x=base();
 const row=api.project(x,cal,{financeForReceivable:id=>id==='SYN-AR1'?{
  valid:false,effective:{receivable:9999},settlement:{received:9999}
 }:null}).find(x=>x.id==='SYN-AR1');
 check('invalid allowance settlement never becomes silently verified',
  row.status==='待核對'&&row.issues.some(s=>s.includes('折讓')));
}
{
 const x=base();
 const row=api.project(x,cal,{financeForReceivable:id=>id==='SYN-AR1'?{
  valid:true,effective:{receivable:8000,retention:2000},
  settlement:{received:3000,outstanding:5000,retentionReceived:200,retentionOutstanding:1800}
 }:null}).find(x=>x.id==='SYN-AR1');
 check('validated allowance settlement overrides stale AR figures without any data write',
  row.amount===8000&&row.outstanding===5000&&row.retentionDue===1800);
}
{
 const x=base();
 x.customers[0].name='<img src=x onerror=alert(1)>';
 const rendered=api.markup(x,cal);
 check('display HTML escapes user-controlled customer names',
  rendered.includes('&lt;img src=x onerror=alert(1)&gt;')&&!rendered.includes('<img src=x'));
}
{
 const x=base();
 x.billings[0].date='2026-12-25';
 x.receivables[0].date='2026-12-25';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('across-year builder projection rolls into January',row.dueDate==='2027-01-30');
}
{
 const x=base();
 x.receivables.push({...x.receivables[0],id:'SYN-AR1'});
 const rows=api.project(x,cal).filter(r=>r.id==='SYN-AR1');
 check('duplicated AR primary id is a review state in both occurrences',
  rows.length===2&&rows.every(r=>r.status==='待核對'&&r.issues.some(s=>s.includes('ID 重複'))));
 check('duplicate AR primary IDs cannot double count even uniquely linked bank funds',
  rows.every(r=>r.bankCredit===0));
}
{
 const x=base();
 x.receivables[0]={...x.receivables[0],id:''};
 const rows=api.project(x,cal);
 check('unkeyed AR is kept visibly in review, not silently omitted',
  rows.length===2&&rows.some(r=>r.id===''&&r.status==='待核對'&&r.issues.some(s=>s.includes('唯一 ID'))));
}
{
 const x=base();
 const row=api.project(x,cal,{financeForReceivable:id=>id==='SYN-AR1'?{
  valid:false,effective:{receivable:9999},settlement:{received:9999}
 }:null}).find(r=>r.id==='SYN-AR1');
 check('invalid allowance never displays stale raw total as confirmed',
  row.amount===null&&row.received===null&&row.outstanding===null&&row.retentionDue===null);
}
// K57.2 strengthened proof: bank identity must be internally consistent.
{
 const x=base();x.bankTransactions[0].sourceId='SYN-R2';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('conflicting sourceId and receiptId never establish verified bank cash',
   row.bankCredit===0&&row.bankStatus==='待核對'&&row.status==='待核對');
}
{
 const x=base();x.bankTransactions[0].sourceType='salary_payment';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('salary-type bank tx with stale receiptId cannot be receivable cash',
   row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();x.bankTransactions[0].receivableId='SYN-AR2';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('bank tx referencing another AR cannot be assigned by receipt ID alone',
   row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();x.receipts[0].bankId='SYN-BANK-A';
 x.bankTransactions[0].bankId='SYN-BANK-B';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('conflicting explicit bank accounts fail closed',row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();x.bankTransactions[0].amount=5000;
 x.bankTransactions[0].actualCredit=4990;
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('bank amount and actualCredit conflict is not verified cash',
   row.bankCredit===0&&row.status==='待核對');
}
{
 const x=base();
 x.receipts.push({...x.receipts[0]});
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('duplicate receipt IDs must not count any bank amount twice',
   row.bankCredit===0&&row.bankStatus==='待核對');
}
{
 const x=base();x.receipts[0].chequeId='SYN-CH1';
 x.receivables[0].receivableCheques=[{
   id:'SYN-CH1',status:'cleared',receiptId:'SYN-R1',bankTransactionId:'SYN-T1'
 }];
 x.bankTransactions[0].chequeId='SYN-CH1';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('genuinely cleared ticket with matching source and bank may be counted',
   row.bankCredit===5000&&row.bankStatus==='銀行已核對');
}
{
 const x=base();x.receipts[0].chequeId='SYN-CH1';
 x.receivables[0].receivableCheques=[{
   id:'SYN-CH1',status:'pending',receiptId:'SYN-R1',bankTransactionId:'SYN-T1'
 }];
 x.bankTransactions[0].chequeId='SYN-CH1';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('pending ticket must not count as bank cash even if inconsistent tx exists',
   row.bankCredit===0&&row.bankStatus==='支票／代收未入帳');
}
{
 const x=base();x.receipts[0].chequeId='SYN-CH1';
 x.receivables[0].receivableCheques=[{
   id:'SYN-CH1',status:'cleared',receiptId:'SYN-R2',bankTransactionId:'SYN-T1'
 }];
 x.bankTransactions[0].chequeId='SYN-CH1';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('cheque cleared against another receipt does not give credit',
   row.bankCredit===0&&row.bankStatus==='支票／代收未入帳');
}
{
 const x=base();x.receipts[0].paymentMethod='支票';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('legacy posted cheque without chequeId retains valid bank source evidence',
   row.bankCredit===5000&&row.bankStatus==='銀行已核對');
}
{
 const x=base();x.bankTransactions[0].retentionReceiptId='SYN-RET1';
 const row=api.project(x,cal).find(x=>x.id==='SYN-AR1');
 check('bank tx cannot claim receipt and retention origins at the same time',
   row.bankCredit===0&&row.bankStatus==='待核對');
}
// K57.3: original AR "已沖銷" must match Store's settlement truth. Bank
// deposit can legitimately be smaller after customer deductions or fees.
{
 const x=base();x.receivables[0].received=9000;
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('unexplained AR received balance must be marked review',
   row.status==='待核對'&&row.issues.some(t=>t.includes('已沖銷總額')));
}
{
 const x=base();x.receivables[0].legacyReceived=1000;x.receivables[0].received=6000;
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('documented historical carry-forward counts toward AR settlement truth',
   row.received===6000&&row.status==='本期部分收款'&&row.bankCredit===5000);
}
{
 const x=base();x.receivables[0].received=6500;
 x.receipts[0].deductionAmount=1500;
 x.receipts[0].settlementAmount=6500;
 x.receipts[0].deductions=[{id:'SYN-DEDUCT',category:'其他扣款',amount:1500}];
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('customer deductions legitimately clear AR without inventing bank deposit',
   row.received===6500&&row.status==='本期部分收款'&&row.bankCredit===5000);
}
{
 const x=base();x.receivables[0].received=6500;
 x.receipts[0].deductionAmount=1500;
 x.receipts[0].settlementAmount=6500;
 x.receipts[0].deductions=[{id:'SYN-DEDUCT',category:'其他扣款',amount:1200}];
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('receipt deduction total inconsistent with deduction rows is review',
   row.status==='待核對'&&row.issues.some(t=>t.includes('扣款')));
}
{
 const x=base();x.receivables[0].received=6500;
 x.receipts[0].deductionAmount=1500;
 x.receipts[0].settlementAmount=5000;
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('receipt settlementAmount inconsistent with cash+deductions is review',
   row.status==='待核對'&&row.issues.some(t=>t.includes('沖銷金額不一致')));
}
{
 const x=base();x.receivables[0].received=6500;
 x.receipts[0].cashAmount=6000;
 const row=api.project(x,cal).find(r=>r.id==='SYN-AR1');
 check('receipt cashAmount contradicting amount is not accepted as settlement',
   row.status==='待核對'&&row.issues.some(t=>t.includes('收款金額')));
}
check('no actual finance data was touched in any test case',
 state.bankTransactions[0].direction==='in'&&state.receivables[0].amount===9000);
console.log(JSON.stringify({status:'PASS',assertions:pass,fail:0,mode:'isolated-synthetic-only',
 realDataRead:false,realDataWritten:false,syncWrites:0,ledgerWrites:0},null,2));
