import json,sys,collections
p=json.load(open(sys.argv[1]+'.cpuprofile',encoding='utf-8'));nodes={n['id']:n for n in p['nodes']};parents={i:n['id'] for n in nodes.values() for i in n.get('children',[])}
def name(i):
 f=nodes[i]['callFrame'];return f['url'].split('/')[-1]+':'+str(f['lineNumber']+1)+':'+f['functionName']
c=collections.Counter();a=collections.Counter()
for i,dt in zip(p['samples'],p['timeDeltas']):
 c[name(i)]+=dt/1e6;s=set()
 while i:
  s.add(name(i));i=parents.get(i)
 for n in s:a[n]+=dt/1e6
for x,count in [(c,9),(a,26)]:print('\n'.join(f'{d:.2f} {k}' for k,d in x.most_common(count)))
