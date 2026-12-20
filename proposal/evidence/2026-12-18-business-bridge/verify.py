"""Read archived evidence only. No model, Studio, installation or test database."""
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile
import json, re, statistics

root = Path(__file__).resolve().parent

def read(name):
    return (root / name).read_text(encoding='utf-8-sig')

def load(name):
    return json.loads(read(name))

live, replay = [load(k + '/receipt.json') for k in ('live', 'desktop')]
for run in [live,replay]:
    assert run['passed'] and not run['errors'] and not run['browsingWrites']
    assert run['input']=='我想做一个轻量的留言板软件。'
    assert all(c['phase']=='first' for c in run['calls'])
    for x in run['observations']:
        expected={'first':0,'before':0,'after':1,'discard':2,'applied':0,'direct-peer':1}
        if x['stage'] in expected: assert x['count']==expected[x['stage']]
        if x['stage']=='history-V1': assert '审核' not in x['summary']
        if x['stage']=='history-V2': assert '审核' in x['summary'] and '新发' not in x['summary']
assert live['mode']=='live' and len(live['calls'])==1 and live['calls'][0]['userMessageMatches']
assert live['calls'][0]['usage']['total_tokens']==7404
assert replay['mode']=='replay' and len(replay['calls'])==2
assert {x['width'] for x in replay['observations']}=={1280,1440}
engineering=replay['engineering']
assert not engineering['userApproval'] and engineering['simulated'] and engineering['calls']==0
assert engineering['verified'] and engineering['applicationCertified'] and engineering['published']
assert replay['installation']['temporary'] and replay['installation']['passed']

browser=load('browser-final/receipt.json')
assert browser['externalCalls']==0 and len(browser['tests'])==16
for w in [1280,1440]:
    cases={x['id']:x for x in browser['tests'] if x['width']==w}
    assert len(cases)==8 and all(not x['errors'] for x in cases.values())
    assert len(cases['before']['peerRows'])==1 and all(not cases[k]['peerRows'] for k in ('layout','pause','class'))
    for k,counts in [('total',[1,0]),('each',[1,1])]:
        assert [int(re.search('投票 · (\\d+)',x['details'])[1]) for x in cases[k]['persisted']]==counts
        assert '投票 · 2' in cases[k]['third']
    assert '未落实' in cases['signup']['summary'] and '已核对' in cases['reply']['summary']
teacher=load('teacher-recheck/results.json')
assert len(teacher)==6 and all(t['passed'] and t['calls']==1 and not t['errors'] for t in teacher)
ui=load('studio-final/receipt.json')
assert ui['passed'] and not ui['writes'] and not ui['errors'] and ui['before']==ui['after']
assert len(ui['views'])==2 and all('试用原型 · V3' in v['prototype'] and '项目理解 V3' in v['summary'] for v in ui['views'])
print('Live, version history and browser evidence checked. 16 policy runs, 6 teacher runs, 2 review views.')
for folder in ['desktop','application-final']:
    base=folder+'/installation/'
    observed=load(base+'receipt.json')
    basis=load(('desktop/installation/' if folder=='desktop' else folder+'/')+'basis.json')
    dispatch=load(base+'dispatch.json') if folder=='desktop' else load(folder+'/dispatch.json')['business']
    subject=observed['subject']
    assert observed['passed'] and not observed['errors'] and not observed['userApproved']
    assert subject['inputHash']==basis['inputHash'] and subject['businessVersion']==basis['businessVersion']
    assert subject['businessVersion']['id']=='V3' and subject['oracleHash']==basis['oracleHash']
    assert [c['caseId'] for c in dispatch['checks']]==basis['requiredCases'] and len(dispatch['checks'])==5
    assert all(c['expected']==c['actual'] for c in dispatch['checks'])
    assert len(observed['checks'])==6 and len({c['caseId'] for c in observed['checks']})==6
    for c in dispatch['checks']+observed['checks']:
        assert c['phase']=='app' and c['status']=='passed' and all(c[k]==v for k,v in subject.items())
    n=observed['negativeControl']
    assert n['expected']==2 and n['observed']==0 and n['detected']
    archive=root/base/'board-v3-experiment.zip'
    assert sha256(archive.read_bytes()).hexdigest()==observed['package']['sha256']
    with ZipFile(archive) as z:
        assert not z.testzip() and z.namelist()==observed['package']['files']
        assert not any(f.endswith(('.db','.sqlite','.env')) or 'trial' in f or 'project.json' in f for f in z.namelist())
        files=sorted([f,sha256(z.read(f)).hexdigest()] for f in z.namelist() if f.startswith('application/') or f=='rdl/generated/business-service.mjs')
        assert sha256(json.dumps(files,separators=(',',':')).encode()).hexdigest()==subject['buildHash']
    if folder=='desktop':
        assert replay['example']['project']==subject['projectId'] and subject['projectId'] in ui['url']
        assert replay['installation']['sha256']==observed['package']['sha256']
        assert engineering['inputHash']==subject['inputHash'] and engineering['checks']==dispatch['checks']
    else:
        fixed=load(folder+'/receipt.json')
        assert fixed['semantics']['ok'] and fixed['semantics']['scenarios']['steps']==21
        assert len(fixed['engineering']['checks'])==7 and all(c['passed'] for c in fixed['engineering']['checks'])
    print(folder, '5 registered cases, 6 independent cases, changed client detected. ZIP', observed['package']['sha256'])
for folder,amount in [('second-read',3180),('transfer',6086)]:
    answers=load(folder+'/answers.json')
    assert sum(a['usage']['total_tokens'] for a in answers)==amount
    scores=load(folder+'/scores.json')
    if folder=='second-read':
        assert [sum(x.get(k)==['passed','failed'] for x in scores) for k in ['localResults','assistedResults']]==[4,8]
        assert sum(x.get('wrongAssumptions')==[False,False] for x in scores)==2
    else:
        assert len(scores)==12 and sum(x['correct'] for x in scores)==9
    print(folder,len(answers),amount,'tokens. Median request ms',statistics.median(a['ms'] for a in answers))
log=read('regression.log')
assert all(f'ℹ {k} {v}\n' in log for k,v in [('tests',1605),('pass',1604),('fail',0),('skipped',1)])
print('Regression: 1604 passed, 1 skipped, 0 failed.')
