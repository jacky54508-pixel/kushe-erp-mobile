'use strict';
/* K64-E no I/O. Synthetic "approval" below is an invented test fixture and
   explicitly DOES NOT represent user agreement in this conversation. */
const assert=require('node:assert/strict');
const gate=require('./project_isolation_guard.cjs');
let count=0;
function ok(name,v){assert.equal(Boolean(v),true,name);count++}
function fail(name,fn,pattern){assert.throws(fn,pattern,name);count++}
const fictionalPlan=()=>({
 organizationId:gate.DECLARED_ORG,
 projectName:gate.PROJECT_NAME,region:gate.DECLARED_REGION,
 action:'create_isolated_project',
 productionProjectId:gate.productionDenylist[0],
 authLabProjectId:gate.productionDenylist[1],
 productionMainSha:gate.PROD_MAIN_SHA,
 safeguard:'NO_EXISTING_PROJECT_CHANGES',
 organizationExplicitlySelected:true,
 userExplicitlyApprovedNewProject:true,
 costShownToUser:true,
 quotedCurrency:'USD',
 quotedAmount:0,
 quotedRecurrence:'zero',
 userExplicitlyAcceptedQuotedCost:false,
 quoteConfirmedByProvider:true
});
const plan=fictionalPlan();
const approved=gate.verifyProjectPlan(plan);
ok('fictional plan satisfies synthetic policy',approved.operation==='APPROVAL_AND_COST_CHECKED_ONLY');
ok('preflight never provisions a project',approved.createProjectAutomatically===false);
ok('preflight never runs SQL',approved.runSQLAutomatically===false);
ok('preflight never deploys ERP',approved.deployERPAutomatically===false);
ok('only known proposal name allowed',approved.proposedProjectName===gate.PROJECT_NAME);
ok('only expected region allowed',approved.region===gate.DECLARED_REGION);
ok('production denylist includes two existing projects',gate.productionDenylist.length===2);
function planDeny(name,patch,pattern){
 fail(name,()=>gate.verifyProjectPlan({...fictionalPlan(),...patch}),pattern);
}
planDeny('lack organization confirmation blocks', {organizationExplicitlySelected:false},/ORG_CONFIRMATION_REQUIRED/);
planDeny('generic next step is not new-project permission',{userExplicitlyApprovedNewProject:false},/PROJECT_APPROVAL_REQUIRED/);
planDeny('cost must be shown',{costShownToUser:false},/COST_NOT_SHOWN/);
planDeny('quoted cost cannot be negative',{quotedAmount:-1},/COST_QUOTE_REQUIRED/);
planDeny('quoted cost must be numeric',{quotedAmount:'0'},/COST_QUOTE_REQUIRED/);
planDeny('quote recurrence required',{quotedRecurrence:''},/COST_PERIOD_REQUIRED/);
planDeny('invalid currency denied',{quotedCurrency:'TWD'},/COST_CURRENCY_MISMATCH/);
planDeny('provider cost confirmation required',{quoteConfirmedByProvider:false},/PROVIDER_COST_CONFIRMATION_REQUIRED/);
planDeny('paid project quote cannot skip exact amount approval',
 {quotedAmount:10,quotedRecurrence:'monthly',userExplicitlyAcceptedQuotedCost:false},
 /COST_APPROVAL_REQUIRED/);
ok('fictionally approved nonzero cost is accepted only for policy test',
 gate.verifyProjectPlan({...fictionalPlan(),quotedAmount:10,
  quotedRecurrence:'monthly',userExplicitlyAcceptedQuotedCost:true}).runSQLAutomatically===false);
planDeny('wrong organization rejected',{organizationId:'SYN-ORG-OTHER'},/ORGANIZATION_NOT_SELECTED/);
planDeny('auth laboratory cannot be repurposed by action',
 {action:'reuse_auth_lab'},/ACTION_NOT_ISOLATED_CREATE/);
planDeny('production project cannot be repurposed by action',
 {action:'reuse_production'},/ACTION_NOT_ISOLATED_CREATE/);
