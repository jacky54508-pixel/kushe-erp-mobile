'use strict';
/* K64-E provisioning safety preflight.
 * Pure local policy checker, zero Supabase, network, database or filesystem I/O.
 * Approved plans are constructed only in synthetic tests; no real approval is
 * ever held in this repository. The function cannot provision or execute SQL.
 */
const PROD_REF='jimcybsztnwfzrnvexsp';
const AUTH_LAB_REF='ldktrfgzzzmklhsnfrol';
const DECLARED_ORG='rzivtnjmrbyajwzhnmdd';
const DECLARED_REGION='ap-southeast-1';
const PROJECT_NAME='kushe-k64-isolated-lab';
const PROD_MAIN_SHA='197c1561f4c8f0c3f4e665a0908be3f4482bba71';
const REF=/^[a-z0-9]{20}$/;
const PROTECTED=new Set([PROD_REF,AUTH_LAB_REF]);
const HAS=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
function check(ok,reason){if(!ok)throw Error(reason);}
function text(v){return typeof v==='string'?v.trim():'';}
function assertNoSecretFields(obj){
 check(obj&&typeof obj==='object'&&!Array.isArray(obj),'K64E_INVALID_MANIFEST');
 const forbidden=/pass(word)?|secret|token|jwt|service.role|private.key|credential|key$/i;
 check(!Object.keys(obj).some(k=>forbidden.test(k)),'K64E_CREDENTIAL_FORBIDDEN');
}
function verifyProjectPlan(info){
 assertNoSecretFields(info);
 check(info.organizationId===DECLARED_ORG,'K64E_ORGANIZATION_NOT_SELECTED');
 check(info.projectName===PROJECT_NAME,'K64E_WRONG_PROJECT_NAME');
 check(info.region===DECLARED_REGION,'K64E_UNEXPECTED_REGION');
 check(info.action==='create_isolated_project','K64E_ACTION_NOT_ISOLATED_CREATE');
 check(info.productionProjectId===PROD_REF,'K64E_PRODUCTION_DENYLIST_MISMATCH');
 check(info.authLabProjectId===AUTH_LAB_REF,'K64E_AUTH_LAB_DENYLIST_MISMATCH');
 check(info.productionMainSha===PROD_MAIN_SHA,'K64E_MAIN_BASELINE_CHANGED');
 check(info.safeguard==='NO_EXISTING_PROJECT_CHANGES','K64E_PROTECTED_EXISTING_PROJECTS');
 // Isolated project provisioning is a separate user's cost-bearing act.
 // A generic "next step" is not explicit project + cost approval.
 check(info.organizationExplicitlySelected===true,'K64E_ORG_CONFIRMATION_REQUIRED');
 check(info.userExplicitlyApprovedNewProject===true,'K64E_PROJECT_APPROVAL_REQUIRED');
 check(info.costShownToUser===true,'K64E_COST_NOT_SHOWN');
 check(info.quotedCurrency==='USD','K64E_COST_CURRENCY_MISMATCH');
 check(typeof info.quotedAmount==='number'&&Number.isFinite(info.quotedAmount)&&info.quotedAmount>=0,
  'K64E_COST_QUOTE_REQUIRED');
 check(['monthly','hourly','zero'].includes(info.quotedRecurrence),'K64E_COST_PERIOD_REQUIRED');
 check(info.quotedAmount===0||info.userExplicitlyAcceptedQuotedCost===true,
  'K64E_COST_APPROVAL_REQUIRED');
 check(info.quoteConfirmedByProvider===true,'K64E_PROVIDER_COST_CONFIRMATION_REQUIRED');
 return Object.freeze({
  operation:'APPROVAL_AND_COST_CHECKED_ONLY',organizationId:DECLARED_ORG,
  proposedProjectName:PROJECT_NAME,region:DECLARED_REGION,
  createProjectAutomatically:false,runSQLAutomatically:false,
  deployERPAutomatically:false
 });
}
function verifyIsolatedTarget(info,approved){
 assertNoSecretFields(info);
 check(approved&&approved.operation==='APPROVAL_AND_COST_CHECKED_ONLY'&&
  approved.createProjectAutomatically===false,'K64E_APPROVAL_CHAIN_REQUIRED');
 check(typeof info.projectId==='string'&&REF.test(info.projectId),
  'K64E_TARGET_PROJECT_REF_INVALID');
 check(!PROTECTED.has(info.projectId),'K64E_EXISTING_PROJECT_BLOCKED');
 check(info.projectId===info.explicitlyApprovedProjectId,'K64E_NOT_EXACT_APPROVED_TARGET');
 check(info.organizationId===DECLARED_ORG,'K64E_CROSS_ORGANIZATION_DENIED');
 check(info.name===PROJECT_NAME,'K64E_WRONG_TARGET_NAME');
 check(info.region===DECLARED_REGION,'K64E_WRONG_TARGET_REGION');
 check(info.status==='ACTIVE_HEALTHY','K64E_TARGET_NOT_READY');
 check(info.isDedicatedNewProject===true,'K64E_NOT_A_NEW_ISOLATED_PROJECT');
 check(info.liveDataImported===false,'K64E_REAL_DATA_IMPORTED');
 check(info.usesSyntheticSourcesOnly===true,'K64E_SYNTHETIC_ONLY_REQUIRED');
 check(info.runRealSqlAuthorizedSeparately===true,'K64E_SQL_AUTHORIZATION_REQUIRED');
 // Even a green preflight does not run SQL; SQL must be separately reviewed
 // for actual RLS and RPC behavior in the unique sandbox.
 return Object.freeze({
  operation:'ISOLATION_PREFLIGHT_ONLY',projectId:info.projectId,
  runSQLAutomatically:false,anyProductionProjectAccessible:false
 });
}
module.exports=Object.freeze({
 verifyProjectPlan,verifyIsolatedTarget,
 PROJECT_NAME,DECLARED_REGION,DECLARED_ORG,PROD_MAIN_SHA,
 productionDenylist:Object.freeze([PROD_REF,AUTH_LAB_REF])
});
