"""Synthetic additions to the existing K30 fixture for whole-interface review.

No user data, backup, credentials or production service is read. All changes in
this file are installed before the baseline snapshot in a fresh loopback profile.
"""
from copy import deepcopy


def build_fixture(base):
    state = deepcopy(base)
    state['meta']['k35Synthetic'] = True
    state['settings'].update(company='酷舍企業有限公司（介面驗收）', contact='合成管理者',
                             phone='04-0000-0000', address='合成測試地址', defaultTax=5)
    names = {}
    for i, row in enumerate(state['customers']):
        names[row['id']] = ['和映建設（合成）', '青禾建設（合成）'][i % 2]
    for i, row in enumerate(state['projects']):
        names[row['id']] = ['和映里一期（合成）', '晨光居（合成）', '青禾苑 A 區（合成）',
                            '青禾苑 B 區（合成）', '晴川匯（合成）'][i % 5]
        row.setdefault('startDate', '2026-03-01')
        row.setdefault('createdAt', '2026-03-01T02:00:00.000Z')
    for i, row in enumerate(state['employees']):
        names[row['id']] = ['陳師傅（合成）', '林師傅（合成）', '王師傅（合成）'][i % 3]
    for i, row in enumerate(state['banks']):
        names[row['id']] = ['公司營運帳戶（合成）', '工程收款帳戶（合成）'][i % 2]
    for key in ('customers', 'projects', 'employees', 'banks'):
        for row in state[key]:
            row['name'] = names[row['id']]
    for rows in state.values():
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            for field in ('project', 'customer', 'employee', 'bank'):
                value = row.get(field) or row.get(field + 'Id')
                if value in names:
                    row[field + 'Name'] = names[value]
    customer, project = 'SYN-K30-CUSTOMER', 'SYN-K30-PROJECT-A'
    vendor = {'id':'SYN-K35-VENDOR','name':'合成建材供應商','contact':'合成窗口',
              'phone':'04-0000-0101','status':'啟用'}
    state['vendors'].append(vendor)
    state['materials'].extend([
        {'id':'SYN-K35-MATERIAL-A','name':'修補材料（合成）','code':'SYN-001','model':'白色 5L',
         'vendor':vendor['id'],'vendorName':vendor['name'],'unit':'桶','unitPrice':1200,
         'openingStock':12,'openingQuantity':12,'inventoryInitialized':True,'status':'啟用'},
        {'id':'SYN-K35-MATERIAL-B','name':'保護膠帶（合成）','code':'SYN-002','model':'48 mm',
         'vendor':vendor['id'],'vendorName':vendor['name'],'unit':'箱','unitPrice':600,
         'openingStock':8,'openingQuantity':8,'inventoryInitialized':True,'status':'啟用'}
    ])
    state['payables'].append({'id':'SYN-K35-PAYABLE','date':'2026-10-15',
        'vendor':vendor['id'],'vendorName':vendor['name'],'project':project,
        'projectName':names[project],'category':'材料費','description':'修補材料採購（合成）',
        'amount':12600,'paid':0,'status':'未付','sourceType':'manual',
        'note':'SYN-K35 介面驗收合成記錄'})
    state['quotations'].append({'id':'SYN-K35-QUOTE','number':'Q-SYN-202610-001',
        'date':'2026-10-12','customer':customer,'customerName':names[customer],
        'project':project,'projectName':names[project],'pricingMode':'mixed',
        'taxMode':'未稅','status':'已確認','amount':120000,'tax':6000,'total':126000,
        'lumpSumTotal':120000,'internalNote':'SYN-K35 只供介面驗收',
        'publicNote':'依實際完成數量計價；本筆為合成測試資料。',
        'lines':[{'id':'SYN-K35-QUOTE-LINE','house':'A1','item':'建材表面修繕（合成）',
                  'unit':'式','qty':20,'price':6000,'subtotal':120000,'amount':120000,
                  'pricingType':'actual','note':'施工範圍依現場確認'}]})
    return state


SYNTHETIC_APP_CONTRACT = r"""() => {
  if (location.hostname !== '127.0.0.1' || !window.__k28Seeded ||
      !KuSheERPStore.getState().meta.k35Synthetic) throw Error('K35_SYNTHETIC_ONLY');
  const gate = window.KusheAuthGate;
  gate.resolveCompanyContext = async () => gate.companyContext();
  gate.firstAllowedRoute = () => 'dashboard';
  const sync = window.KusheCloudSync;
  Object.assign(sync, {
    autoStatus: () => ({enabled:false,status:'DISABLED',message:'本機合成資料驗收'}),
    startAutoBackup(){}, stopAutoBackup(){}, close(){},
    subscribe: () => () => {},
    open(){throw Error('K35_REMOTE_SYNC_NOT_AVAILABLE_IN_FIXTURE');},
    setDeviceMode(){throw Error('K35_DEVICE_SECURITY_IS_NOT_UNDER_TEST');}
  });
  window.__k35Synthetic = true;
}"""


NEW_WORK = {
    'date':'2026-10-15','employeeIds':['SYN-K30-EMPLOYEE'],
    'commissionRates':{'SYN-K30-EMPLOYEE':50},
    'commissionBases':{'SYN-K30-EMPLOYEE':'preTax'},
    'workRates':{'SYN-K30-EMPLOYEE':2000},
    'lines':[{'project':'SYN-K30-PROJECT-A','house':'A2','item':'門框修繕（合成）',
              'itemName':'門框修繕（合成）','unit':'樘','qty':'10','inputPrice':1200,
              'unitPrice':1200,'taxMode':'未稅','sourceType':'manual','pricingType':'actual',
              'billable':True,'workItemId':''}],
    'workOnly':False,'commissionEnabled':True,'workMode':'daily','workQty':1,
    'note':'SYN-K35 新增前置合成資料；僅供畫面驗收'
}
