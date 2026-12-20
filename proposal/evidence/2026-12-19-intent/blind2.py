from blind import *
second=load('second.json')
def follow():
 for c in cs:
  for w in ['first','update']:
   keys=[j['arm'] for j in second['jobs'] if j['wave']==w and j['id']==c['id']];random.Random(w+'/mini/'+c['id']).shuffle(keys)
   for n,a in enumerate(keys):
    key=('u' if w=='update' else '')+c['id']+chr(120+n);path=f"follow/{w}-{c['id']}{a}.json"
    yield key,c,w,a,path
if __name__=='__main__':
 for key,c,w,a,path in follow():
  if c['id'] not in sys.argv[1:] or not (root/path).exists():continue
  rec=load(path);v=json.loads(rec.get('answer','{}')); print(key,rec['outcome'],v.get('goal'), '｜'.join(k+' '+(' / '.join(str(it) for it in v[k]) if isinstance(v[k],list) else str(v[k])) for k in v if k!='goal'))
