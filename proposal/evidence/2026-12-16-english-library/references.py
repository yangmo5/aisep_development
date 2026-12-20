# Read public references only. Mark missing responses explicitly. No user material is sent.
import concurrent.futures, json, re, urllib.request, pathlib, html, datetime
here = pathlib.Path(__file__).resolve().parent
p = here.parents[2]/'code/software_engineering_templates/practices/2.0.0.json'
urls=sorted({s['url'] for item in json.loads(p.read_text(encoding='utf8')) for s in item['sources']})
topics={
 'making-retries-safe-with-idempotent-APIs/':['idempotent','retries','client request'],
 'process-instance-migration/':['migration','mapping'],
 'idempotent_requests':['idempotency','key'],
 'currencies':['minor unit','zero-decimal'],
 'datatype-numeric.html':['exact','scale'],
 'ddl-constraints.html':['primary key','foreign key'],
 'ddl-rowsecurity.html':['policy','row security'],
 'rangetypes.html':['inclusive','exclusive'],
 'tutorial-transactions.html':['transaction','rollback'],
 'rfc4180.html':['comma','double quote'],
 'rfc9110.html':['If-Match','lost update'],
 'coords.html':['coordinate system','transform'],
 'annotation-model/':['selector','target'],
 'prov-dm/':['revision','entity'],
 'scxml/':['transition','condition'],
 'tabular-data-model/':['primary key','row'],
 'dragging-movements.html':['single pointer','dragging'],
 'error-identification.html':['error','text']}
def fetch(url):
    data={'url':url}
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'AISEP-ReferenceReview/1.0'}),timeout=15) as res:
            page=res.read(4000000).decode('utf-8','replace'); title=re.search(r'<title[^>]*>(.*?)</title>',page,re.S|re.I)
            data.update(status=res.status,final=res.geturl(),title=' '.join(html.unescape(title[1]).split())[:150] if title else None)
            body=' '.join(html.unescape(re.sub(r'<[^>]+>',' ',re.sub(r'<(script|style)\b.*?</\1>', ' ',page,flags=re.I|re.S))).lower().split())
            terms=next((v for k,v in topics.items() if url.split('#')[0].endswith(k)),[])
            data['topicChecks']={k:k.lower() in body for k in terms}
            if '#' in url:data['anchor']=('id="'+url.split('#')[1]+'"') in page
    except Exception as error:data.update(error=str(error)[:150])
    return data
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:results=list(pool.map(fetch,urls))
(here/'references.json').write_text(json.dumps({'checkedAt':datetime.datetime.now().astimezone().isoformat(),'references':results},indent=2,ensure_ascii=False),encoding='utf8')
for result in results: print(result['url'],result.get('status'),result.get('title',result.get('error')))
