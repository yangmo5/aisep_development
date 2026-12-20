import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountRequirementsConversation} from '../ui/space/conversation.js';
import {textRangeFeedback} from '../ui/studio/understanding-document.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.events = new Map();
    this.open = false;
    this.value = '';
    this.text = '';
  }
  set textContent(text) { this.text = String(text); this.replaceChildren(); }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  append(...children) { for (const child of children) this.insertBefore(child, null); }
  after(child) { this.parentElement.append(child); }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  insertBefore(child, before) {
    child.remove();
    const offset = before === null ? this.children.length : this.children.indexOf(before);
    this.children.splice(offset, 0, child);
    child.parentElement = this;
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, callback) { this.events.set(name, callback); }
  fire(name) { return this.events.get(name)?.(); }
  querySelector(selector) { return this.selectors?.get(selector) ?? null; }
  closest() { return null; }
  reset() { for (const field of Object.values(this.elements)) field.value = ''; }
}

function find(root, matches) {
  if (matches(root)) return root;
  for (const child of root.children) {
    const match = find(child, matches);
    if (match) return match;
  }
}

function mount(t, api, options = {}) {
  const root = new Element('div');
  const log = new Element('div');
  const form = new Element('form');
  const submit = new Element('button');
  form.elements = Object.fromEntries(['message', 'topic', 'intent', 'materials'].map(name => [name, new Element('input')]));
  form.selectors = new Map([['button[type="submit"]', submit]]);
  root.selectors = new Map([['#hci-conversation-log', log], ['#hci-conversation-form', form],
    ['#hci-conversation-status', new Element('p')], ['#hci-conversation-reference', new Element('div')]]);
  root.append(log, form);
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: {createElement: tag => new Element(tag), addEventListener() {}}});
  t.after(() => previousDocument ? Object.defineProperty(globalThis, 'document', previousDocument) : delete globalThis.document);
  let projectId = 'project.one';
  const handle = mountRequirementsConversation({root, api, getProject: () => projectId, getWorking: () => null,
    draftStorage: {load: async () => null, save: async () => {}}, ...options});
  return {handle, log, form,
    setProject(id) { projectId = id; handle.resetProject(); },
    trace(requestId) {
      const turn = find(log, entry => entry.dataset.messageId === requestId);
      return turn && find(turn, entry => entry.className === 'studio-agent-trace');
    }};
}

const turns = [
  {requestId: 'turn:inspection', topic: 'Inspection', status: 'blocked', orchestrationAvailable: true,
    text: 'Keep the record if the photo is missing.', result: {message: 'Please retry after checking the model connection.'}},
  {requestId: 'turn.note', topic: 'Inspection', status: 'note', text: 'Original note', result: {message: 'Note recorded.'}},
];
const events = [
  {type: 'agent.started', agentId: 'agent-1', role: 'coordinator', parentId: null, goal: 'Clarify the supplied inspection rules.'},
  {type: 'model.started', agentId: 'agent-1', role: 'coordinator', parentId: null, call: 'call-1', status: 'running'},
  {type: 'model.finished', agentId: 'agent-1', role: 'coordinator', parentId: null, call: 'call-1', status: 'ok'},
  {type: 'context.compacted', agentId: 'agent-1', role: 'coordinator', parentId: null, ids: ['note-1'], summary: 'Evidence remains required.', beforeChars: 42, afterChars: 25, beforeContextChars: 3600, contextChars: 3040, softLimitChars: 2000, utilizationPct: 100},
  {type: 'context.restored', agentId: 'agent-1', role: 'coordinator', parentId: null, ids: ['note-1'], beforeChars: 25, afterChars: 67},
  {type: 'agent.delegated', agentId: 'agent-1', role: 'coordinator', parentId: null, childId: 'agent-2', childRole: 'extractor', childLabel: 'extractor', goal: 'Extract evidence rules.', noteIds: ['note-1']},
  {type: 'agent.started', agentId: 'agent-2', role: 'extractor', parentId: 'agent-1', goal: 'Extract evidence rules.'},
  {type: 'model.started', agentId: 'agent-2', role: 'extractor', parentId: 'agent-1', call: 'call-2', status: 'running'},
  {type: 'model.finished', agentId: 'agent-2', role: 'extractor', parentId: 'agent-1', call: 'call-2', status: 'failed', errorCode: 'WORKFLOW_MODEL_REQUEST_FAILED'},
  {type: 'agent.finished', agentId: 'agent-2', role: 'extractor', parentId: 'agent-1', status: 'failed'},
  {type: 'agent.finished', agentId: 'agent-1', role: 'coordinator', parentId: null, status: 'failed'},
].map((event, index) => ({...event, seq: index + 1, time: new Date(Date.UTC(2026, 11, 9, 1, 0, index)).toISOString()}));
const response = (projectId = 'project.one') => ({schema: 'aisep-conversation-orchestration/1', projectId,
  requestId: 'turn:inspection', runs: [{stage: 'intake', status: 'failed', inputWorking: {revision: 3, hash: 'a'.repeat(64)}, outputWorking: null, events}]});

