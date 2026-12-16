/* K68-02 enterprise collection workbench. Presentation-only DOM projection.
   Reads existing K59.2/K62/K63 rendered labels; never writes Store/receipts. */
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KushePaymentWorkbenchK68=api;
})(typeof window!=='undefined'?window:null,function(root){
  'use strict';
  const priority=Object.freeze(['confirmedPast','estimatedPast','missing','review','soon']);
  const label=v=>String(v==null?'':v).trim();
  const element=(doc,tag,cls,content)=>{
    const node=doc.createElement(tag);
    if(cls)node.className=cls;
    if(content!==undefined)node.textContent=label(content);
    return node;
  };
  function mount(host){
    if(typeof host==='string')host=root?.document?.querySelector(host);
    if(!host||(host.id!=='projectsApp'&&host.id!=='dashboard')||!host.querySelector||!host.ownerDocument)return false;
    const summary=host.querySelector(':scope > .k592-panel');
    const review=host.querySelector(':scope > .k62-panel');
    const advanced=host.querySelector(':scope > .k63-panel');
    const original=review?.querySelector(':scope > .k62-grid');
    if(!summary||!review||!advanced||!original)return false;
    const originals=new Map([...original.querySelectorAll('[data-k62-select]')]
      .map(node=>[node.getAttribute('data-k62-select'),node]));
    // Never substitute an incomplete/fail-closed K62 review with decorative figures.
    if(originals.size!==priority.length||priority.some(key=>!originals.has(key)))return false;
    const doc=host.ownerDocument;
    review.querySelector(':scope > .k68-task-list')?.remove();
    review.querySelector(':scope > .k68-workbench-toolbar')?.remove();
    const worklist=element(doc,'div','k68-task-list');
    worklist.setAttribute('role','group');
    worklist.setAttribute('aria-label','工程款待處理原單分類');
    const rendered=new Map();
    function sync(){
      for(const [key,button] of rendered){
        const pressed=originals.get(key)?.getAttribute('aria-pressed')==='true';
        button.setAttribute('aria-expanded',String(pressed));
        button.setAttribute('aria-pressed',String(pressed));
      }
    }
    for(const key of priority){
      const source=originals.get(key);
      const name=label(source.querySelector('span')?.textContent);
      const amount=label(source.querySelector('strong')?.textContent);
      const context=label(source.querySelector('small')?.textContent);
      if(!name||!amount)return false;
      const row=element(doc,'button','k68-task-row');
      row.type='button';
      row.setAttribute('data-k68-task',key);
      row.setAttribute('aria-expanded','false');
      row.setAttribute('aria-pressed','false');
      row.append(
        element(doc,'span','k68-task-label',name),
        element(doc,'strong','k68-task-amount',amount),
        element(doc,'small','k68-task-context',context),
        element(doc,'span','k68-task-arrow','›')
      );
      // Forward to original K62 button; original handlers own source selection.
      row.addEventListener('click',()=>{source.click();sync();});
      rendered.set(key,row);
      worklist.appendChild(row);
    }
    original.insertAdjacentElement('beforebegin',worklist);
    const toolbar=element(doc,'div','k68-workbench-toolbar');
    const note=element(doc,'p','k68-workbench-footnote',
      '分類可能重疊，請勿將金額直接相加。預估日已過不代表建商違約，實際到帳請核對應收與銀行。');
    const toggle=element(doc,'button','k68-advanced-toggle','展開進階追蹤與原單優先順序');
    toggle.type='button';
    const advancedId='k68-advanced-source-'+host.id;
    toggle.setAttribute('aria-controls',advancedId);
    // Keep the advanced panel top-level: K63's existing remount logic depends on it.
    advanced.id=advancedId;
    const showAdvanced=()=>{
      const active=host.dataset.k68Advanced==='true';
      toggle.textContent=active?'收合進階追蹤':'展開進階追蹤與原單優先順序';
      toggle.setAttribute('aria-expanded',String(active));
    };
    toggle.addEventListener('click',()=>{
      host.dataset.k68Advanced=host.dataset.k68Advanced==='true'?'false':'true';
      showAdvanced();
    });
    toolbar.append(note,toggle);
    const footer=review.querySelector(':scope > footer');
    if(footer)footer.insertAdjacentElement('beforebegin',toolbar);
    else review.appendChild(toolbar);
    host.classList.add('k68-workbench');
    showAdvanced();
    sync();
    return true;
  }
  return Object.freeze({mount});
});
