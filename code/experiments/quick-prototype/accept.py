"""Use disposable projects with empty lists only. This writes and updates trial rows."""
from browser import browser
import argparse,json,time
from pathlib import Path

cases=json.loads(Path(__file__).with_name('cases.json').read_text(encoding='utf-8'))
args=argparse.ArgumentParser()
args.add_argument('--direct',type=Path)
args.add_argument('--offline',type=Path)
args.add_argument('--studio',nargs=4,metavar=('PORT','TASKS','LOANS','EXPENSES'))
args.add_argument('--only',choices=[c['id'] for c in cases])
opt=args.parse_args()
assert sum(map(bool,[opt.studio,opt.direct,opt.offline]))==1
studio=bool(opt.studio or opt.offline)
system='offline' if opt.offline else 'studio' if studio else 'direct'
failures=[]

def test(c,b,index):
    which=c['id']
    def check(n,ok):
        if not ok:failures.append((which,n))
        print(json.dumps({'system':system,'id':which,'check':n,'label':c['checks'][n-1],'pass':bool(ok)},ensure_ascii=False),flush=True)
    if studio:
        url=(opt.offline.resolve()/(which+'.html')).as_uri() if opt.offline else f'http://127.0.0.1:{int(opt.studio[0])}/?project={opt.studio[index+1]}&lang=zh-CN'
        b.go(url);b.ready()
        assert b.count('.cp-row')==0 and '共 0 条记录' in b.text('.cp-head'), 'Use an empty isolated project'
    else:
        b.go((opt.direct.resolve()/which/'index.html').as_uri())
    def pick(ours,theirs):return ours if studio else theirs
    def click(ours,theirs,idx=0):
        if studio:b.op(ours,idx)
        else:b.click(theirs,idx)
    def reload():
        b.reload()
        if studio:b.ready()
    def shot():b.shot(system+'-'+which)
    search=pick('.cp-search input','#searchInput')
    if which=='tasks':
        row=pick('.cp-row','.task-item');count=lambda:b.count(row)
        if not studio:
            # The generated app seeds its own tasks. Use its UI to start empty.
            for _ in range(count()):b.click('[data-action="delete"]')
            assert count()==0
        def add(s):
            if studio:b.submit(s)
            else:b.fill('#taskInput',s);b.click('#addForm button')
        add('   ');check(2,count()==0)
        name='写'*20;add(name);before=count();add('改'*21);check(3,before==1 and count()==1 and name in b.text(row))
        add(name);click('.cp-check','.task-checkbox');check(1,count()==2 and b.count(row+'.is-done')==1)
        shot();click('.cp-filter','[data-filter]',2);done=count()==1 and b.count(row+'.is-done')==1
        click('.cp-filter','[data-filter]',1);active=count()==1 and b.count(row+'.is-done')==0
        click('.cp-filter','[data-filter]',0);check(4,active and done and count()==2)
        click('.is-done .cp-check','.is-done .task-checkbox');check(5,count()==2 and b.count(row+'.is-done')==0)
        click('.cp-actions button[title="编辑"]','[data-action="edit"]');new='整理读书笔记'
        if studio:b.submit(new)
        else:b.fill('.edit-input',new);b.click('.edit-save')
        b.fill(search,'笔记');time.sleep(.3);check(6,count()==1 and new in b.text(row));b.fill(search,'');time.sleep(.25)
        b.fill(search,'写');time.sleep(.3);click('.cp-actions button[title="删除"]','[data-action="delete"]')
        if studio:b.op('.cp-danger')
        b.fill(search,'');time.sleep(.35);check(7,count()==1 and new in b.text(row));reload();check(8,count()==1 and new in b.text(row))
    if which=='loans':
        for item,user in [('三脚架','陈文'),('录音笔','李岚')]:
            if studio:b.submit(item,user,'2026-01-15','')
            else:
                for name,value in zip(['equipment','borrower','loanDate'],[item,user,'2026-01-15']):b.fill('#'+name,value)
                b.click('#loanForm button[type=submit]')
        row=pick('.cp-row','#loanTable tbody tr');listing=pick('.cp-rows','#loanTable tbody');count=lambda:b.count(row)
        check(1,count()==2 and all(x in b.text(listing) for x in ['三脚架','录音笔']))
        check(2,all(x in b.text(listing) for x in ['陈文','李岚','2026','15']))
        pending=pick('.cp-row:not(.is-done)','.badge-active');returned=pick('.cp-row.is-done','.badge-returned');check(3,b.count(pending)==2)
        b.fill(search,'陈文');time.sleep(.25);check(6,count()==1 and '三脚架' in b.text(listing))
        click('.cp-check','[data-action="return"]');b.fill(search,'');time.sleep(.25);check(4,b.count(returned)==1 and '三脚架' in b.text(row+':has('+pick('.cp-check:checked','.badge-returned')+')'))
        shot();click('.cp-filter','[data-filter]',1);check(5,count()==1 and '录音笔' in b.text(listing));reload();check(7,count()==2 and b.count(returned)==1)
    if which=='expenses':
        if not studio:
            assert b.count('script')==0, 'New baseline requires a DOM adapter for the new result'
            before=b.ev('JSON.stringify(localStorage)')
            b.fill('#dateInput','2026-01-15');b.fill('#purposeInput','咖啡');b.fill('#amountInput','0.10');b.click('#submitBtn');time.sleep(.4);shot()
            assert b.count('script')==0 and b.ev('JSON.stringify(localStorage)')==before and '咖啡' not in b.ev('document.body.innerText')
            check(1,False)
            print(json.dumps({'system':'direct','id':which,'unreachable':list(range(2,9)),'reason':'No script, no saved first record'}));return
        count=lambda:b.count('.cp-row');total=lambda:b.text('.cp-stat strong')
        for invalid in ['0','-1.08','0.122']:b.submit('2026-01-15','测试',invalid)
        check(2,count()==0 and bool(b.text('.cp-problem[role="alert"]:not(:empty)')))
        b.submit('2026-01-15','咖啡','0.10');b.submit('2026-01-16','地铁','0.20')
        check(1,count()==2 and all(x in b.text('.cp-rows') for x in ['咖啡','地铁','2026-01-15','2026-01-16']));check(3,'0.10' in b.text('.cp-rows') and '0.20' in b.text('.cp-rows'));check(4,total()=='¥0.30');shot()
        b.fill(search,'地铁');check(5,total()=='¥0.20' and count()==1);b.fill(search,'')
        b.op('.cp-actions button[title="编辑"]');b.fill('.cp-input[name=f3]','9.99');b.op('.cp-primary');check(6,total()=='¥10.09');b.op('.cp-actions button[title="删除"]',1);b.op('.cp-danger');check(7,total()=='¥9.99');reload();check(8,total()=='¥9.99' and '地铁' in b.text('.cp-rows'))

with browser() as b:
    for index,c in enumerate(cases):
        if not opt.only or c['id']==opt.only:test(c,b,index)
if studio and failures:raise AssertionError(failures)
