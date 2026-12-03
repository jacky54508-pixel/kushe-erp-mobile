#!/usr/bin/env python3
"""Narrow source-diff guard for the K40 presentation-only candidate.

This does not blanket-allow a JavaScript file or whole renderer. Outside the
listed HTML/action fragments, original source bytes must match released K39.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

BASE = '03deb37b681c15212ca20b05308ef0c6cac46fe9'
TREE = 'd28af99b1734da8c4e65c4171ab9010b4f0fcd6a'
ROOT = Path(__file__).resolve().parents[1]
JS_CHANGES = ['assets/js/'+p+'.js' for p in ('quotations','billing','materials','employees','commissions')]
NEW_PUBLIC = ['assets/js/list-actions-k40.js','assets/css/list-actions-k40.css',
              'assets/css/list-quotations-k40.css','assets/css/list-modules-k40.css']
WORKFLOW = '.github/workflows/k40-list-consistency.yml'


def git(*args):
    return subprocess.check_output(['git','-C',str(ROOT),*args])


def function_span(text, name):
    matches=list(re.finditer(r'^  (?:async )?function ([\w$]+)\(',text,re.M))
    chosen=[(i,m) for i,m in enumerate(matches) if m.group(1)==name]
    if len(chosen)!=1:raise ValueError('Expected exactly one top-level function '+name)
    i,m=chosen[0]
    if i+1==len(matches):raise ValueError('Cannot use last function as an allowed block')
    return m.start(),matches[i+1].start()


def replace_function(text,name,replacement):
    start,end=function_span(text,name)
    return text[:start]+replacement+text[end:],text[start:end]


def mask_between(text,start,end):
    if text.count(start)!=1 or text.count(end)!=1:raise ValueError('Expected unique literal presentation markers')
    a=text.index(start);b=text.index(end,a)
    return text[:a]+'<K40_ALLOWED_DESKTOP_HTML>'+text[b:],text[a:b]


def mask_action_cell(text,container):
    if text.count(container)!=1:raise ValueError('Expected one desktop container '+container)
    start=text.index(container);body=text.index('<tbody>',start)
    row_start=text.index('<tr>',body);row_end=text.index('</tr>',row_start)+len('</tr>')
    row=text[row_start:row_end]
    cells=list(re.finditer(r'<td(?:\s[^>]*)?>.*?</td>',row,re.S))
    if not cells:raise ValueError('Actual desktop row has no cells')
    a=row_start+cells[-1].start();b=row_start+cells[-1].end()
    return text[:a]+'<K40_ALLOWED_ACTION_CELL>'+text[b:],text[a:b]


def normalize_index(text):
    for label in ['K40 COMPACT LISTS','K40 LIST ACTIONS']:
        text=re.sub(r'  <!-- '+label+r' BEGIN -->\n.*?  <!-- '+label+r' END -->\n','',text,flags=re.S)
    for path in JS_CHANGES:
        text=re.sub(r'(src="'+re.escape(path)+r')\?[^" ]+',r'\1?<PRESENTATION_CACHE>',text)
    return text


def screen_only(css):
    css=re.sub(r'/\*.*?\*/','',css,flags=re.S)
    depth=0;start=0;groups=[];quote=None;escape=False
    for i,char in enumerate(css):
        if quote:
            if escape:escape=False
            elif char=='\\':escape=True
            elif char==quote:quote=None
            continue
        if char in ('"',"'"):quote=char;continue
        if char=='{':
            if depth==0:
                header=css[start:i].strip();groups.append(header)
                if not re.match(r'^@media\s+screen(?:\s|$|,)',header):return False,groups
            depth+=1
        elif char=='}':
            depth-=1
            if depth<0:return False,groups
            if depth==0:start=i+1
    return depth==0 and not css[start:].strip() and bool(groups),groups


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();checks=[]
    def check(name,ok,details=None):
        checks.append({'name':name,'passed':bool(ok),'details':details})
    before={p:git('show',BASE+':'+p) for p in git('ls-tree','-r','--name-only',BASE).decode().splitlines()}
    check('Accepted K39 base tree is exact',git('rev-parse',BASE+'^{tree}').decode().strip()==TREE)
    check('Accepted K39 base contains 305 original files',len(before)==305,len(before))
    original_js=[p for p in before if p.startswith('assets/js/') and p.endswith('.js')]
    check('Original app has 60 JavaScript assets',len(original_js)==60,len(original_js))
    changed=[];unchanged=[]
    for path,data in before.items():
        current=ROOT/path
        if not current.is_file():check('Original source exists '+path,False);continue
        if current.read_bytes()==data:unchanged.append(path)
        else:changed.append(path)
        if path not in JS_CHANGES+['index.html']:
            check('Protected original source byte-identical '+path,current.read_bytes()==data)
    check('Exactly five presentation modules and index changed',set(changed)==set(JS_CHANGES+['index.html']),changed)
    allfiles=[p for p in git('ls-files','--cached','--others','--exclude-standard').decode().splitlines() if (ROOT/p).is_file()]
    added=sorted(set(allfiles)-set(before))
    check('New files confined to explicit presentation assets and isolated QA',all(p in NEW_PUBLIC+[WORKFLOW] or p.startswith('.k40-list-check/') for p in added),added)
    for p in NEW_PUBLIC+[WORKFLOW]:check('Required new candidate file exists '+p,(ROOT/p).is_file())
    blocks={};preserved_inventory_expression='store.materialInventorySummary(row.id).initialized'
    try:
        old=before['assets/js/quotations.js'].decode();new=(ROOT/'assets/js/quotations.js').read_text()
        old,_=replace_function(old,'quoteActions','<QUOTE_ACTION_TEMPLATE>\n')
        new,blocks['quotations.quoteActions']=replace_function(new,'quoteActions','<QUOTE_ACTION_TEMPLATE>\n')
        new,blocks['quotations.desktopQuoteRow']=replace_function(new,'desktopQuoteRow','')
        start='<div class="commission-table-wrap quotation-desktop-list">';end='<div class="mobile-quotations">'
        old,_=mask_between(old,start,end);new,blocks['quotations.desktopList']=mask_between(new,start,end)
        check('Quotation calculations, permissions, mobile templates, handlers and all other bytes unchanged',old==new)
        for file,marker in [('billing','<section class="commission-panel billing-list-panel billing-desktop-list">'),
                            ('materials','<div class="commission-table-wrap materials-desktop-table">'),
                            ('employees','<div class="commission-table-wrap employee-desktop-table">')]:
            old,original_cell=mask_action_cell(before['assets/js/'+file+'.js'].decode(),marker)
            new,blocks[file+'.desktopActionCell']=mask_action_cell((ROOT/('assets/js/'+file+'.js')).read_text(),marker)
            check(file+' only desktop action cell changed; computations/mobile/handlers identical',old==new)
            if file=='materials':
                check('Only original single readonly inventory-state condition remains in material actions',
                      original_cell.count(preserved_inventory_expression)==1 and
                      blocks[file+'.desktopActionCell'].count(preserved_inventory_expression)==1)
        old=before['assets/js/commissions.js'].decode();new=(ROOT/'assets/js/commissions.js').read_text()
        new=new.replace('  // K40: rearrange only the already-rendered desktop actions. Lock rules stay in dailyActions.\n','')
        new,blocks['commissions.compactDailyActionMarkup']=replace_function(new,'compactDailyActionMarkup','')
        exact='const actions=compactDailyActionMarkup(dailyActions(batch),`${batch.date} ${batch.employees.join(\'、\')}`);'
        check('Daily action helper used exactly once in desktop renderer',new.count(exact)==1)
        new=new.replace(exact,'const actions=dailyActions(batch);')
        check('Daily lock/calculation/action logic, mobile and handlers byte-identical',old==new)
        index=(ROOT/'index.html').read_text()
        check('Index changes only approved assets and five module cache strings',normalize_index(before['index.html'].decode())==normalize_index(index))
        check('Every new public asset referenced exactly once',all(index.count('"'+p+'?')==1 for p in NEW_PUBLIC))
        blocks['shared.menuController']=(ROOT/'assets/js/list-actions-k40.js').read_text()
        forbidden=re.compile(r'\b(?:store\s*\.|KuSheERPStore|KusheAuthGate|KusheCloudSync|localStorage|sessionStorage|indexedDB|supabase|XMLHttpRequest|WebSocket)\b|\b(?:fetch|eval|Function)\s*\(|document\s*\.\s*cookie|navigator\s*\.\s*sendBeacon')
        for name,source in blocks.items():
            clean=re.sub(r'/\*.*?\*/|^[ \t]*//[^\n]*','',source,flags=re.S|re.M)
            if name=='materials.desktopActionCell':
                clean=clean.replace(preserved_inventory_expression,'<EXISTING_READONLY_INVENTORY_STATE>')
            match=forbidden.search(clean)
            check('No business store/auth/storage/network/eval access in allowed presentation block '+name,match is None,match.group(0) if match else None)
        for p in NEW_PUBLIC:
            if p.endswith('.css'):
                css=(ROOT/p).read_text();ok,groups=screen_only(css)
                check('New stylesheet entirely screen-only '+p,ok,groups)
                check('No CSS remote resources or imports '+p,not re.search(r'@import|url\s*\(',css,re.I))
    except Exception as error:check('Narrow presentation normalization completes',False,str(error))
    result={'schema':'kushe-k40-narrow-source-guard-v1','status':'PASS' if all(x['passed'] for x in checks) else 'FAIL',
      'acceptedRelease':BASE,'acceptedTree':TREE,'headCommit':git('rev-parse','HEAD').decode().strip(),
      'originalFileCount':len(before),'unchangedOriginalFiles':len(unchanged),'changedOriginalFiles':changed,
      'newFiles':added,'applicationJavascriptFileCount':len(original_js),'presentationOnlyJavascriptFiles':JS_CHANGES,
      'protectedOriginalJavascriptUnchanged':all((ROOT/p).read_bytes()==before[p] for p in original_js if p not in JS_CHANGES),
      'historicalTestsAndWorkflowsUnchanged':all((ROOT/p).read_bytes()==v for p,v in before.items() if p.startswith('.') and not p.startswith('.git/')),
      'productionBusinessDataAccessed':False,'narrowBlocks':{k:hashlib.sha256(v.encode()).hexdigest() for k,v in blocks.items()},
      'checks':checks,'passCount':sum(x['passed'] for x in checks),'failCount':sum(not x['passed'] for x in checks)}
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:result[k] for k in ['status','passCount','failCount']},ensure_ascii=False))
    for check in checks:
        if not check['passed']:print('FAIL',check['name'],check['details'])
    return 0 if result['status']=='PASS' else 1


if __name__=='__main__':raise SystemExit(main())
