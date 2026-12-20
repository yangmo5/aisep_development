export async function run({page,report,loc,click,fill,note,sha}) {
 await fill('#nameInput','青釉杯');await fill('#priceInput','36.50');await click('#addForm button[type=submit]');
 const list=()=>loc('#listBody').innerText();
 await note('save',{list:await list()});await page.reload();await note('reload',{list:await list()},true);
 const event=page.waitForEvent('download',{timeout:3000}).catch(()=>null);
 await click('#exportBtn');const download=await event;
 if(download){
   const contents=[];for await(const chunk of await download.createReadStream())contents.push(chunk);
   const data=Buffer.concat(contents);
   report.download={filename:download.suggestedFilename(),bytes:data.length,sha:sha(data),text:data.toString('utf8')};
 }
 await note('export',{download:report.download??null});
}
