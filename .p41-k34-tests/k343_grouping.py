"""K34.3A pure-DOM grouping acceptance (synthetic only; never saves ERP data)."""
from pathlib import Path

from k30_fixture import ARS, PREFIX


def check_project_group(page, report, device, output: Path):
    key = ARS[0]
    result = page.evaluate(r"""(opts) => {
      const app = document.querySelector('#receivablesApp');
      const list = app?.querySelector('.ar-list');
      const first = [...(list?.children || [])].find(e => e.dataset.arRecord === 'ar:' + opts.id);
      if (!first) throw new Error('K343 original synthetic source was not rendered');
      const customer = opts.prefix + 'CUSTOMER';
      const project = opts.prefix + 'PROJECT-A';
      const name = opts.prefix + '合成客戶';
      const models = new Map();
      const model = (customerId, projectId, projectName) => ({
        row:{customer:customerId, project:projectId}, customerName:name, projectName
      });
      models.set(opts.id, model(customer, project, project));
      const make = (id, gross, outstanding, projectName=project, status='未收') => {
        const record = document.createElement('details');
        record.className = 'ar-record';
        record.dataset.arRecord = 'ar:' + id;
        record.innerHTML = '<summary class="ar-record-summary">' +
          '<span class="ar-identity"><strong></strong><span class="ar-reference"></span></span>' +
          '<span class="ar-money"><strong></strong></span>' +
          '<span class="ar-money ar-open-amount"><strong></strong></span>' +
          '<span class="ar-status"><strong></strong></span>' +
          '<span class="ar-chevron" aria-hidden="true"></span></summary>' +
          '<div class="ar-record-body">合成請款明細（不可收款）</div>';
        const top=record.querySelector('summary');
        top.querySelector('.ar-identity strong').textContent=projectName;
        top.querySelector('.ar-reference').textContent=id;
        top.querySelectorAll('.ar-money strong')[0].textContent=gross;
        top.querySelectorAll('.ar-money strong')[1].textContent=outstanding;
        top.querySelector('.ar-status strong').textContent=status;
        return record;
      };
      const secondId=opts.prefix+'NOVEMBER-OTHER-BILL';
      const second=make(secondId,'$10,500','$5,000');
      models.set(secondId, model(customer,project,project));
      const doc=make(opts.prefix+'EXTERNAL-DOCUMENT','$30,000','$15,000');
      doc.dataset.arRecord='group:'+opts.prefix+'EXTERNAL-DOCUMENT';
      const caption=document.createElement('span');
      caption.className='bg-caption';
      caption.textContent=name;
      const source=document.createElement('div');
      source.dataset.expandReceivable=opts.id;
      doc.querySelector('.ar-record-body').append(caption,source);
      const otherCustomer=make(opts.prefix+'OTHER-CUSTOMER','$100,000','$90,000');
      models.set(opts.prefix+'OTHER-CUSTOMER',model(opts.prefix+'OTHER-CUSTOMER-ID',project,project));
      const otherProject=make(opts.prefix+'OTHER-PROJECT','$200,000','$180,000',opts.prefix+'PROJECT-B');
      models.set(opts.prefix+'OTHER-PROJECT',model(customer,opts.prefix+'PROJECT-B',opts.prefix+'PROJECT-B'));
      const originalGroupCount=list.querySelectorAll(':scope > .ar-record[data-ar-record^="group:"]').length;
      const preserved=first.querySelector('button');
      const handler=preserved?.onclick;
      list.append(second,doc,otherCustomer,otherProject);
      const grouped=window.KusheReceivableProjectGroups.enhance(app,models,{
        money:n=>'$'+n.toLocaleString('en-US')
      });
      const groups=list.querySelectorAll(':scope > .ar-k343-project-group');
      const target=groups[0];
      const title=target?.querySelector(':scope > summary');
      const entries=target?.querySelectorAll(':scope > .ar-k343-project-records > .ar-record');
      return {
        grouped,
        projectGroups:groups.length,
        title:title?.innerText||'',
        amounts:[...(title?.querySelectorAll('.ar-k343-project-amount strong')||[])].map(x=>x.textContent),
        count:entries?.length,
        keys:[...(entries||[])].map(r=>r.dataset.arRecord),
        originalActionConnected:!preserved || (preserved.isConnected && preserved.onclick===handler),
        otherCustomerUnmerged:otherCustomer.parentElement===list,
        otherProjectUnmerged:otherProject.parentElement===list,
        originalsGroupedOnlyOnce:[...list.querySelectorAll('[data-ar-record="ar:'+opts.id+'"]')].length===1,
        otherExistingMergeStillOnce:list.querySelectorAll('[data-ar-record^="group:"]').length===originalGroupCount+1,
        targetKey:target?.dataset.arProjectKey,
      };
    }""", {'id': key, 'prefix': PREFIX})
    check = lambda name, ok: report.check(device + ' K34.3A ' + name, ok, result if not ok else None)
    check('three top-level receivable documents grouped once', result['grouped'] == 1 and
          result['projectGroups'] == 1 and result['count'] == 3)
    check('customer/project and visible count in summary',
          PREFIX+'PROJECT-A' in result['title'] and '3 筆請款／合併文件' in result['title'])
    check('visible amounts summed once from current display, not business store',
          result['amounts'] == ['$135,000', '$70,000'])
    check('original and current-month source remain uniquely addressable',
          'ar:' + key in result['keys'] and 'ar:' + PREFIX + 'NOVEMBER-OTHER-BILL' in result['keys'])
    check('existing external document counted once, its originals not duplicated',
          result['otherExistingMergeStillOnce'] and result['originalsGroupedOnlyOnce']
          and 'group:' + PREFIX + 'EXTERNAL-DOCUMENT' in result['keys'])
    check('same project name but different customer stays separate', result['otherCustomerUnmerged'])
    check('same customer but different project stays separate', result['otherProjectUnmerged'])
    check('existing bound action nodes and handlers preserved', result['originalActionConnected'])

    group = page.locator('#receivablesApp .ar-k343-project-group')
    summary = group.locator(':scope > summary')
    check('group starts collapsed', not group.evaluate('(e)=>e.open'))
    summary.scroll_into_view_if_needed()
    summary.focus()
    summary.press('Enter')
    check('keyboard opens grouped source records', group.evaluate('(e)=>e.open') and
          group.locator(':scope > .ar-k343-project-records > .ar-record').count() == 3)
    original = group.locator('[data-ar-record="ar:' + key + '"]')
    original.locator(':scope > summary').click()
    original.locator(':scope > .ar-record-body > .ar-k342-hero').wait_for()
    check('original K34.2 detail and its bound actions still work',
          original.locator('.ar-k342-hero').is_visible()
          and original.locator('.receivable-action-collect:visible').count() == 1)
    check('no group header horizontal overflow',
          summary.evaluate('(e)=>{const r=e.getBoundingClientRect();return r.left >= -1 && r.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1}'))
    page.screenshot(path=output / (device + '-project-group.png'))
    summary.focus()
    summary.press('Space')
    check('keyboard can re-collapse project group', not group.evaluate('(e)=>e.open'))
    guard = page.evaluate(r"""() => {
      const makePair = (status, key) => {
        const rec = document.createElement('details');
        rec.className = 'ar-record';
        rec.dataset.arRecord = 'ar:' + key;
        rec.innerHTML = '<summary class="ar-record-summary">' +
          '<span class="ar-identity"><strong>示意案場</strong></span>' +
          '<span class="ar-money"><strong>$1,000</strong></span>' +
          '<span class="ar-money"><strong>$600</strong></span>' +
          '<span class="ar-status"><strong></strong></span>' +
          '</summary><div class="ar-record-body"></div>';
        rec.querySelector('.ar-status strong').textContent = status;
        return rec;
      };
      const root=document.createElement('div'), list=document.createElement('div');
      list.className='ar-list'; root.append(list);
      list.append(makePair('未收','REVIEW-A'),makePair('待核對','REVIEW-B'));
      const models=new Map(['REVIEW-A','REVIEW-B'].map(key=>[key,{
        row:{customer:'REVIEW-CUSTOMER',project:'REVIEW-PROJECT'},
        customerName:'獨立合成客戶',projectName:'示意案場'
      }]));
      const count=KusheReceivableProjectGroups.enhance(root,models,{money:n=>'    page.evaluate('()=>KusheReceivables.render()')
+n});
      const grouped=root.querySelector('.ar-k343-project-group');
      const review={count,amounts:[...grouped.querySelectorAll(':scope > summary .ar-k343-project-amount strong')].map(e=>e.textContent),
        status:grouped.querySelector('.ar-k343-project-status strong')?.textContent};
      const duplicateRoot=document.createElement('div'), dupList=document.createElement('div');
      dupList.className='ar-list'; duplicateRoot.append(dupList);
      dupList.append(makePair('未收','DUPLICATE'),makePair('未收','DUPLICATE'));
      models.set('DUPLICATE',{row:{customer:'C',project:'P'},customerName:'C',projectName:'P'});
      return {...review,duplicatesBlocked:KusheReceivableProjectGroups.enhance(duplicateRoot,models,{money:n=>'    page.evaluate('()=>KusheReceivables.render()')
+n})===0 &&
        dupList.querySelectorAll(':scope > .ar-record').length===2};
    }""")
    check('unreconciled source cannot show a misleading financial total',
          guard['count'] == 1 and guard['status'] == '待核對'
          and guard['amounts'] == ['待核對', '待核對'])
    check('duplicate source references cannot be grouped', guard['duplicatesBlocked'])
    # Rerender only existing synthetic shell; never persist, merge or post accounting.
    page.evaluate('()=>KusheReceivables.render()')
