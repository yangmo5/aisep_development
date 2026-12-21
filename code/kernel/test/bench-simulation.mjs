import {readFileSync} from 'node:fs';
const read = file=>JSON.parse(readFileSync(file,'utf8'));
export const topic = {
  id:'X01',category:'A',say:'Share entries.',answer:'unused reply',mustAsk:[],notes:'private notes',
  actors:{a:{desc:'operator one'},b:{desc:'operator two'}},
  checks:[{by:'a',count:'entries',value:0}, {by:'a',do:'add',input:{name:'alpha'},save:'first'},
    {by:'b',list:'entries',expect:['first']},{by:'b',read:'first',fields:{name:'alpha'}}],
  change:{say:'Disallow empty names.',answer:'',checks:[{by:'b',read:'first',fields:{name:'alpha'}},
    {by:'a',do:'add',input:{name:''},reject:'empty name'},{by:'a',count:'entries',value:1}]},
};
const response=(value,tokens=10)=>({content:typeof value==='string'?value:JSON.stringify(value),finishReason:'stop',usage:{total_tokens:tokens}});
export function adapters(failure,log=[]) {
  const client={async chat(turns) {
    const data=JSON.parse(turns[1].content);
    log.push(data);
    const stage=data.caps?'binding':data.contract?'ui':data.sources?'expectation':'contract';
    if (failure===stage) return response('invalid');
    if (failure==='transport' && stage==='binding') throw new Error('offline');
    if (failure==='limit' && stage==='expectation') return response('unused',399990);
    if (stage==='contract') {
      const c=read(new URL('../gen/library.json',import.meta.url));
      c.sources[0].text=data.text;
      c.queries[0].where=true;
      c.scenarios[0].steps.length=1;
      if (!data.previous) c.commands[0].guard=true;
      return response(c);
    }
    if (stage==='expectation') {
      const actor={id:'one',roles:['reader']};
      return response({scenarios:[{id:'probe',sources:['s1'],steps:[
        {actor,command:'borrow',input:{title:'probe'},expect:{status:'ok',id:1}},
        {actor,query:'loans',id:failure==='disagreement'?1:2,expect:{status:'ok',rows:[]}},
      ]}]});
    }
    if (stage==='ui') return response(`<html><head></head><body><input name="title"><button>Add</button><main></main>
      <script>async function show(){const r=await aisep.query('loans');document.querySelector('main').innerHTML=r.rows.map(x=>
        '<div data-aisep-entity="loan" data-aisep-id="'+x._id+'">'+x.title+'</div>').join('')}
      document.querySelector('button').onclick=async()=>{await aisep.command('borrow',{title:document.querySelector('input').value});await show()};
      show()</script></body></html>`);
    return response({roles:{a:'reader',b:'reader'},entities:{entries:'loan'},actions:{add:{id:'borrow',inputs:{name:'title'}}},
      queries:[{id:'loans',fields:{name:'title'}}],button:'Add',ambiguous:[]});
  }};
  return {client,inspect:async()=>({controls:['Add']}),smoke:async()=>({passed:failure!=='browser',simulated:true})};
}
