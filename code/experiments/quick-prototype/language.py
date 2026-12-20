"""Smoke test a saved pilot project with an existing row, in a fresh browser profile."""
from browser import browser
import sys,json,time
port,project=sys.argv[1:]
base='http://127.0.0.1:'+str(int(port))+'/'
def passed(check,**details):print(json.dumps(dict(check=check,**details),ensure_ascii=False),flush=True)
with browser() as b:
    def language(code):
        b.fill('#studio-language',code)
        b.wait(f'document.documentElement.lang==="{code}" && document.querySelector("#studio-language").value==="{code}" && !document.querySelector("#studio-language").disabled')
    def value(selector):return b.ev(b.item(selector)+'.value')
    b.go(base+'?project='+project+'&lang=zh-CN');b.ready();time.sleep(.4)
    b.shot('studio-zh');assert '编辑' == b.ev('document.querySelector(".cp-actions button").title')
    original=b.text('.cp-row-title');b.click('.cp-actions button');b.fill('.cp-form [name=f1]','编辑中的标题');b.fill('.cp-search input',original[:2]);b.click('[data-testid=collection-customize]');b.fill('[name=message]','请保留我的想法')
    language('en');b.ready();b.wait('document.querySelector("textarea[name=message]").value.length>0')
    assert project in b.ev('location.href') and value('[name=message]')=='请保留我的想法'
    assert value('.cp-form [name=f1]')=='编辑中的标题' and value('.cp-search input')==original[:2]
    assert b.text('.cp-primary')=='Save changes' and b.text('.cp-row-title')==original
    passed('project, trial record, search, editing form and composer survived switching to English')
    b.shot('studio-en');b.click('.cp-commands .cp-neutral');b.fill('.cp-search input','');b.click('#studio-project-mode');b.click('#studio-tab-understanding');b.wait('document.querySelector(".doc-section-title")?.textContent==="Goal"')
    language('zh-CN');b.ready();b.wait('document.querySelector(".doc-section-title")?.textContent==="目标"')
    assert 'tab=understanding' in b.ev('location.href') and b.ev('document.querySelector("#studio-tab-understanding").getAttribute("aria-selected")')=='true'
    passed('understanding tab and project survived switching back to Chinese')
    b.shot('studio-understanding');b.click('#studio-tab-dsl');b.wait('document.querySelector("#studio-pane-dsl").innerText.includes("语义视图")');time.sleep(.3);b.shot('studio-dsl')
    b.click('#studio-tab-build');b.wait('document.querySelector("#studio-pane-build").innerText.includes("开发与交付")')
    b.click('#studio-tab-app');b.wait('document.querySelector("#studio-pane-app").innerText.includes("部署")');passed('Chinese DSL, build and app panels')
    b.click('#studio-tab-prototype');b.ready();b.click('.studio-inspect');b.wait('document.querySelector(".studio-bp-table tbody tr button")');assert '打开' in b.text('.studio-bp-table')
    b.click('.studio-inspect');b.ready();passed('detailed records and list view')
    for width in [1280,1440]:
        b.resize(width);time.sleep(.35);size=b.ev('[document.body.scrollWidth,document.querySelector(".cp-app").clientWidth,document.querySelector(".cp-app").scrollWidth]')
        assert size[0]<=width and size[1]>=300 and size[2]<=size[1]+2,size
        passed('responsive layout',width=width,measured=size)
        if width==1280:b.shot('studio-laptop')
    if not b.ev('document.querySelector(".project-sidebar-new").getClientRects().length'):b.click('#studio-sidebar-toggle')
    b.click('.project-sidebar-new');b.wait('!document.querySelector("#studio-landing").hidden');b.resize(1500)
    b.fill('[name=prompt]','A new project idea');b.fill('.studio-start-mode','full');language('en');b.wait('document.querySelector("[name=prompt]")?.value==="A new project idea"');assert value('.studio-start-mode')=='full'
    b.go(base);b.wait('document.querySelector("[name=prompt]")?.value==="A new project idea"');assert value('#studio-language')=='en'
    language('zh-CN');b.wait('document.querySelector("[name=prompt]")?.value==="A new project idea"');b.go(base);b.wait('document.querySelector("#studio-language")?.value==="zh-CN"');assert value('.studio-start-mode')=='full'
    passed('new project draft, mode and saved language without a lang query');b.fill('[name=prompt]','');b.fill('.studio-start-mode','auto');b.shot('studio-landing')
