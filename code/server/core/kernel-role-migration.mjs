import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { netPreview } from './kernel-preview.mjs';

const fail = code => { throw Object.assign(new Error(code), {code}); };
const quote = id => `"${id}"`;
const sql = value => typeof value === 'boolean' ? Number(value) : value;
const unknown = Symbol('unknown');
const scalar = value => value === null || ['string','boolean','number'].includes(typeof value);

// Evaluate only what is certain with the migrated field fixed. Unrecognised
// expressions remain unknown, never evidence that an old row is unreachable.
function fixed(expr, field, value) {
  if (!Array.isArray(expr)) return expr;
  const [op,...args]=expr;
  if (op==='row') return args.length===1 && args[0]===field ? value : unknown;
  if (op==='eq' || op==='ne') {
    if (args.length!==2) return unknown;
    const [a,b]=args.map(part=>fixed(part,field,value));
    return a===unknown || b===unknown ? unknown : op==='eq' ? a===b : a!==b;
  }
  if (op==='not' && args.length===1) {
    const v=fixed(args[0],field,value);
    return typeof v==='boolean' ? !v : unknown;
  }
  if ((op==='and' || op==='or') && args.length) {
    const parts=args.map(part=>fixed(part,field,value));
    if (op==='and' && parts.includes(false)) return false;
    if (op==='or' && parts.includes(true)) return true;
    return parts.every(part=>typeof part==='boolean') ? op==='and' : unknown;
  }
  return unknown;
}

const touchedFields=expr=>!Array.isArray(expr) ? [] : expr[0]==='row' ? [expr[1]] : expr.slice(1).flatMap(touchedFields);

// Establish a small, conservative discriminator: every inserted row has a
// different constant, no write can create the old value, and a row with the
// old value cannot have that field updated. Other expressions are unknown.
function partition(contract, entity, field, oldValue) {
  const creation=[], updates=[];
  let separated=true;
  for (const command of contract.commands) {
    if (command.impl && command.modifies?.some(key=>key.startsWith(`${entity}.`))) separated=false;
    let earlierChanged=false;
    for (const effect of command.effects ?? []) {
      if (effect.entity!==entity || !['insert','update'].includes(effect.op)) continue;
      const has=Object.hasOwn(effect.set ?? {},field.id);
      if (effect.op==='update' && !has) continue;
      // An earlier inserted row can become the target of an update selected
      // against a different row in the same multi-effect command.
      if (effect.op==='update' && earlierChanged) separated=false;
      const value=has ? effect.set[field.id] : field.default ?? null;
      const constant=scalar(value) && (value===null || field.type==='boolean' && typeof value==='boolean' ||
        field.type==='enum' && field.values.includes(value));
      if (effect.op==='insert') creation.push({command:command.id,...(constant && {value})});
      else updates.push({command:command.id,...(constant && {value})});
      if (!constant || isDeepStrictEqual(value,oldValue)) separated=false;
      if (effect.op==='update' && (earlierChanged || effect.id !== undefined || command.target?.entity!==entity ||
          fixed(command.guard,field.id,oldValue)!==false)) separated=false;
      if (has && !isDeepStrictEqual(value,['row',field.id])) earlierChanged=true;
    }
  }
  if (!creation.length) separated=false;
  return {creation,updates,separated};
}

function readObservations(previous, candidate, beforeFile, afterFile, identities, externDir, now) {
  const observations=[];
  using db=new DatabaseSync(beforeFile,{readOnly:true,timeout:5000});
  const ownChecks=new Map(previous.contract.entities.map(entity=>[entity.id,
    db.prepare(`SELECT 1 FROM ${quote(entity.id)} WHERE _id=? AND _createdBy=?`)]));
  using before=openKernel(previous.contract,{filename:beforeFile,externDir:externDir(previous),readOnly:true,inspect:true,now});
  using after=openKernel(candidate.contract,{filename:afterFile,externDir:externDir(candidate),readOnly:true,inspect:true,now});
  const visible=(kernel,definition,identity)=>{
    if (!definition || definition.input?.length || !definition.fields.includes('_id')) return {status:'unmeasured'};
    const result=kernel.query(definition.id,identity,{});
    return result.status==='ok' ? {status:'ok',ids:result.rows.map(row=>row._id)} : result;
  };
  for (const identity of Object.values(identities(previous))) for (const query of previous.contract.queries) {
    const old=visible(before,query,identity);
    if (old.status!=='ok' && !(old.status==='denied' && old.code==='ROLE')) continue;
    const next=candidate.contract.queries.find(item=>item.id===query.id && item.entity===query.entity);
    const later=visible(after,next,identity);
    if (later.status==='unmeasured' || later.status==='error') {
      observations.push({role:identity.roles[0],entity:query.entity,query:query.id,before:old.ids?.length ?? 0,
        ...(old.status==='denied' && {beforeStatus:'denied',beforeCode:old.code}),after:'unmeasured'});
      continue;
    }
    const beforeIds=new Set(old.ids ?? []), afterIds=new Set(later.ids ?? []);
    const own=[...beforeIds].filter(id=>ownChecks.get(query.entity).get(id,identity.id)).length;
    observations.push({role:identity.roles[0],entity:query.entity,query:query.id,
      before:beforeIds.size,beforeOwn:own,beforeOther:beforeIds.size-own,after:afterIds.size,
      ...(old.status==='denied' && {beforeStatus:'denied',beforeCode:old.code}),
      ...(later.status==='denied' && {afterStatus:'denied',afterCode:later.code}),
      retained:[...beforeIds].filter(id=>afterIds.has(id)).length,
      lost:[...beforeIds].filter(id=>!afterIds.has(id)).length,
      gained:[...afterIds].filter(id=>!beforeIds.has(id)).length});
  }
  return observations;
}

