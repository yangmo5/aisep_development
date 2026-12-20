"""Run after accept.py on a disposable board. The apply action changes the revision."""
import sys,time,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'quick-prototype'))
from browser import browser
with browser() as b:
    b.go(f'http://127.0.0.1:{int(sys.argv[1])}/?project={sys.argv[2]}&lang=zh-CN');b.ready();time.sleep(.5)
    assert 'r2' in b.text('.studio-bp-host-label') and b.count('.cp-row')==1 and '第一期' in b.text('[data-lane="2"]')
    msg='把标题上限改成 5 字。';composer='textarea[name=message]'
    def preview():
        b.click('.studio-send');b.wait('document.querySelector(".rule-preview table")',20)
        b.click('.rule-preview summary')
        assert b.count('.rule-preview tbody')==2 and b.count('.rule-delta')==2 and msg in b.text('.rule-preview')
    b.fill('[name=f1]','草稿');b.click('[data-testid=collection-customize]');b.fill(composer,msg);preview();b.click('.rule-buttons .ghost');b.ready()
    assert b.ev(b.item(composer)+'.value')==msg and 'r2' in b.text('.studio-bp-host-label')
    preview();b.shot('change-preview');b.click('[data-testid=rule-apply]');b.wait('document.querySelector(".studio-bp-host-label")?.textContent.includes("r3")',40);b.ready()
    assert b.ev(b.item(composer)+'.value')=='' and b.ev(b.item('[name=f1]')+'.value')=='草稿'
    assert '第一期' in b.text('[data-lane="2"]') and '5' in b.text('.cp-limit')
    b.submit('一二三四五六');assert b.count('.cp-row')==1 and b.text('.cp-problem');b.shot('change-rejected')
    b.submit('一二三四五');assert b.count('.cp-row')==2
    b.reload();b.ready();assert b.count('.cp-row')==2 and '第一期' in b.text('[data-lane="2"]') and '一二三四五' in b.text('[data-lane="0"]')
    print(json.dumps(dict(change='Two action comparisons, cancel kept message and r2, apply kept draft and original card, rejected six characters, accepted five, persisted r3',passed=True)))
