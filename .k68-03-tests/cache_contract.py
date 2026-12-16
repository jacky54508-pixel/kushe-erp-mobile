#!/usr/bin/env python3
"""K68-03 isolated asset-cache and real entrypoint contract (no business data)."""
from html.parser import HTMLParser
from pathlib import Path
import subprocess

ROOT=Path(__file__).resolve().parents[1]
BASE="8cdf557d2c05436af966f489848b0822d93f67a5"
VERSION="k68-03-cache-20261216"
REPLACEMENTS={
    "assets/js/payment-calendar-k50.js?v=k63-customer-name-20261211":
        "assets/js/payment-calendar-k50.js?v="+VERSION,
    "assets/js/commissions.js?v=k66-03f-work-rate-focus-20261215":
        "assets/js/commissions.js?v="+VERSION,
    "assets/css/workforce-actions-k68.css?v=k68-02-20261216":
        "assets/css/workforce-actions-k68.css?v="+VERSION
}
class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts=[]
        self.styles=[]
    def handle_starttag(self,tag,attrs):
        data=dict(attrs)
        if tag=="script" and "src" in data:self.scripts.append(data["src"])
        if tag=="link" and data.get("rel")=="stylesheet" and "href" in data:
            self.styles.append(data["href"])

def check(predicate,reason):
    if not predicate:raise AssertionError(reason)

def main():
    original=subprocess.check_output(["git","show",BASE+":index.html"],cwd=ROOT,text=True)
    actual=(ROOT/"index.html").read_text(encoding="utf-8")
    expected=original
    for old,new in REPLACEMENTS.items():
        check(expected.count(old)==1,"Expected exactly one previous URI: "+old)
        expected=expected.replace(old,new)
        check(actual.count(old)==0,"Stale cache reference: "+old)
        check(actual.count(new)==1,"Missing versioned cache reference: "+new)
    check(actual==expected,"Only the three approved versioned URLs may change")
    parser=Assets()
    parser.feed(actual)
    scripts=parser.scripts
    styles=parser.styles
    calendar="assets/js/payment-calendar-k50.js?v="+VERSION
    commissions="assets/js/commissions.js?v="+VERSION
    workforce="assets/css/workforce-actions-k68.css?v="+VERSION
    workbench="assets/js/payment-workbench-k68.js?v=k68-02-20261216"
    original_review="assets/js/payment-review-k62.js?v=k63-readonly-candidate-1"
    original_priority="assets/js/payment-priority-k63.js?v=k63-readonly-candidate-1"
    project="assets/js/projects.js?v=k63-customer-name-20261211"
    for u in (calendar,commissions,workbench,original_review,original_priority,project):
        check(scripts.count(u)==1,"Required script missing or duplicated: "+u)
    check(styles.count(workforce)==1,"Workforce CSS URL missing")
    check(scripts.index(calendar)<scripts.index(original_review)<
          scripts.index(original_priority)<scripts.index(workbench)<
          scripts.index(commissions)<scripts.index(project),
          "Production browser load order differs from expected K68 dependency order")
    for url in [*scripts,*styles]:
        path=url.split("?",1)[0]
        check("://" not in path and not path.startswith("/") and ".." not in Path(path).parts,
              "Unexpected external/unsafe asset path: "+url)
        check((ROOT/path).is_file(),"Referenced browser asset absent: "+path)
    k50=(ROOT/"assets/js/payment-calendar-k50.js").read_text(encoding="utf-8")
    workbench_source=(ROOT/"assets/js/payment-workbench-k68.js").read_text(encoding="utf-8")
    projects=(ROOT/"assets/js/projects.js").read_text(encoding="utf-8")
    commission_source=(ROOT/"assets/js/commissions.js").read_text(encoding="utf-8")
    css=(ROOT/"assets/css/workforce-actions-k68.css").read_text(encoding="utf-8")
    check("window.KushePaymentWorkbenchK68.mount(host)" in k50,
          "The real K50 render pipeline no longer mounts K68")
    check("KushePaymentCalendar.mount('#projectsApp',data)" in projects,
          "The real projects page no longer calls the K50 mount")
    check("root.KushePaymentWorkbenchK68=api" in workbench_source,
          "K68 workbench global missing")
    check("k68-workforce-actions" in commission_source and
          'id="addCommission"' in commission_source,
          "Production workforce action template missing")
    check("min-width:0;position:static;" in css,
          "Mobile more-actions positioning fix absent")
    print("PASS K68-03: three cache-busted URLs, unchanged production entrypoint, asset existence/load order")
    print("PASS K68-03: original finance source and real K68 mounting chain protected")
if __name__=="__main__":main()
