import sys,json,fitz
with fitz.open(sys.argv[1]) as doc:
 print(json.dumps([dict(width=p.rect.width,height=p.rect.height,text=p.get_text()) for p in doc],ensure_ascii=False))
