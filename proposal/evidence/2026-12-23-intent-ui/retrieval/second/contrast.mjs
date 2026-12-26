// Small offline alternatives. No prompts, industry dictionaries or trained encoders.
const words = new Intl.Segmenter('zh',{granularity:'word'});
const sentences = new Intl.Segmenter('zh',{granularity:'sentence'});
function features(text) {
  const result = new Set();
  for(const {segment} of sentences.segment(text.normalize('NFKC').toLowerCase())) {
    const tokens = [...words.segment(segment)].filter(w=>w.isWordLike).map(w=>w.segment);
    let last = '';
    for(const word of tokens) {
      if (/\p{Script=Han}/u.test(word)) {
        for(const ch of word) {
          if(last)result.add(last+ch);
          last=ch;
        }
      } else {
        if(word.length>1)result.add(word);
        last='';
      }
    }
  }
  return result;
}
// Search for a counterexample as well as supporting text. Ignore words shared
// across the three descriptions. If evidence ties or is absent, abstain.
export function makeLookup(card) {
  const docs = ['unit','event','pool'].map(key=>({ key,tokens:features(card[key].join('\n')) }));
  const index = docs.map(doc=>({ key:doc.key,
    only:[...doc.tokens].filter(t=>docs.every(x=>x===doc||!x.tokens.has(t))) }));
  return text => {
    const input=features(text);
    const matches=index.map(({key,only})=>({key,words:only.filter(t=>input.has(t))}));
    matches.sort((a,b)=>b.words.length-a.words.length);
    return { vote:matches[0].words.length>matches[1].words.length?matches[0].key:'unknown',matches };
  };
}

// A row [target, event, observation] describes one prior operation followed
// by the SAME probe on A with fresh event q (or a repeat if q was already posted).
// Every prefix has one operation and the same total. Unknowns are left absent.
// A model fails if equal stored states require different answers to the probe.
const projections={pool:[],unit:[0],event:[1],both:[0,1]};
export function distinguish(trials, display=[]) {
  const invalid={};
  for(const [name,columns] of Object.entries(projections)) {
    const seen=new Map();
    for(const [i,row] of trials.entries()) {
      const state=JSON.stringify(columns.map(k=>row[k]));
      const prior=seen.get(state);
      if(prior!==undefined && trials[prior][2]!==row[2]) { invalid[name]=[prior,i]; break; }
      seen.set(state,i);
    }
  }
  const fits=Object.keys(projections).filter(name=>!invalid[name]);
  const minimal=fits.filter(name=>!fits.some(other=>other!==name && projections[other].every(k=>projections[name].includes(k))));
  const tested=trials.length>=2 && new Set(trials.map(r=>JSON.stringify(r.slice(0,2)))).size>1;
  const result=!fits.length?'inconsistent':!tested||minimal.length!==1?'unknown':minimal[0];
  const needsTarget=(result==='unit'||result==='both');
  const confusable=display.length===2 && display[0]===display[1];
  const exclusive=trials.some(([t,e,y])=>t==='A' && y==='refuse' && trials.some(([t2,e2,y2])=>t2==='B'&&e===e2&&y2==='allow'));
  return {result,invalid,fits,needsTarget,confusable,exclusive,identityPractice:needsTarget && confusable};
}
