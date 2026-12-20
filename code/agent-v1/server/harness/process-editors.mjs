import {createHandoffView} from '../../ui/studio/handoff-view.js';
// Portable editors operate solely on declared query results and single atomic
// commands. A batch-only control needs a matching transaction route first.
import {createViewRuntime} from '../../ui/studio/prototype-view-host.js';
import {flowSource,flowStyles} from './flow-application.mjs';
import {readFileSync} from 'node:fs';
import {createCustodyView,custodyAlert,custodyConflict,custodyOrder} from '../../ui/studio/custody-view.js';
import {createCycleView} from '../../ui/studio/cycle-view.js';
import {createReviewView} from '../../ui/studio/review-view.js';
import {createNestingView,previewPlacement} from '../../ui/studio/nesting-view.js';

import {worksheetFormula,worksheetRates} from '../../ui/studio/trial-guide.js';

// Only embed the same local ES modules that Studio serves. The application
// needs no Studio routes and never evaluates a formula as JavaScript.
export function worksheetSource(exports){
  const core=readFileSync(new URL('../requirements/space/worksheet.mjs',import.meta.url),'utf8').replace(/^export function /gm,'function ');
  return `const {${exports}}=(()=>{\n${core}\nreturn {${exports}};\n})();`;
}
import {deskControls} from '../../ui/studio/desk-controls.js';
import {inventory} from '../requirements/space/transfer.mjs';
import {businessDay} from '../requirements/space/orders.mjs';

function editorBody(file,name){
  const source=readFileSync(new URL('../../ui/studio/'+file+'-view.js',import.meta.url),'utf8');
  const editor=source.slice(source.indexOf('export function '+name+'(')).replace(/^export /,'');
  if(!editor.startsWith('function '+name+'('))throw Error('Missing '+name);
  return editor;
}
const bindings=new Map();
function register(kinds,file,editor,...helpers){
  const binding={file,editor,helpers};
  for(const kind of kinds)bindings.set(kind,binding);
}
register(['handoff'],'handoff',createHandoffView);
register(['custody'],'custody',createCustodyView,custodyAlert,custodyConflict,custodyOrder);
register(['claim','observations'],'cycle',createCycleView);
register(['editions','blindScore'],'review',createReviewView);
register(['nest'],'nesting',createNestingView,previewPlacement);
export const portableKind=kind=>['pulse','worksheet','reviewForm','transfer','register','flow'].includes(kind)||bindings.has(kind);
export function editorSource(kind){
  if(kind==='flow')return flowSource();
  if(kind==='pulse'){
    const parts=['shared/pulse','shared/project-view','studio/pulse-clock','studio/pulse-view'].map(file=>
      readFileSync(new URL('../../ui/'+file+'.js',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,''));
    return [`const createBusinessEditor=(()=>{\n${createViewRuntime}\nconst {createPrototypeViewHost}=createViewRuntime();\n${parts.join('\n')}\nreturn createPulseView;\n})();`];
  }
  if(kind==='register'){
    const logic=readFileSync(new URL('../requirements/space/register.mjs',import.meta.url),'utf8')
      .replace(/^import .*$/gm,'').replace(/^export /gm,'');
    const editor=readFileSync(new URL('../../ui/studio/register-view.js',import.meta.url),'utf8')
      .replace(/^import .*$/gm,'').replace(/^export /gm,'');
    return [deskControls,businessDay,worksheetSource('rowExpression'),
      `const createBusinessEditor=(()=>{\n${logic}\nconst text=registerText;\n${editor}\nreturn createRegisterView;\n})();`];
  }
  if(kind==='transfer')return [deskControls,inventory,editorBody('transfer','createTransferView'),'const createBusinessEditor=createTransferView;'];
  if(kind==='reviewForm')return [deskControls,businessDay,editorBody('review-form','createReviewFormView'),'const createBusinessEditor=createReviewFormView;'];
  if(kind==='worksheet'){
    const editor=editorBody('worksheet','createWorksheetView');
    return [worksheetSource('worksheet,inputUnits,renderNumber,scaleInputs,sheetOrder'),worksheetFormula,worksheetRates,editor,'const createBusinessEditor=createWorksheetView;'];
  }
  const {editor,helpers}=bindings.get(kind);
  return [...helpers,editor,'const createBusinessEditor='+editor.name+';'];
}
export function editorStyles(kind){
  const file=kind==='flow'?'flow':kind==='transfer'?'transfer':['register','reviewForm'].includes(kind)?'custody':['worksheet','pulse'].includes(kind)?kind:bindings.get(kind).file;
  const common=kind==='flow'?flowStyles:kind==='transfer'?readFileSync(new URL('../../ui/studio/custody-view.css',import.meta.url),'utf8'):'';
  return common+readFileSync(new URL('../../ui/studio/'+file+'-view.css',import.meta.url),'utf8')+`
#lists .business-surface{--se-text:var(--ink);--se-text-muted:var(--muted);--se-border:var(--line);--se-surface:white;max-width:1120px;margin:auto}
#lists .business-surface .btn.ghost:not([aria-pressed=true]){background:transparent;color:var(--ink);border:1px solid var(--line)}
#lists .business-surface .btn.ghost:hover{background:#eef6f3;color:var(--ink)}#lists .business-surface label{margin:0}
#lists .business-surface .sv-tabs .btn.ghost{border:0;background:none;color:#17664e}#lists .business-surface .sv-tabs .btn[aria-pressed=true]{border-bottom:2px solid #17664e}
#lists .business-surface .sv-tile{background:white;color:var(--ink)}#lists .business-surface .sv-tile[aria-pressed=true]{background:#eef8f3;border-color:#4e9580}
#lists .business-surface .sv-card,#lists .business-surface .sv-section{padding:18px 22px}
#lists .business-surface .sv-field:has([type=datetime-local]){grid-column:span 2}`;
}
