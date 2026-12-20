"""Re-read archived Studio observations. No service, model or project is called."""
from pathlib import Path
import json

source = Path('proposal/evidence/2026-12-18-gemini-review/votes.json')
votes = json.loads(source.read_text(encoding='utf-8-sig'))
assert votes['mode'] == 'synthetic-workspace' and votes['externalCalls'] == 0
expected = {
    '每位成员在整场评选中总共只能投一票。': False,
    '每位成员对每件作品只能投一票。': True,
}
rows = []
for t in votes['tests']:
    clause = t['text'].split('，')[-1]
    assert clause in expected and not t['errors']
    assert t['viewer'] == '成员 乙' and [b['title'] for b in t['ballots']] == ['春日','秋景']
    assert [b['title'] for b in t['persisted']] == ['春日','秋景']
    saved = [b['title'] for b in t['persisted'] if b['details'].splitlines()[-2:] == ['投票 · 1', t['viewer']]]
    assert '春日' in saved
    rows.append(dict(width=t['width'],requirement=clause,marked_checked=('已核对' in t['afterSummary']),
                     saved_after_reload=saved,allow_another_work=expected[clause],
                     matches_this_example=(('秋景' in saved) == expected[clause])))
assert len(rows) == 4 and {(r['width'],r['requirement']) for r in rows} == {(w,k) for w in (1280,1440) for k in expected}
print(json.dumps(rows,ensure_ascii=False,indent=2))