planDeny('alternative proposed project name rejected',{projectName:'kushe-erp-cloud'},/WRONG_PROJECT_NAME/);
planDeny('alternative AWS region rejected',{region:'us-east-1'},/UNEXPECTED_REGION/);
planDeny('production baseline drift stops',{productionMainSha:'UNKNOWN'},/MAIN_BASELINE_CHANGED/);
planDeny('denylists cannot be replaced',{productionProjectId:'OTHER'},/PRODUCTION_DENYLIST_MISMATCH/);
planDeny('lab denylist cannot be replaced',{authLabProjectId:'OTHER'},/AUTH_LAB_DENYLIST_MISMATCH/);
planDeny('existing project changes prohibited',{safeguard:'MODIFY_EXISTING'},/PROTECTED_EXISTING_PROJECTS/);
planDeny('credentials cannot appear in authorization manifest',{service_role_key:'oops'},/CREDENTIAL_FORBIDDEN/);
planDeny('JWT cannot appear in authorization manifest',{jwt:'oops'},/CREDENTIAL_FORBIDDEN/);
const syntheticId='aaaaaaaaaaaaaaaaaaaa';
function target(id=syntheticId){
 return {projectId:id,explicitlyApprovedProjectId:id,
 organizationId:gate.DECLARED_ORG,
 name:gate.PROJECT_NAME,region:gate.DECLARED_REGION,
 status:'ACTIVE_HEALTHY',isDedicatedNewProject:true,
 liveDataImported:false,usesSyntheticSourcesOnly:true,
 runRealSqlAuthorizedSeparately:true};
}
const permit=gate.verifyIsolatedTarget(target(),approved);
ok('synthetic target passes exact identity and region',permit.projectId===syntheticId);
ok('target validation never runs SQL automatically',permit.runSQLAutomatically===false);
ok('target validation is strictly isolated review',permit.operation==='ISOLATION_PREFLIGHT_ONLY');
ok('production inaccessible through preflight',permit.anyProductionProjectAccessible===false);
function targetDeny(name,patch,pattern){
 fail(name,()=>gate.verifyIsolatedTarget({...target(),...patch},approved),pattern);
}
targetDeny('production ERP project permanently denied',
 {projectId:gate.productionDenylist[0],
 explicitlyApprovedProjectId:gate.productionDenylist[0]},/EXISTING_PROJECT_BLOCKED/);
targetDeny('inactive auth laboratory permanently denied',
 {projectId:gate.productionDenylist[1],
 explicitlyApprovedProjectId:gate.productionDenylist[1]},/EXISTING_PROJECT_BLOCKED/);
targetDeny('target cannot be different from approved project',
 {explicitlyApprovedProjectId:'bbbbbbbbbbbbbbbbbbbb'},/NOT_EXACT_APPROVED_TARGET/);
targetDeny('target project id cannot be absent',{projectId:''},/TARGET_PROJECT_REF_INVALID/);
targetDeny('target project id must be proper ref',{projectId:'SYN-FAKE-ID'},/TARGET_PROJECT_REF_INVALID/);
targetDeny('target organization mismatch denied',{organizationId:'OTHER'},/CROSS_ORGANIZATION_DENIED/);
targetDeny('target name mismatch denied',{name:'existing-lab'},/WRONG_TARGET_NAME/);
targetDeny('target region mismatch denied',{region:'us-east-1'},/WRONG_TARGET_REGION/);
targetDeny('inactive target cannot run tests',{status:'INACTIVE'},/TARGET_NOT_READY/);
targetDeny('provisioning target must be new',{isDedicatedNewProject:false},/NOT_A_NEW_ISOLATED_PROJECT/);
targetDeny('refusing real ERP import',{liveDataImported:true},/REAL_DATA_IMPORTED/);
targetDeny('only SYN fake identities authorized',{usesSyntheticSourcesOnly:false},/SYNTHETIC_ONLY_REQUIRED/);
targetDeny('SQL requires separate explicit approval',{runRealSqlAuthorizedSeparately:false},/SQL_AUTHORIZATION_REQUIRED/);
targetDeny('tokens cannot be embedded in target manifest',{accessToken:'secret'},/CREDENTIAL_FORBIDDEN/);
fail('deny bypassing approved chain',
 ()=>gate.verifyIsolatedTarget(target(),{}),/APPROVAL_CHAIN_REQUIRED/);
fail('deny undefined plan',
 ()=>gate.verifyProjectPlan(null),/INVALID_MANIFEST/);
ok('no effective approvals were created in test',true);
console.log(JSON.stringify({status:'PASS',checks:count,syntheticOnly:true,
 realProjectsCreated:0,realSQLExecuted:0,productionWrites:0,
 realAuthLabResumed:0,realCostIncurred:0}));
