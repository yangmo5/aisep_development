// 模板维护：对 59 个软件工程模板做工作副本编辑、发布、历史与恢复。
// 只有 adopt 更新共享原文与登记表。正式 pack/release 独立发布。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

import {createTemplateStore} from './dsl/template-store.mjs';

const ID = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const now = () => new Date().toISOString();

function nextPatch(version) {
  const match = VERSION.exec(String(version || ''));
  if (!match) return '0.1.0';
  return match[1] + '.' + match[2] + '.' + (Number(match[3]) + 1);
}

function overlayPath(dataRoot, id) {
  return path.join(dataRoot, 'template-drafts', id + '.json');
}

export function readPublishedTemplateOverlay(dataRoot, id) {
  try {
    const value = JSON.parse(fs.readFileSync(overlayPath(dataRoot, id), 'utf8'));
    if (value?.status === 'published' && typeof value.content === 'string') return value;
    // Editing the next draft must not withdraw the last published knowledge.
    // A released overlay is owned by the registered source instead.
    if (value?.status === 'draft') {
      const prior = value.history?.at(-1);
      if (typeof prior?.content === 'string') return {...prior, id, status:'published'};
    }
    return null;
  } catch { return null; }
}

function readOverlay(dataRoot, id) {
  try {
    return JSON.parse(fs.readFileSync(overlayPath(dataRoot, id), 'utf8'));
  } catch { return null; }
}

function writeOverlay(dataRoot, id, value) {
  const file = overlayPath(dataRoot, id);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = file + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}

function titleOf(content, fallback) {
  const heading = /^#\s+(.+)$/m.exec(String(content || ''));
  return heading ? heading[1].trim() : fallback;
}

function categoryOf(content) {
  return /^- Category: (.+)$/m.exec(String(content || ''))?.[1]?.trim() || '';
}

