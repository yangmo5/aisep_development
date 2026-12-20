"""Change one disposable English pilot's title limit. This commits a new revision."""
from browser import browser
import sys,json,time
port,project=sys.argv[1:]
base=f'http://127.0.0.1:{int(port)}/?project={project}&lang=en'
def passed(check,**details):print(json.dumps(dict(check=check,**details),ensure_ascii=False),flush=True)
with browser() as b:
    b.go(base);b.ready();time.sleep(.35)
    assert 'Reading List' in b.text('.cp-title') and b.count('.cp-row')==0 and '30' in b.text('.cp-limit')
    original='A Tale of Two Cities';b.submit(original);b.op('.cp-check');assert b.count('.cp-row.is-done')==1
    def preview():
        if b.ev('document.body.dataset.tool')=='use':b.click('[data-testid=collection-customize]')
        b.click('[data-testid=tool-limit]');b.fill('dialog[open] [name=max]','12');b.wait('document.querySelector(".rule-preview table")',30)
        b.click('.rule-preview summary')
        assert b.count('.rule-preview tbody')==2 and b.count('.rule-delta')==2
    preview();b.click('.rule-buttons .ghost');b.ready();assert '30' in b.text('.cp-limit') and 'r2' in b.text('.studio-bp-host-label')
    passed('cancel preserved r2 and its 30-character limit')
    b.fill('.cp-form [name=f1]','Unsent title');preview();b.shot('reading-review');passed('compared add and edit on copies',table=b.text('.rule-preview table'))
    b.click('[data-testid=rule-apply]');b.wait('document.querySelector(".studio-bp-host-label")?.textContent.includes("r3")',45);b.ready()
    assert '12' in b.text('.cp-limit') and original==b.text('.cp-row-title') and b.count('.cp-row.is-done')==1
    assert b.ev('document.querySelector(".cp-form [name=f1]").value')=='Unsent title'
    passed('r3 kept long r2 title and status');b.submit('X'*13);assert b.count('.cp-row')==1 and b.text('.cp-problem');b.shot('reading-rejected')
    b.submit('Middlemarch!');assert b.count('.cp-row')==2 and 'Middlemarch!' in b.text('.cp-rows');b.fill('.cp-search input','middle');assert b.count('.cp-row')==1
    b.op('.cp-actions button[title="Edit"]');b.submit('Y'*13);assert b.text('.cp-problem') and b.text('.cp-row-title')=='Middlemarch!'
    b.submit('Middlemarch');assert b.text('.cp-row-title')=='Middlemarch' and b.ev('document.querySelector(".cp-search input").value')=='middle'
    b.fill('.cp-search input','');b.reload();b.ready();assert b.count('.cp-row')==2 and b.count('.cp-row.is-done')==1 and original in b.text('.cp-rows')
    passed('13 characters rejected on both paths, 12 accepted, search preserved on edit and two rows survived reload',project=project);b.shot('reading-changed')
