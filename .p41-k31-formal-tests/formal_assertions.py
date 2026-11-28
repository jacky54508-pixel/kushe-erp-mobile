"""Independent visible-document assertions for the explicitly authorized style."""
from pathlib import Path
from urllib.parse import urlsplit

FORMAL_CSS = 'assets/css/p41-k31-formal-documents.css'
VERSION = 'p41-k31-formal-documents-20261128-1'


def is_candidate(page):
    return not urlsplit(page.url).path.startswith(('/baseline/', '/before/'))


def document_facts(page):
    return page.evaluate('''() => {
      const paper=document.querySelector('#paper'), heading=paper.querySelector('.company h1');
      const title=paper.querySelector('.doc-title'), company=paper.querySelector('.company');
      const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
      const visible=node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0};
      const seal=paper.querySelector('#formalCompanySeal'), frame=seal?.closest('.seal-wrap');
      const pseudo=position=>{const s=getComputedStyle(paper,position);return {display:s.display,content:s.content,backgroundImage:s.backgroundImage}};
      const h=rect(heading),c=rect(company);
      return {paperBackground:getComputedStyle(paper).backgroundColor,
        paintedPageBackgrounds:[...paper.querySelectorAll('.p41-quote-page')].map(node=>getComputedStyle(node).backgroundColor),
        logoNodes:paper.querySelectorAll('#formalCompanyLogo,.company-logo,.company-logo-frame').length,
        sealNodes:paper.querySelectorAll('#formalCompanySeal').length,
        seal:seal?{loaded:seal.complete&&seal.naturalWidth>0&&seal.naturalHeight>0,visible:visible(seal),rect:rect(seal),frame:frame?rect(frame):null}:null,
        companyAlign:getComputedStyle(company).textAlign,titleAlign:getComputedStyle(title).textAlign,
        companyCenterDifference:Math.abs((h.left+h.right)-(c.left+c.right))/2,
        titleBackgroundImage:getComputedStyle(title).backgroundImage,
        before:pseudo('::before'),after:pseudo('::after'),
        content:paper.innerText,
        formalStylesheet:[...document.styleSheets].some(sheet=>sheet.href?.includes('p41-k31-formal-documents.css')),
        viewport:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth};
    }''')


def check_formal_document(page, report, name, pdf_path=None):
    if not is_candidate(page):
        return
    facts = document_facts(page)
    report.check(name + ': requested logo is absent from customer document DOM', facts['logoNodes'] == 0, facts['logoNodes'])
    report.check(name + ': one original company seal remains decoded and visible',
                 facts['sealNodes'] == 1 and facts['seal'] is not None and facts['seal']['loaded'] and facts['seal']['visible'], facts['seal'])
    report.check(name + ': company heading and document title are centered',
                 facts['companyAlign'] == facts['titleAlign'] == 'center' and facts['companyCenterDifference'] <= 2,
                 {key: facts[key] for key in ('companyAlign', 'titleAlign', 'companyCenterDifference')})
    clear = lambda item: item['display'] == 'none' or item['content'] in ('none', 'normal', '')
    report.check(name + ': formal white paper has no decorative wave or title gradient',
                 facts['formalStylesheet'] and (all(color == 'rgb(255, 255, 255)' for color in facts['paintedPageBackgrounds']) if facts['paintedPageBackgrounds'] else facts['paperBackground'] == 'rgb(255, 255, 255)')
                 and facts['titleBackgroundImage'] == 'none' and clear(facts['before']) and clear(facts['after']),
                 {key: facts[key] for key in ('formalStylesheet', 'paperBackground', 'paintedPageBackgrounds', 'titleBackgroundImage', 'before', 'after')})
    report.check(name + ': both customer and company signature labels remain present',
                 '客戶簽章' in facts['content'] and '公司大小章' in facts['content'])
    if pdf_path is not None:
        from pdf_support import pdf_image_paints
        paints = pdf_image_paints(Path(pdf_path))
        report.check(name + ': retained company seal is painted in the actual PDF', sum(paints) >= 1, paints)
    record = {key: value for key, value in facts.items() if key != 'content'}
    record.update(case=name, pdf=None if pdf_path is None else Path(pdf_path).name)
    data = report.data if hasattr(report, 'data') else report.result
    data.setdefault('formalDocuments', []).append(record)
