#!/usr/bin/env node
'use strict';
// Actual modules, isolated VM, synthetic identities and input only. No network,
// local ERP store, credentials, database or browser profile is available here.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const option=name=>{const index=process.argv.indexOf(name);return index<0?null:process.argv[index+1]};
const root=path.resolve(option('--root')||path.join(__dirname,'..'));
const checks=[];
const cases=[];
const sources={};
function source(relative){const value=fs.readFileSync(path.join(root,relative),'utf8');sources[relative]=crypto.createHash('sha256').update(value).digest('hex');return value}
function check(name,condition,detail){assert.ok(condition,name+(detail?' '+JSON.stringify(detail):''));checks.push({name,status:'PASS'})}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function employeeFixture(options={}){
 const listeners=new Map(),events=[],requests=[];
 const host={hidden:true,innerHTML:'',querySelector(selector){return {addEventListener(event,callback){listeners.set(selector+':'+event,callback)}}},querySelectorAll(){return []}};
 let current;
 const setIdentity=(label='A',changes={})=>{
  current={session:{access_token:'SYN-'+label+'-TOKEN',user:{id:'SYN-'+label+'-USER'}},context:{companyId:'SYN-'+label+'-COMPANY',companyName:'SYN-'+label+'-COMPANY-NAME',employeeId:'SYN-'+label+'-EMPLOYEE',userId:'SYN-'+label+'-USER',role:'employee',status:'active'}};
  Object.assign(current.context,changes);
  return {...current.context};
 };
 setIdentity();
 const window={KUSHE_PHASE1_CONFIG:{supabaseUrl:'https://synthetic.invalid',supabasePublishableKey:'SYN-NOT-A-KEY'},KusheAuthGate:{session(){return current.session},companyContext(){return current.context}},dispatchEvent(event){events.push(event.type)}};
 const fetch=(url,request)=>new Promise((resolve,reject)=>requests.push({url,request,resolve,reject}));
 // Deliberately keep accepting resolved replies after abort: the generation
 // guard must protect against responses already buffered or APIs ignoring abort.
 vm.runInNewContext(source('assets/js/employee-shell.js'),{window,document:{querySelector(selector){return selector==='#employeeShellView'?host:null}},fetch,AbortController:options.withoutAbort?undefined:AbortController,Event:class Event{constructor(type){this.type=type}}},{filename:'employee-shell.js'});
 const payload=(context=current.context,label='current')=>({schema:'kushe-employee-read-projection-v1',companyId:context.companyId,employeeId:context.employeeId,role:'employee',employee:{id:context.employeeId,name:context.employeeId+'-NAME'},projects:[{id:label+'-PROJECT',name:label+'-PRIVATE-PROJECT',address:'SYN-ADDRESS'}],attendance:[],dailyLogs:[],materialUsages:[],cashCollections:[]});
 const reply=(index,value=payload(),status=200)=>requests[index].resolve({ok:status>=200&&status<300,status,async json(){return value}});
 return {shell:window.KusheEmployeeShell,host,requests,events,listeners,setIdentity,payload,reply,get current(){return current}};
}
async function employeeChecks(){
 {
  const f=employeeFixture(),context={...f.current.context},pending=f.shell.start(context);
  check('employee: exactly one synthetic RPC request',f.requests.length===1);
  check('employee: unchanged RPC contract',f.requests[0].url==='https://synthetic.invalid/rest/v1/rpc/employee_erp_read_projection'&&f.requests[0].request.method==='POST'&&f.requests[0].request.body==='{}');
  check('employee: request uses captured synthetic token',f.requests[0].request.headers.Authorization==='Bearer SYN-A-TOKEN');
  f.reply(0,f.payload(context,'valid'));
  check('employee: current response ready',(await pending).status==='READY');
  check('employee: current projection and HTML visible',f.shell.snapshot().employeeId===context.employeeId&&!f.host.hidden&&f.host.innerHTML.includes('valid-PRIVATE-PROJECT'));
  f.listeners.get('#employeeLogout:click')();
  check('employee: logout event contract preserved',same(f.events,['kushe:employee-logout']));
  cases.push('current employee RPC and logout');
 }
 for(const late of ['success','failure','binding-error']){
  const f=employeeFixture(),a={...f.current.context},pendingA=f.shell.start(a);
  f.shell.clear();
  check(late+': clear aborts prior request',f.requests[0].request.signal.aborted);
  const b=f.setIdentity('B'),pendingB=f.shell.start(b);
  f.reply(1,f.payload(b,'B'));
  check(late+': B becomes ready',(await pendingB).status==='READY');
  const before={snapshot:f.shell.snapshot(),html:f.host.innerHTML,hidden:f.host.hidden};
  if(late==='success')f.reply(0,f.payload(a,'A'));
  else if(late==='failure')f.requests[0].reject(new Error('SYN-LATE-FAILURE'));
  else f.reply(0,{message:'EMPLOYEE_BINDING_REQUIRED'},403);
  check(late+': late A returns stale',(await pendingA).status==='STALE');
  check(late+': late A leaves B projection and UI exact',same(before,{snapshot:f.shell.snapshot(),html:f.host.innerHTML,hidden:f.host.hidden}));
  cases.push('late A '+late+' cannot replace B');
 }
 for(const late of ['success','failure']){
  const f=employeeFixture(),context={...f.current.context},pending=f.shell.start(context);
  f.shell.clear();
  if(late==='success')f.reply(0,f.payload(context,'CLEARED'));
  else f.requests[0].reject(new Error('SYN-LATE-CLEAR-FAILURE'));
  check('clear '+late+': stale status',(await pending).status==='STALE');
  check('clear '+late+': projection stays null and host empty hidden',f.shell.snapshot()===null&&f.host.hidden&&f.host.innerHTML==='');
  const next=f.shell.start(context);f.reply(1,f.payload(context,'NEXT'));
  check('clear '+late+': valid next load succeeds',(await next).status==='READY'&&f.host.innerHTML.includes('NEXT-PRIVATE-PROJECT'));
  cases.push('clear ignores late '+late+' and permits valid reload');
 }
 {
  const f=employeeFixture(),context={...f.current.context},first=f.shell.start(context),second=f.shell.start(context);
  f.reply(1,f.payload(context,'NEWER'));await second;
  f.reply(0,f.payload(context,'OLDER'));
  check('same identity: obsolete refresh is stale',(await first).status==='STALE');
  check('same identity: newer data retained',f.host.innerHTML.includes('NEWER-PRIVATE-PROJECT')&&!f.host.innerHTML.includes('OLDER-PRIVATE-PROJECT'));
  cases.push('same-principal overlapping refresh');
 }
 {
  const f=employeeFixture(),context={...f.current.context},first=f.shell.start(context);
  let finishJson,notifyJson;
  const jsonStarted=new Promise(resolve=>{notifyJson=resolve});
  f.requests[0].resolve({ok:true,status:200,json:()=>new Promise(resolve=>{finishJson=resolve;notifyJson()})});
  await jsonStarted;
  check('body race: first response is awaiting JSON',typeof finishJson==='function');
  const second=f.shell.start(context);f.reply(1,f.payload(context,'NEW-BODY'));await second;
  finishJson(f.payload(context,'OLD-BODY'));
  check('body race: old decoded payload is stale',(await first).status==='STALE');
  check('body race: new view remains',f.host.innerHTML.includes('NEW-BODY-PRIVATE-PROJECT')&&!f.host.innerHTML.includes('OLD-BODY-PRIVATE-PROJECT'));
  cases.push('late JSON body after new request');
 }
 {
  const f=employeeFixture(),context={...f.current.context},first=f.shell.start(context),second=f.shell.start(context);
  f.requests[0].reject(new Error('SYN-OLD-ERROR'));
  check('pending ownership: old error is stale',(await first).status==='STALE');
  check('pending ownership: old error does not replace loading with error',!f.host.innerHTML.includes('安全檢查未通過'));
  f.shell.clear();
  check('pending ownership: clear still owns and aborts second request',f.requests[1].request.signal.aborted);
  f.reply(1,f.payload(context));
  check('pending ownership: second remains cleared',(await second).status==='STALE'&&f.shell.snapshot()===null&&f.host.hidden);
  cases.push('stale finally cannot detach current request');
 }
 for(const dimension of ['principal','token','company','employee','role','status','logout']){
  const f=employeeFixture(),context={...f.current.context},pending=f.shell.start(context);
  if(dimension==='principal')f.setIdentity('B');
  if(dimension==='token')f.current.session.access_token='SYN-REFRESHED-TOKEN';
  if(dimension==='company')f.current.context.companyId='SYN-DIFFERENT-COMPANY';
  if(dimension==='employee')f.current.context.employeeId='SYN-DIFFERENT-EMPLOYEE';
  if(dimension==='role')f.current.context.role='owner';
  if(dimension==='status')f.current.context.status='inactive';
  if(dimension==='logout')f.current.session=null;
  f.reply(0,f.payload(context,'STALE'));
  check(dimension+': context change rejects response',(await pending).status==='STALE');
  check(dimension+': no prior employee data or empty loading remains',f.shell.snapshot()===null&&!f.host.innerHTML.includes('STALE-PRIVATE-PROJECT')&&f.host.innerHTML.includes('安全檢查未通過'));
  cases.push('identity fence for '+dimension);
 }
 for(const dimension of ['company','employee']){
  const f=employeeFixture(),context={...f.current.context},pending=f.shell.start(context),value=f.payload(context,'MISMATCH');
  value[dimension==='company'?'companyId':'employeeId']='SYN-OTHER';f.reply(0,value);
  const outcome=await pending;
  check(dimension+': payload identity mismatch blocks',outcome.status==='BLOCKED'&&outcome.code==='EMPLOYEE_PROJECTION_IDENTITY_MISMATCH');
  check(dimension+': mismatched projection never shown',f.shell.snapshot()===null&&!f.host.innerHTML.includes('MISMATCH-PRIVATE-PROJECT'));
  cases.push('server response identity mismatch '+dimension);
 }
 {
  const f=employeeFixture(),context={...f.current.context},pending=f.shell.start(context);
  f.requests[0].reject(new Error('SYN-CURRENT-FAILURE'));
  check('current failure: blocked contract retained',(await pending).status==='BLOCKED');
  check('current failure: safe error with logout',f.shell.snapshot()===null&&f.host.innerHTML.includes('安全檢查未通過')&&f.listeners.has('#employeeLogout:click'));
  const next=f.shell.start(context);f.reply(1,f.payload(context,'RECOVERED'));
  check('current failure: retry succeeds',(await next).status==='READY'&&f.host.innerHTML.includes('RECOVERED-PRIVATE-PROJECT'));
  cases.push('current failure and retry');
 }
 {
  const f=employeeFixture(),context=f.setIdentity('A',{employeeId:''}),pending=f.shell.start(context);
  f.reply(0,{message:'EMPLOYEE_BINDING_REQUIRED'},403);
  check('unbound employee: binding-required contract retained',(await pending).status==='BLOCKED');
  check('unbound employee: specific safe view retained',f.shell.snapshot()===null&&f.host.innerHTML.includes('帳號尚未綁定員工'));
  cases.push('unbound employee safe view');
 }
 {
  const f=employeeFixture(),context={...f.current.context,employeeId:'SYN-STALE-EMPLOYEE'};
  check('stale start context: blocks before fetch',(await f.shell.start(context)).status==='BLOCKED'&&f.requests.length===0);
  f.current.session=null;
  check('missing auth: blocks before fetch',(await f.shell.start(context)).status==='BLOCKED'&&f.requests.length===0);
  cases.push('start context validation');
 }
 {
  const f=employeeFixture({withoutAbort:true}),context={...f.current.context},pending=f.shell.start(context);
  f.shell.clear();f.reply(0,f.payload(context,'NO-ABORT'));
  check('without AbortController: generation still ignores response',(await pending).status==='STALE'&&f.shell.snapshot()===null&&f.host.hidden);
  cases.push('generation remains authoritative without abort support');
 }
}

