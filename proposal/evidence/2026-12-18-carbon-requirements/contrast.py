"""Contrast sample design only. The functions below are toy rules, not Studio code."""
from itertools import combinations
import json

# All participants may vote. The author is a third person. Same event throughout.
# Each follow-up starts from its own copy after the first vote by 乙 on 春日.
seed = ('乙', '春日')
tries = [('乙', '春日'), ('乙', '秋景'), ('丙', '春日')]
policies = {
    '每人每件一次': lambda v, w, history: (v, w) not in history,
    '每人整场一次': lambda v, w, history: all(p != v for p, _ in history),
    '每件只能收一票': lambda v, w, history: all(item != w for _, item in history),
    '整场只能收一票': lambda v, w, history: not history,
    '不设限': lambda v, w, history: True,
    '所有投票都被拒绝': lambda v, w, history: False,
}

def row(allow):
    if not allow(*seed, []):
        return [False, None, None, None]
    return [True] + [allow(v, w, [seed]) for v, w in tries]

outcomes = {name: row(allow) for name, allow in policies.items()}
assert outcomes['每人整场一次'] == [True, False, False, True]
assert outcomes['每人每件一次'] == [True, False, True, True]

def collisions(n):
    return [[a,b] for a,b in combinations(outcomes,2) if outcomes[a][:n]==outcomes[b][:n]]

assert [len(collisions(n)) for n in (2,3,4)] == [6,2,0]
print(json.dumps(dict(mode='illustrative-only',
    steps=['乙投春日','乙再投春日','乙改投另一件秋景并保留首票','丙投春日'],
    outcomes=outcomes,indistinguishable_pairs={n:collisions(n) for n in (2,3,4)}),ensure_ascii=False,indent=2))