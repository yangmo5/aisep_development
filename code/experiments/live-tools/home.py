import sys, time, json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'quick-prototype'))
from browser import browser
base='http://127.0.0.1:'+str(int(sys.argv[1]))+'/'
with browser() as b:
    b.go(base+'?lang=zh-CN');b.wait('document.querySelector("[name=prompt]")');b.shot('home-zh')
    def value():return b.ev('document.querySelector("[name=prompt]").value')
    assert b.count('[data-example]')>=5
    b.click('[data-example=board]');assert '看板' in value();b.click('[data-example=calc]');assert '×' in value() and '看板' not in value()
    b.fill('[name=prompt]','我的需求 ');b.click('[data-example=list]');assert '我的需求' in value();b.fill('[name=prompt]','')
    for size in [1280,1440]:
        b.resize(size);time.sleep(.3);b.ev('document.querySelector("#studio-landing").scrollTop=0');time.sleep(.1)
        assert b.ev('document.body.scrollWidth<=innerWidth && [...document.querySelectorAll(".studio-topbar,.studio-landing,.studio-start-form")].every(n=>n.scrollWidth<=n.clientWidth+1)'),size
        if size==1280:b.shot('home-laptop')
    b.resize(1500);b.fill('#studio-language','en');b.wait('document.documentElement.lang==="en" && document.querySelector("[data-example=board]")');time.sleep(.45);b.shot('home-en')
    b.click('[data-example=calc]');assert 'calculator' in value() and '×' in value()
    print('Home page: Chinese and English, editable examples, preserved input, widths 1280 and 1440 OK')