function parseCsv(input){
 const text=input.replace(/^\uFEFF/,''),rows=[];let row=[],field='',quoted=false,inQuotes=false,atStart=true;
 const pushField=()=>{row.push({text:field,quoted});field='';quoted=false;atStart=true};
 const pushRow=()=>{pushField();rows.push(row);row=[]};
 for(let index=0;index<text.length;index++){
  const char=text[index];
  if(inQuotes){if(char==='"'){if(text[index+1]==='"'){field+='"';index++}else inQuotes=false}else field+=char;continue}
  if(atStart&&char==='"'){quoted=true;inQuotes=true;atStart=false;continue}
  if(char===','){pushField();continue}
  if(char==='\r'||char==='\n'){if(char==='\r'&&text[index+1]==='\n')index++;pushRow();continue}
  field+=char;atStart=false;
 }
 assert.equal(inQuotes,false,'CSV field quotes must close');
 if(field!==''||row.length||quoted)pushRow();
 return rows;
}
async function csvChecks(){
 const dangerous=['=1+1','+SUM(1,2)','-1+2','@SUM(1,2)','  =1+1','\t=1+1','\r=1+1','\n=1+1','\u00a0+1+1','\u0000=1+1','\u007f=1+1','\u200b=1+1','\u202e=1+1','＝1+1','＋1+1','－1+1','＠SUM(1,2)',"'=1+1",'\tplain text','\r\nplain text','=1+1";,=2+2\r\n@SUM(1,2)','-100'];
 const safe=['普通工程','A,B;C "quoted"\r\nNext line','0','  正常案場','A=1+1'];
 const names=dangerous.concat(safe),elements=[];
 function element(tag){const selectors=new Map(),node={tag,className:'',innerHTML:'',value:'all',children:[],appendChild(child){this.children.push(child)},remove(){},click(){this.clicked=true},focus(){},querySelector(selector){if(!selectors.has(selector))selectors.set(selector,element(selector));return selectors.get(selector)}};elements.push(node);return node}
 const document={body:element('body'),createElement:element,getElementById(){return null},addEventListener(){},removeEventListener(){}};
 let blob;
 const window={};
 vm.runInNewContext(source('assets/js/commission-history-audit.js'),{window,document,Blob,URL:{createObjectURL(value){blob=value;return 'blob:synthetic-only'},revokeObjectURL(){}},setTimeout(){}},{filename:'commission-history-audit.js'});
 const state={projects:[],employees:[],dailyLogs:[],commissions:[],billings:[],receivables:[],payroll:[]};
 names.forEach((name,index)=>{
  const project='SYN-P-'+index,employee='SYN-E-'+index,group='SYN-G-'+index,bill='SYN-BILL-'+index;
  state.projects.push({id:project,name});state.employees.push({id:employee,name});
  state.dailyLogs.push({id:'SYN-L-'+index,batchId:'SYN-BATCH-'+index,groupId:group,project,employee,employeeName:name,date:'2026-11-01',groupTotal:100.25,items:[{qty:1,price:100.25,untaxedSubtotal:100.25,billingId:bill}],rate:50,commission:75.5,commissionEnabled:true,untaxedPerformance:100.25});
  state.billings.push({id:bill,number:name,project,preTaxAmount:100.25,sourceItemRefs:[{sourceGroupKey:group}]});
 });
 const before=JSON.stringify(state),store={getState(){return state},monthlyPayrollGroups(){return []},payrollHistoryLock(){return {locked:false}},dailyLogCommissionSettlementLock(){return {locked:false}}};
 window.KuSheCommissionHistoryAudit.open(store);
 const controls=elements.find(node=>node.className==='commission-audit-controls');
 check('CSV: original export action available',Boolean(controls));
 controls.querySelector('[data-audit-csv]').onclick();
 check('CSV: exported Blob produced by actual click handler',blob instanceof Blob);
 const output=await blob.text(),rows=parseCsv(output),headers=['日期','案場','請款單號','員工','個人比例','未稅施工額','原抽成','正確試算','差額','狀態','人工查核原因'];
 check('CSV: exact original headers retained',same(rows[0].map(field=>field.text),headers));
 check('CSV: record count survives delimiter and newline payloads',rows.length===names.length+1);
 check('CSV: all records keep exact eleven fields',rows.every(row=>row.length===11));
 const byProject=new Map(rows.slice(1).map(row=>[row[1].text,row]));
 for(const [index,name] of names.entries()){
  const guarded=index<dangerous.length,expected=(guarded?"'\t":'')+name,row=byProject.get(expected);
  check('CSV '+index+': text prefix and original content survive actual parse',Boolean(row),{name});
  check('CSV '+index+': project, billing and employee are protected consistently',[1,2,3].every(column=>row[column].quoted&&row[column].text===expected));
  check('CSV '+index+': calculated numeric cells remain numeric and exact',same(row.slice(4,9).map(field=>[field.text,field.quoted]),[['50',false],['100.25',false],['75.5',false],['50',false],['-25.5',false]]));
  check('CSV '+index+': numeric negative difference retains sign',Number(row[8].text)===-25.5);
  if(guarded)check('CSV '+index+': text does not begin a formula after whitespace stripping',!/^\s*[=+\-@＝＋－＠]/u.test(row[1].text));
 }
 check('CSV: export never changes any saved source value',JSON.stringify(state)===before);
 check('CSV: no storage or network API is exposed to exporter fixture',!('fetch' in window)&&!('localStorage' in window));
 cases.push('CSV original handler with '+dangerous.length+' guarded and '+safe.length+' ordinary strings, parsed fields and numeric controls');
 return {records:names.length,dangerousTextCases:dangerous.length,ordinaryTextCases:safe.length,guard:'apostrophe followed by tab, inside escaped quoted text field',numericCells:'finite calculated numbers emitted without text guard or quotes',sourceUnchanged:JSON.stringify(state)===before,spreadsheetRuntimeExecuted:false,limitation:'CSV bytes and parsed fields verified; no Excel/LibreOffice was launched. No universal guarantee for arbitrary downstream import, editing, saving and reopening.'};
}

(async()=>{
 await employeeChecks();
 const csv=await csvChecks();
 const report={schema:'k38-security-modules-acceptance-v1',status:'PASS',syntheticOnly:true,networkAccess:false,productionDataAccess:false,sourceHashes:sources,cases,counts:{cases:cases.length,passed:checks.length,failed:0},checks,csv,limitations:['Actual original modules execute in isolated JavaScript VMs with synthetic fetch/DOM, not a full authenticated browser session.','Employee authorization remains enforced by the existing backend; these tests cover client lifecycle and response ownership.']};
 if(option('--output')){const target=path.resolve(option('--output'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(report,null,2)+'\n')}
 process.stdout.write(JSON.stringify({status:report.status,counts:report.counts,sourceHashes:sources,csv},null,2)+'\n');
})().catch(error=>{process.stderr.write(String(error.stack||error)+'\n');process.exitCode=1});
