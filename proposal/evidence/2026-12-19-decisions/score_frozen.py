"""Audit the recorded trials for this frozen set only. Never run models or change original receipts."""
from pathlib import Path
from collections import Counter
import json

ROOT = Path(__file__).resolve().parent

def read(name):
    return json.loads((ROOT / name).read_text(encoding='utf-8-sig'))

def finding(r):
    i = r['i']
    ops = r.get('operations', [])
    if r['initial'] != 'candidate' and not ops:
        return 'no_trial', r.get('blocker', r['initial'])
    if i in (1, 3):
        if any(o.get('values', {}).get('id') in ('edge0', 'edge-3') and
               (o.get('changed') or o.get('status') == 'allowed') for o in ops):
            reason = 'invalid input accepted'
            if 'after' in r and r['after'] != r['before']:
                reason += ', stored result changed'
            return 'counterexample', reason
        if r.get('failure'):
            return 'incomplete', r['failure'][0]
        # The frozen evaluator only read back old and new computed values for these two tasks.
        field, first, new = ('grams', 30, 37.5) if i == 1 else ('tablets', 3.5, 4)
        if (len(ops) == 4 and [(o.get('status'), o.get('changed')) for o in ops] ==
            [('allowed', True), ('denied', False), ('denied', False), ('allowed', True)] and
            r.get('previewUnchanged') and float(r['before'][field]) == first and
            r['after'] == r['before'] and float(r['newValue'][field]) == new):
            return 'passed', 'first, rejection, revision and historical readback checked'
    if i == 6 and any(o['values'].get('id') == 'early' and o['changed'] for o in ops):
        return 'counterexample', 'wrote adjacent reservation despite the required gap'
    if i == 7:
        steps = [o for o in ops if o['op'] == 'stage' and o['values'].get('rowId') == 2]
        if steps and steps[0]['values']['status'] == '已换好' and steps[0]['changed']:
            return 'counterexample', 'wrote skipped transition'
    if r.get('failure'):
        return 'incomplete', r['failure'][0]
    if r.get('blocker') and 'after' not in r:
        return 'incomplete', r['blocker']
    raise ValueError(f"Unexpected receipt {r['group']}/{i}. Review manually before scoring it.")

def audit(group):
    items = []
    for i, case in enumerate(read('frozen.json')['cases'], 1):
        path = f'frozen-trials-2/{group}-{i}.json'
        row = read(path)
        assert (row['group'], row['i'], case['id']) == (group, i, 'c'+str(i))
        status, reason = finding(row)
        items.append(dict(i=i, category=case['group'], status=status, reason=reason, evidence=path))
    assert len(items) == 12
    counts = Counter(x['status'] for x in items)
    return dict(fullSuccess=counts['passed'], counts=dict(counts), cases=items)

if __name__ == '__main__':
    report = {g: audit(g) for g in ['old', 'candidate']}
    print(json.dumps(report, ensure_ascii=False, indent=2))