async function open(panel) {
  panel.open = true;
  await panel.fire('toggle');
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('optional prototype gaps offer editable draft text only for the same working version and context', async t => {
  const basis = {revision: 2, hash: 'a'.repeat(64)};
  let working = basis, phase = 'requirements';
  const saved = [], requests = [];
  const env = mount(t, url => requests.push(url), {getWorking: () => working, getInteractionPhase: () => phase,
    draftStorage: {load: async () => null, save: async (project, draft) => saved.push({project, draft})}});
  const gap = {id:'assignment', required:false, question:'Who assigns moderators?',
    options:[null, {id:'local', label:'Local', text:'Use a local list.'}]};
  const record = {requestId:'forum', status:'prototype', result:{message:'Try it'}, orchestrationInstallation:{working:basis},
    workflowAnalysis:{analysis:{gaps:[gap, {...gap, required:true,question:'Mandatory'}, null, {required:false},
      {id:'identity',required:false,question:'Which users?'}]}}};
  const {intent, message} = env.form.elements;
  intent.value = 'requirements'; message.value = 'Keep my notes.';
  env.handle.setTurns([record]);
  const panel = () => find(env.log, node => node.className === 'studio-optional-questions');
  assert.ok(panel());
  assert.match(panel().textContent,/Who assigns moderators\?.*Which users\?/);
  assert.doesNotMatch(panel().textContent,/Mandatory/);
  const option = () => find(panel(), node => node.tagName === 'button');
  await option().fire('click'); await option().fire('click');
  assert.equal(message.value, 'Keep my notes.\nUse a local list.');
  assert.equal(saved.at(-1).draft.text, message.value);
  assert.equal(saved.at(-1).project, 'project.one');
  message.value = 'Manual edit';
  env.handle.setReference({objectId:'reply',quote:'A reply'});
  await option().fire('click'); assert.equal(message.value, 'Manual edit');
  env.handle.setReference(null);
  phase = 'engineering'; env.handle.syncWorking(); assert.ok(option().disabled);
  phase = 'requirements'; env.handle.syncWorking(); const previous = option();
  working = {...basis, hash:'b'.repeat(64)}; env.handle.syncWorking();
  assert.ok(!option() || option().disabled);
  await previous.fire('click'); assert.equal(message.value, 'Manual edit');
  env.setProject('project.two'); working = basis;
  await previous.fire('click'); assert.equal(message.value, '');
  assert.deepEqual(requests, []);
});

test('source range feedback proposes only a uniquely located discrepancy and quotes the working source', () => {
  const basis = {projectId:'project.one', working:{revision:3, hash:'a'.repeat(64)}, specificationHash:'b'.repeat(64)};
  const row = {status:'missing', actionId:'ship', actionName:'Ship order', field:'ship.note',
    sourceText:'note（1 到 12 字符）', requested:{min:1,max:12}};
  const draft = textRangeFeedback(row,basis,'zh-CN');
  assert.deepEqual(draft.reference,{projectId:'project.one',workingRevision:3,workingHash:basis.working.hash,
    specificationHash:basis.specificationHash,objectKind:'action',objectId:'ship',quote:row.sourceText});
  assert.match(draft.text,/ship.note.*1–12.*首尾空白.*码点.*原文/);
  assert.match(textRangeFeedback({...row,status:'different'},basis,'en').text,/ship.note.*1–12.*code points/);
  for(const delta of [{status:'unresolved'},{status:'matched'},{field:null},{actionId:null},
    {sourceText:''},{requested:{min:12,max:1}}])assert.equal(textRangeFeedback({...row,...delta},basis,'zh-CN'),null);
  assert.equal(textRangeFeedback(row,null,'en'),null);
});

test('a source suggestion appends once without sending, retargeting other feedback or touching a stale draft', async t => {
  const basis = {revision:3,hash:'a'.repeat(64)}, saved = [], requests = [];
  let working = basis, phase = 'requirements', ready = true;
  const env = mount(t, url=>requests.push(url), {getWorking:()=>working, getInteractionPhase:()=>phase,
    isInteractionReady:()=>ready, isCurrentReference:ref=>ref.specificationHash==='b'.repeat(64),
    draftStorage:{load:async()=>null,save:async (project,draft)=>saved.push({project,draft})}});
  const {message,intent} = env.form.elements;
  message.value = 'Keep this note.';intent.value = 'requirements';
  const ref = {projectId:'project.one',workingRevision:3,workingHash:basis.hash,specificationHash:'b'.repeat(64),
    objectKind:'action',objectId:'ship',quote:'note (1–12 characters)'};
  const append = (reference=ref,text='Check note length.')=>env.handle.appendFeedbackDraft({reference,text});
  ready = false;assert.equal(append(),false);ready = true;
  phase = 'engineering';assert.equal(append(),false);phase = 'requirements';
  working={...basis,revision:4};assert.equal(append(),false);working=basis;
  assert.equal(append({...ref,specificationHash:'f'.repeat(64)}),false);
  intent.value='question';assert.equal(append(),false);intent.value='requirements';
  assert.equal(append(ref,'x'.repeat(1000000)),false);
  assert.equal(message.value,'Keep this note.');assert.equal(intent.value,'requirements');
  assert.equal(append(),true);assert.equal(append(),true);
  assert.equal(message.value,'Keep this note.\nCheck note length.');assert.equal(intent.value,'feedback');
  assert.equal(append({...ref,objectId:'return'},'Different action'),false);
  assert.equal(append({...ref,quote:'Other source'},'Different source'),false);
  assert.equal(append(ref,'Check body length.'),true);
  assert.equal(message.value,'Keep this note.\nCheck note length.\nCheck body length.');
  assert.deepEqual(saved.at(-1).draft.reference,ref);assert.equal(saved.at(-1).draft.text,message.value);
  env.setProject('project.two');intent.value='requirements';
  assert.equal(append(),false);assert.equal(message.value,'');assert.deepEqual(requests,[]);
});

test('turn trace is lazy, keeps the native conversation card, and displays agent hierarchy and chronological model/context events', async t => {
  const requests = [];
  const env = mount(t, async url => { requests.push(url); return response(); });
  env.handle.setTurns(turns);
  const panel = env.trace('turn:inspection');
  assert.ok(panel, 'The available trace should appear inside its owning turn.');
  assert.equal(env.trace('turn.note'), undefined);
  assert.equal(panel.open, false);
  assert.deepEqual(requests, []);
  assert.match(env.log.textContent, /Please retry after checking the model connection/);
  await open(panel);
  assert.deepEqual(requests, ['/api/projects/project.one/requirement-space/conversation/turn%3Ainspection/orchestration']);
  const tree = find(panel, node => node.className === 'studio-agent-trace-tree');
  const extractor = find(tree, node => node.dataset.agentId === 'agent-2');
  assert.equal(extractor.parentElement.parentElement.dataset.agentId, 'agent-1');
  assert.match(extractor.textContent, /Source extraction.*Failed/);
  const timeline = find(panel, node => node.className === 'studio-agent-trace-events');
  const visible = timeline.children.map(node => node.textContent);
  assert.equal(visible.length, events.length);
  assert.match(visible[1], /Model call started.*call-1/);
  assert.match(visible[3], /Context compacted.*note-1.*42.*25.*180%.*152%.*Evidence remains required/);
  assert.match(visible[4], /Context restored.*note-1.*25.*67/);
  assert.match(visible[5], /Delegated.*Source extraction.*note-1/);
  assert.match(visible[8], /Model call finished.*call-2.*Failed.*WORKFLOW_MODEL_REQUEST_FAILED/);
  env.handle.setTurns(turns);
  assert.equal(env.trace('turn:inspection'), panel);
  assert.equal(panel.open, true);
  assert.equal(requests.length, 1);
});

test('trace lookup failure retries within the same card and a delayed older project response cannot populate the new project', async t => {
  let firstResolve;
  let calls = 0;
  const env = mount(t, async () => {
    calls++;
    if (calls === 1) return new Promise(resolve => { firstResolve = resolve; });
    if (calls === 2) throw new Error('Temporary read failure');
    return response('project.two');
  });
  env.handle.setTurns(turns);
  const previous = env.trace('turn:inspection');
  assert.ok(previous, 'The failed turn should show the trace disclosure.');
  previous.open = true;
  const oldLoad = previous.fire('toggle');
  await tick();
  env.setProject('project.two');
  env.handle.setTurns(turns);
  const panel = env.trace('turn:inspection');
  assert.notEqual(panel, previous);
  await open(panel);
  assert.match(panel.textContent, /Temporary read failure/);
  const retry = find(panel, node => node.tagName === 'button');
  await retry.fire('click');
  assert.doesNotMatch(panel.textContent, /Temporary read failure/);
  assert.match(panel.textContent, /Failed/);
  firstResolve(response());
  await oldLoad;
  assert.doesNotMatch(previous.textContent, /Source extraction/);
  assert.equal(calls, 3);
});

test('a reloading project keeps the draft editable but cannot route a send until its phase arrives',async t=>{
 let ready=false;const sent=[];
 const env=mount(t,url=>sent.push(url),{isInteractionReady:()=>ready});
 const {message}=env.form.elements,button=env.form.querySelector('button[type="submit"]');
 message.value='老师也需要发帖。';env.handle.setEngineeringEvents([]);
 assert.equal(button.disabled,true);assert.equal(await env.handle.submit({text:message.value}),false);
 ready=true;env.handle.setEngineeringEvents([]);
 assert.equal(button.disabled,false);assert.equal(message.value,'老师也需要发帖。');assert.deepEqual(sent,[]);
});
