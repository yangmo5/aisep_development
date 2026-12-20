"""Local Chrome black-box runner. Use only isolated experiment projects, as tests write synthetic records."""
import os,json,time,tempfile,subprocess,sys,base64,urllib.request,websocket
from pathlib import Path
from contextlib import contextmanager

@contextmanager
def browser():
    executable=os.getenv('CHROME_PATH',r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    with tempfile.TemporaryDirectory(prefix='aisep-quick-',ignore_cleanup_errors=True) as tmp:
        args=[executable,'--headless=new','--remote-debugging-port=0','--user-data-dir='+tmp,'--no-first-run','--disable-background-networking','--disable-extensions','about:blank']
        proc=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:
            file=Path(tmp)/'DevToolsActivePort'
            for i in range(100):
                if file.exists():break
                time.sleep(.1)
            port=file.read_text().splitlines()[0]
            target=json.load(urllib.request.urlopen('http://127.0.0.1:'+port+'/json/list'))[0]
            socket=websocket.create_connection(target['webSocketDebuggerUrl'],suppress_origin=True,timeout=20)
            seq=0
            def call(method,**params):
                nonlocal seq
                seq+=1;socket.send(json.dumps(dict(id=seq,method=method,params=params)))
                while True:
                    msg=json.loads(socket.recv())
                    if msg.get('id')==seq:
                        assert 'error' not in msg,msg
                        return msg['result']
            call('Page.enable');yield Browser(call);socket.close()
        finally:
            proc.terminate();proc.wait(timeout=15)

class Browser:
    def __init__(self,call):self.call=call;self.resize(1500)
    def ev(self,expr):
        result=self.call('Runtime.evaluate',expression=expr,returnByValue=True)
        if 'exceptionDetails' in result:raise RuntimeError(result['exceptionDetails']['text'],expr,result['result'].get('description'))
        return result['result'].get('value')
    def wait(self,expr,limit=12):
        stop=time.time()+limit
        while time.time()<stop:
            if self.ev('Boolean('+expr+')'):return
            time.sleep(.07)
        raise AssertionError((expr,self.ev('document.body.innerText.slice(-450)')))
    def go(self,url):self.call('Page.navigate',url=url);time.sleep(.45)
    def resize(self,width):self.call('Emulation.setDeviceMetricsOverride',width=width,height=920,deviceScaleFactor=1,mobile=False);time.sleep(.15)
    def shot(self,name):
        folder=os.getenv('AISEP_CAPTURE')
        if folder:(Path(folder)/(name+'.png')).write_bytes(base64.b64decode(self.call('Page.captureScreenshot',format='png')['data']))
    def item(self,selector,index=0):return f'document.querySelectorAll({json.dumps(selector)})[{index}]'
    def click(self,sel,i=0):
        node=self.item(sel,i);self.wait(f'{node} && !{node}.disabled');self.ev(f'{node}.click()');time.sleep(.08)
    def fill(self,sel,value):
        node=self.item(sel);self.wait(f'{node} && !{node}.disabled');self.ev('''(n=>{n.focus();n.value=%s;n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}))})(%s)'''%(json.dumps(value),node))
    def text(self,sel):return self.ev(f'{self.item(sel)}?.innerText')
    def count(self,sel):return self.ev(f'document.querySelectorAll({json.dumps(sel)}).length')
    def ready(self):self.wait('document.querySelector(".cp-app") && !document.querySelector(".studio-bp[aria-busy=true]") && !document.querySelector(".cp-primary").disabled');time.sleep(.1)
    def reload(self):self.call('Page.reload',ignoreCache=True);time.sleep(.7)
    def op(self,sel,i=0):self.click(sel,i);self.ready()
    def submit(self,*values):
        for index,value in enumerate(values):self.fill(f'.cp-form [name="f{index+1}"]',value)
        self.op('.cp-primary')

if __name__=='__main__':
    with browser() as b:exec(sys.stdin.read())