function headings(content) {
  return String(content || '').split(/\r?\n/).filter(line => /^#{2,6}\s+/.test(line)).length;
}

export function createTemplateMaintenance({dataRoot, templateStore = createTemplateStore()}) {
  const state = () => {
    const registry = templateStore.readRegistry();
    return registry.templates.map(asset => {
      const file = path.join(templateStore.root, asset.path);
      const working = fs.readFileSync(file, 'utf8');
      const workingHash = hash(working);
      const overlay = readOverlay(dataRoot, asset.id);
      return {asset, file, working, workingHash, overlay};
    });
  };

  function list() {
    return state().map(({asset, working, workingHash, overlay}) => {
      const effective = overlay && overlay.status !== 'released' ? overlay : null;
      const content = effective?.content || working;
      return {
        id: asset.id,
        title: overlay?.title || asset.title,
        category: categoryOf(content),
        path: asset.path,
        clauses: headings(content),
        sourceHash: workingHash,
        registeredHash: asset.sourceHash,
        sourceChanged: effective ? true : workingHash !== asset.sourceHash,
        managed: Boolean(overlay),
        version: overlay?.version || '',
        status: overlay?.status || 'registered',
        updatedAt: overlay?.updatedAt || '',
      };
    });
  }

  function detail(id) {
    const item = state().find(entry => entry.asset.id === id);
    if (!item) return null;
    const {asset, working, workingHash, overlay} = item;
    const effective = overlay && overlay.status !== 'released' ? overlay : null;
    const content = effective?.content || working;
    return {
      id: asset.id,
      title: overlay?.title || asset.title,
      category: categoryOf(content),
      path: asset.path,
      content,
      working,
      workingHash,
      registeredHash: asset.sourceHash,
      sourceChanged: effective ? true : workingHash !== asset.sourceHash,
      managed: Boolean(overlay),
      version: overlay?.version || '',
      status: overlay?.status || 'registered',
      author: overlay?.author || '',
      note: overlay?.note || '',
      updatedAt: overlay?.updatedAt || '',
      history: Array.isArray(overlay?.history) ? overlay.history : [],
    };
  }

  function save(id, input = {}) {
    if (!ID.test(id)) throw new Error("Invalid template ID.");
    const item = state().find(entry => entry.asset.id === id);
    if (!item) throw new Error("The template does not exist.");
    const content = String(input.content ?? '');
    if (content.length < 200 || content.length > 200000) throw new Error("Template content must contain 200–200000 characters.");
    const title = String(input.title || titleOf(content, item.asset.title)).trim();
    if (!title || title.length > 160) throw new Error("A template title is required.");
    const version = String(input.version || item.overlay?.version || '0.1.0').trim();
    if (!VERSION.test(version)) throw new Error("The version must use x.y.z format.");
    const background = item.overlay ? {
      history: item.overlay.history || [],
      createdAt: item.overlay.createdAt || now(),
      author: input.author || item.overlay.author || '',
      note: input.note || '',
    } : {history: [], createdAt: now(), author: input.author || '', note: input.note || ''};
    const value = {
      id,
      title,
      version,
      status: 'draft',
      content,
      contentHash: hash(content),
      baseHash: item.overlay?.status === 'released' ? item.asset.sourceHash : item.overlay?.baseHash ?? item.asset.sourceHash,
      author: background.author,
      note: background.note,
      createdAt: background.createdAt,
      updatedAt: now(),
      history: background.history,
    };
    writeOverlay(dataRoot, id, value);
    return detail(id);
  }

  function publish(id, meta = {}) {
    const overlay = readOverlay(dataRoot, id);
    if (!overlay) throw new Error("Save the template working copy first.");
    const publishedAt = now();
    const author = String(meta.author || overlay.author || 'workspace').slice(0, 80);
    const note = String(meta.note ?? overlay.note ?? '').slice(0, 500);
    const snapshot = {version: overlay.version, title: overlay.title, content: overlay.content, contentHash: overlay.contentHash, publishedAt, author, note};
    const history = Array.isArray(overlay.history) ? overlay.history.slice() : [];
    const index = history.findIndex(item => item.version === snapshot.version);
    if (index >= 0) {
      const previous = history[index];
      if (previous.contentHash !== snapshot.contentHash || previous.title !== snapshot.title || index !== history.length - 1) {
        throw new Error('该版本已发布，请使用新版本号。 Use a new version for changed content.');
      }
      // An identical retry must neither replace the receipt nor append a second one.
      writeOverlay(dataRoot, id, {...overlay,...previous,status:'published',history});
      return detail(id);
    }
    if(history.length&&overlay.version.localeCompare(history.at(-1).version,'en',{numeric:true})<=0)
      throw new Error('请递增发布版本号。 Use a newer version.');
    history.push(snapshot);
    const value = {...overlay, status: 'published', author, note, publishedAt, updatedAt: publishedAt, history};
    writeOverlay(dataRoot, id, value);
    return detail(id);
  }

  function restore(id, version) {
    const overlay = readOverlay(dataRoot, id);
    if (!overlay) throw new Error("There is no working copy to restore.");
    const snapshot = (overlay.history || []).find(item => item.version === version);
    if (!snapshot) throw new Error("The historical version was not found.");
    const value = {
      ...overlay,
      version: nextPatch(overlay.history.at(-1).version),
      baseHash:overlay.status==='released'?overlay.sourceHash:overlay.baseHash,
      title: snapshot.title,
      content: snapshot.content,
      contentHash: snapshot.contentHash,
      status: 'draft',
      updatedAt: now(),
      history: overlay.history,
    };
    writeOverlay(dataRoot, id, value);
    return detail(id);
  }

  function adopt(id, meta = {}) {
    const overlay = readOverlay(dataRoot, id);
    if (!overlay || overlay.status !== 'published') throw new Error("Publish the working copy before adopting it.");
    const asset = templateStore.readRegistry().templates.find(item => item.id === id);
    if (!asset) throw new Error("The template does not exist.");
    const file = path.join(templateStore.root, asset.path);
    const previous = fs.readFileSync(file, 'utf8');
    if (hash(previous) !== asset.sourceHash || (overlay.baseHash && overlay.baseHash !== asset.sourceHash)) {
      throw new Error('共享模板已更新，请重新核对。 The registered source changed.');
    }
    const adoptedAt = now();
    const author = String(meta.author || overlay.author || 'workspace').slice(0, 80);
    const note = String(meta.note ?? overlay.note ?? '').slice(0, 500);
    const sourceHash = hash(overlay.content);

    const tempFile = file + '.tmp-' + process.pid;
    fs.writeFileSync(tempFile, overlay.content, 'utf8');
    fs.renameSync(tempFile, file);

    const registryFile = path.join(templateStore.root, 'registry.json');
    const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    registry.templates = registry.templates.map(item => item.id === id
      ? {...item, title: overlay.title, sourceHash}
      : item);
    const tempRegistry = registryFile + '.tmp-' + process.pid;
    fs.writeFileSync(tempRegistry, JSON.stringify(registry, null, 2) + '\n', 'utf8');
    fs.renameSync(tempRegistry, registryFile);

    const auditDir = path.join(dataRoot, 'template-releases', id);
    fs.mkdirSync(auditDir, {recursive: true});
    const auditFile = path.join(auditDir, overlay.version + '.json');
    const audit = {
      schema: 'aisep-template-adoption/1',
      id,
      version: overlay.version,
      title: overlay.title,
      path: asset.path,
      previousSourceHash: hash(previous),
      sourceHash,
      author,
      note,
      adoptedAt,
      content: overlay.content,
    };
    const tempAudit = auditFile + '.tmp-' + process.pid;
    fs.writeFileSync(tempAudit, JSON.stringify(audit, null, 2) + '\n', 'utf8');
    fs.renameSync(tempAudit, auditFile);

    const value = {...overlay, status: 'released', author, note, releasedAt: adoptedAt, sourceHash, updatedAt: adoptedAt};
    writeOverlay(dataRoot, id, value);
    return detail(id);
  }

  return {list, detail, save, publish, restore, adopt};
}
