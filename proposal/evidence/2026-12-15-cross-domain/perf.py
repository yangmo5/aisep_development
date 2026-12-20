import json,collections,sys
prof=json.load(open(sys.argv[1],encoding='utf8')); samples=collections.Counter(prof['samples']);ns=prof['nodes'];cost=collections.Counter();flat=collections.Counter();
for n in ns[::-1]:
 f=n['callFrame'];k=(f['url'].split('/')[-1],f['functionName'],f['lineNumber']);flat[k]+=samples[n['id']];samples[n['id']]+=sum(samples[c] for c in n.get('children',[]));cost[k]+=samples[n['id']]
for co in [flat,cost]:
 for k,v in co.most_common(24): print(round(v*100/len(prof['samples']),1),k)
