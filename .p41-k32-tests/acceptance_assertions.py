"""K32 seal/date assertions layered on the frozen K31 formal document checks."""
from collections import Counter
from datetime import date
import difflib
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import types
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
BASE = '6ea7380c8b90b1e12b12be2330389a925260682a'
VERSION = 'p41-k32-seals-collection-20261129-1'
FORMAL_CSS = 'assets/css/p41-k31-formal-documents.css'
PRIOR_PATH = '.p41-k31-formal-tests/formal_assertions.py'
raw = (ROOT / PRIOR_PATH).read_bytes()
assert raw == subprocess.check_output(['git', '-C', str(ROOT), 'show', BASE + ':' + PRIOR_PATH]), 'Historical formal assertions changed'
original = raw.decode('utf-8')
old = "    report.check(name + ': both customer and company signature labels remain present',\n                 '客戶簽章' in facts['content'] and '公司大小章' in facts['content'])"
new = "    report.check(name + ': customer signature label remains and requested company label is absent',\n                 '客戶簽章' in facts['content'] and '公司大小章' not in facts['content'])"
assert original.count(old) == 1
derived = original.replace(old, new, 1)
prior = types.ModuleType('k32_frozen_formal_assertions')
prior.__file__ = str(ROOT / PRIOR_PATH)
exec(compile(derived, prior.__file__ + '::<k32-label-successor>', 'exec'), prior.__dict__)
is_candidate = prior.is_candidate
ASSERTION_ADAPTER = {
    'path': PRIOR_PATH, 'baseCommit': BASE,
    'sha256': hashlib.sha256(raw).hexdigest(),
    'derivedSha256': hashlib.sha256(derived.encode()).hexdigest(),
    'authorizedChanges': ['User requested removal of the visible company seal label; all other K31 formal checks remain.'],
    'diff': ''.join(difflib.unified_diff(original.splitlines(keepends=True), derived.splitlines(keepends=True),
                                      fromfile=PRIOR_PATH, tofile=PRIOR_PATH + ' (K32 successor)')),
}


BLANK = '簽署日期：　　年　　月　　日'


def signature_date(value):
    text = '' if value is None else str(value).strip()
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', text):
        return BLANK
    try:
        date.fromisoformat(text)
    except ValueError:
        return BLANK
    return '簽署日期：' + text[:4] + '年' + text[5:7] + '月' + text[8:] + '日'


def compact(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value))


def seal_facts(page):
    return page.evaluate('''() => {
      const paper=document.querySelector('#paper'), seal=paper.querySelector('#formalCompanySeal');
      const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
      const dates=[...paper.querySelectorAll('.p41-document-sign-date')].map(node=>({
        role:node.closest('.client-sign')?'client':node.closest('.company-seals')?'company':'unknown',
        text:node.textContent,rect:rect(node),visible:getComputedStyle(node).display!=='none'&&getComputedStyle(node).visibility!=='hidden',
        page:[...paper.querySelectorAll('.p41-quote-page')].indexOf(node.closest('.p41-quote-page'))}));
      const isBundle=paper.classList.contains('billing-bundle-document');
      return {isBundle,isQuotation:paper.classList.contains('quotation-document'),sourceDate:isBundle?null:d.date,
        dates,seal:{rect:rect(seal),naturalWidth:seal.naturalWidth,naturalHeight:seal.naturalHeight,
          page:[...paper.querySelectorAll('.p41-quote-page')].indexOf(seal.closest('.p41-quote-page'))},
        companyChildren:[...paper.querySelector('.company-seals').children].map(node=>node.className),
        sourceCompanyDate:isBundle?null:d.date,sourceHasSignatureDate:isBundle?Object.hasOwn(data,'signatureDate'):Object.hasOwn(d,'signatureDate')};
    }''')


def check_formal_document(page, report, name, pdf_path=None):
    prior.check_formal_document(page, report, name, pdf_path)
    if not is_candidate(page):
        return
    facts = seal_facts(page)
    expected = [{'role': 'client', 'text': BLANK},
                {'role': 'company', 'text': BLANK if facts['isBundle'] else signature_date(facts['sourceDate'])}]
    report.check(name + ': one visible date per party uses only the saved document date and keeps client blank',
                 [{'role': row['role'], 'text': row['text']} for row in facts['dates']] == expected
                 and all(row['visible'] and row['rect']['width'] > 0 and row['rect']['height'] > 0 for row in facts['dates']),
                 {'expected': expected, 'actual': facts['dates'], 'sourceDate': facts['sourceDate'], 'isBundle': facts['isBundle']})
    company = next(row for row in facts['dates'] if row['role'] == 'company')
    seal = facts['seal']
    sr, dr = seal['rect'], company['rect']
    report.check(name + ': original seal is directly above and centered over its company date',
                 sr['bottom'] <= dr['top'] + 1
                 and dr['top'] - sr['bottom'] <= 32
                 and abs((sr['left'] + sr['right']) - (dr['left'] + dr['right'])) / 2 <= 2
                 and company['page'] == seal['page'],
                 {'seal': sr, 'date': dr, 'sealPage': seal['page'], 'datePage': company['page']})
    report.check(name + ': rendered large and small seals retain the original image aspect ratio',
                 seal['naturalWidth'] > 0 and seal['naturalHeight'] > 0
                 and sr['height'] > 0 and abs((sr['width'] / sr['height']) / (seal['naturalWidth'] / seal['naturalHeight']) - 1) <= .01,
                 seal)
    report.check(name + ': company signing block contains only original seal and date with no replacement label',
                 len(facts['companyChildren']) == 2 and facts['companyChildren'][0] == 'seal-wrap'
                 and 'p41-document-sign-date' in facts['companyChildren'][1], facts['companyChildren'])
    record = {'case': name, **facts, 'pdf': None if pdf_path is None else Path(pdf_path).name}
    if pdf_path is not None:
        from pdf_support import pdf_image_paints
        paints = pdf_image_paints(Path(pdf_path))
        report.check(name + ': original company seal remains painted on the final physical PDF sheet',
                     bool(paints) and paints[-1] >= 1, paints)
        exact = shutil.which('pdftotext') is not None
        record['exactPdfSignatureTextVerified'] = exact
        record['pendingIndependentUnicodeReview'] = not exact
        if exact:
            # Windows Xpdf may otherwise emit its default legacy encoding and
            # silently omit CJK glyphs that are correctly embedded in the PDF.
            text = subprocess.check_output(['pdftotext', '-enc', 'UTF-8', '-layout', str(pdf_path), '-'], encoding='utf-8')
            pages = text.split('\f')
            if pages and not pages[-1].strip():
                pages.pop()
            counts = Counter(compact(row['text']) for row in expected)
            report.check(name + ': actual PDF has complete dates together with the seal on its final page and no company label',
                         bool(pages) and all(compact(pages[-1]).count(key) == amount for key, amount in counts.items())
                         and all(key not in compact(prior_page) for key in counts for prior_page in pages[:-1])
                         and '公司大小章' not in compact(text), {'expectedCounts': dict(counts), 'pages': len(pages)})
    data = report.data if hasattr(report, 'data') else report.result
    data.setdefault('sealDateDocuments', []).append(record)