// Internal only. It uses the same preview and transfer operation as the actual
// Studio preview; no endpoint, external executor, or source-row values are
// exposed. Keep both revision watchers until the consuming preview is opened.
export function probeRoleMigration({current,previous,candidate,predecessor,previewFiles,filename,actors,externDir,
  preserveRows, now = new Date().toISOString()}) {
  if ([previous,candidate].some(spec=>Object.keys(spec.extern ?? {}).length ||
      [...spec.contract.commands,...spec.contract.queries].some(rule=>rule.impl))) fail('MIGRATION_PREVIEW_UNSUPPORTED');
  const source=predecessor?.change.filename ?? filename;
  const copy=join(dirname(filename),`.role-migration-${randomUUID()}.sqlite`);
  const watch=new DatabaseSync(source,{readOnly:true,timeout:5000});
  const revision=()=>watch.prepare('PRAGMA data_version').get().data_version;
  const stamp=revision();
  let preview,closed=false;
  const close=()=>{
    if (closed) return;
    closed=true;
    try { preview?.change.discard(); } finally { watch.close(); rmSync(copy,{force:true}); }
  };
  const assertCurrent=()=>{
    if (closed || revision()!==stamp || !preview?.change.isCurrent() ||
        predecessor && !predecessor.change.isCurrent()) fail('STALE_BASE');
  };
  try {
    watch.prepare('VACUUM INTO ?').run(copy);
    const net=netPreview(current,candidate);
    preview=previewFiles.open(current,{...net,base:current.number,now,preserveRows,
      ...(predecessor?.entry.baseStamp && {baseStamp:predecessor.entry.baseStamp})},
    {predecessor,allowNoChange:!!predecessor});
    if (preview.entry.trialConflict || preview.change.layoutChanged && !preserveRows) fail('MIGRATION_PREVIEW_UNAVAILABLE');
    assertCurrent();
    const entities=[];
    {
      using before=new DatabaseSync(copy,{readOnly:true,timeout:5000});
      using after=new DatabaseSync(preview.change.filename,{readOnly:true,timeout:5000});
      for (const old of previous.contract.entities) {
        const next=candidate.contract.entities.find(item=>item.id===old.id);
        if (!next) continue;
        const records=before.prepare(`SELECT count(*) AS n FROM ${quote(old.id)}`).get().n;
        const carried=after.prepare(`SELECT count(*) AS n FROM ${quote(next.id)}`).get().n;
        if (records!==carried) fail('MIGRATION_PREVIEW_UNAVAILABLE');
        const fields=[];
        for (const field of next.fields.filter(item=>!old.fields.some(prior=>prior.id===item.id) &&
            ['enum','boolean'].includes(item.type))) {
          const value=field.default ?? null;
          if (!scalar(value)) continue;
          const verifiedRows=after.prepare(`SELECT count(*) AS n FROM ${quote(next.id)} WHERE ${quote(field.id)} IS ?`).get(sql(value)).n;
          if (verifiedRows!==records) continue;
          const provenance=partition(candidate.contract,next.id,field,value);
          // A predecessor may already have changed the field that a later
          // migration used as its own boundary. Only retain a partition when
          // intervening writes cannot change a newly introduced predicate.
          if (predecessor) for (const query of candidate.contract.queries.filter(q=>q.entity===next.id &&
              touchedFields(q.where).includes(field.id))) {
            const prior=previous.contract.queries.find(q=>q.id===query.id && q.entity===query.entity);
            if (!prior) continue;
            const basisFields=new Set(touchedFields(prior.where));
            if (candidate.contract.commands.some(command=>command.modifies?.some(key=>
              key.startsWith(`${next.id}.`) && basisFields.has(key.slice(next.id.length+1))))) provenance.separated=false;
          }
          fields.push({field:field.id,migrated:{value,source:'added-field-default',verifiedRows},...provenance});
        }
        if (fields.length) entities.push({entity:old.id,records,fields});
      }
    }
    const observations=readObservations(previous,candidate,copy,preview.change.filename,actors,externDir,now);
    assertCurrent();
    const facts={method:'isolated-layout-transfer',entities,
      baselineVisibility:observations.filter(item=>!item.beforeStatus)
        .map(({role,entity,query,before,beforeOwn,beforeOther})=>({role,entity,query,visible:before,
          ...(beforeOwn!==undefined && {own:beforeOwn,other:beforeOther})}))};
    return {facts,observations,filename:preview.change.filename,baseStamp:preview.change.baseStamp,now,assertCurrent,close};
  } catch (error) { close(); throw error; }
}
