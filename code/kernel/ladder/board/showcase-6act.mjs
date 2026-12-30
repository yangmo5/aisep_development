import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { beginKernelRun, readKernelRuns } from '../../../server/core/kernel-orchestration.mjs';
import { createKernelTrial } from '../../../server/core/kernel-trial.mjs';
import { configureTrialBackend } from '../../../server/core/trial-backend-storage.mjs';
import { Store } from '../../../server/store.mjs';
import { exportApplication } from '../../export/index.mjs';
import { previewChange, startTrial, version } from '../../gen/change.mjs';
import { includeVisualFoundation } from '../../gen/visual-foundation.mjs';
import { replay, testContract } from '../../runtime/replay.mjs';
import { openKernel } from '../../runtime/runtime.mjs';
import { digest } from '../../runtime/storage.mjs';

const NOW = '2026-12-24T01:00:00.000Z';
const actor = (id, role) => ({ id, roles: [role] });
const u1 = actor('user-1', 'user');
const u2 = actor('user-2', 'user');
const s1 = actor('student-1', 'student');
const s2 = actor('student-2', 'student');
const t1 = actor('teacher-1', 'teacher');
const out1 = actor('outsider-1', 'outsider');

const LABELS = {
  roles: { user: '访客成员', student: '学生', teacher: '老师', outsider: '班外人员' },
  entities: { message: '留言', messageEdit: '留言修订' },
  fields: {
    'message.body': '正文',
    'message.status': '审核状态',
    'message.pendingBody': '待审新正文',
    'messageEdit.messageId': '原留言编号',
    'messageEdit.newBody': '新正文',
    'messageEdit.status': '审核状态',
  },
  inputs: {
    'postMessage.body': '留言正文',
    'deleteMessage.messageId': '留言编号',
    'approveMessage.messageId': '留言编号',
    'requestEdit.messageId': '留言编号',
    'requestEdit.newBody': '新正文',
    'approveEdit.messageId': '留言编号',
  },
  commands: {
    postMessage: '发布留言',
    deleteMessage: '删除留言',
    approveMessage: '审核通过',
    requestEdit: '提交修订',
    approveEdit: '通过修订',
  },
  queries: {
    listMessages: '查看留言',
    listPendingEdits: '待审修订',
  },
  values: {
    'message.status.pending': '待审核',
    'message.status.approved': '已公开',
    'messageEdit.status.pending': '待审修订',
    'messageEdit.status.approved': '已替换',
  },
};

const AI_DEFAULTS_V1 = [{
  id: 'default-content-limit',
  label: '非空与 500 字上限',
  summary: '默认阻止空正文提交，并限制单条留言不超过 500 字（可随时关闭）。',
  ruleRefs: ['commands.postMessage'],
  reversible: true,
  active: true,
}];

function boardHtml({ title, subtitle, theme = 'clean-slate', supportsEdit = false, newestFirst = false }) {
  const raw = `<!doctype html>
<html lang="zh-CN" data-aisep-theme="${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg,#f6f7f9);color:var(--ink,#0f172a);font:14px/1.55 "Inter",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums lining-nums}
.aisep-appbar{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);border-bottom:1px solid rgba(15,23,42,.08)}
.appbar-inner{max-width:960px;width:100%;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px 16px;flex-wrap:wrap}
.brand-group{display:flex;align-items:center;gap:10px;min-width:0}
.brand-mark{inline-size:28px;block-size:28px;border-radius:8px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#2563eb 0%,#4f46e5 100%);color:#fff;box-shadow:0 1px 2px rgba(37,99,235,.28),inset 0 1px 0 rgba(255,255,255,.28)}
.brand-text{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.brand-text h1{margin:0;font-size:17px;font-weight:650;letter-spacing:-.02em;color:#0f172a;line-height:1.25}
.summary-chip{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:999px;background:rgba(15,23,42,.045);color:#475569;font-size:11.5px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums}
.sub-line{font-size:12px;color:#64748b;line-height:1.3}
.shell{max-width:960px;margin:0 auto;padding:18px clamp(16px,3vw,24px) 52px;display:grid;gap:16px}
.composer{background:#fff;border:1px solid rgba(15,23,42,.09);border-radius:10px;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.03);transition:border-color 140ms ease,box-shadow 140ms ease}
.composer:focus-within{border-color:rgba(37,99,235,.55);box-shadow:0 0 0 3px rgba(37,99,235,.10),0 1px 2px rgba(15,23,42,.04)}
.composer-body{padding:12px 14px 8px}
.composer-body input[type="text"]{width:100%;height:34px;padding:0 2px;border:0;outline:none;background:transparent;font:inherit;font-size:14px;color:#0f172a;line-height:1.5}
.composer-body input[type="text"]::placeholder{color:#94a3b8}
.composer-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border-top:1px solid rgba(15,23,42,.055);background:#fafbfc}
.composer-hint{display:flex;align-items:center;gap:10px;font-size:12px;color:#64748b;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.composer-actions{display:flex;align-items:center;gap:10px;flex-shrink:0}
.char-count{font-size:12px;color:#94a3b8;font-variant-numeric:tabular-nums;white-space:nowrap}
.char-count.warn{color:#b45309;font-weight:550}
.char-count.over{color:#b91c1c;font-weight:600}
.feedback-slot{margin-top:0}
.feedback-slot .aisep-banner:empty{display:none}
.panel{background:#fff;border:1px solid rgba(15,23,42,.08);border-radius:10px;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.03)}
.panel-edit{border-left:3px solid #d97706}
.panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 18px;border-bottom:1px solid rgba(15,23,42,.06);background:#fafbfc}
.panel-head-left{display:flex;align-items:center;gap:8px;min-width:0}
.panel-head h2{margin:0;font-size:13px;font-weight:600;color:#0f172a;letter-spacing:-.01em}
.panel-head-note{font-size:12px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.amber-dot{inline-size:7px;block-size:7px;border-radius:999px;background:#d97706;flex-shrink:0;box-shadow:0 0 0 3px rgba(217,119,6,.16)}
.count-meta{font-size:12px;color:#64748b;font-variant-numeric:tabular-nums;white-space:nowrap;flex-shrink:0}
.msg-row{display:flex;align-items:flex-start;gap:12px;padding:14px 18px;border-bottom:1px solid rgba(15,23,42,.06);transition:background-color 120ms ease}
.msg-row:last-child{border-bottom:0}
.msg-row:hover{background:#fafbfd}
.msg-main{flex:1;min-width:0;display:grid;gap:6px}
.msg-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.msg-who{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.author-name{font-size:13px;font-weight:600;color:#0f172a;line-height:1.3}
.sep-dot{color:#cbd5e1;font-size:11px;line-height:1}
.record-id{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace;font-size:11.5px;color:#64748b;font-variant-numeric:tabular-nums}
.msg-body{font-size:14px;color:#0f172a;line-height:1.62;word-break:break-word;margin:0}
.msg-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:2px;flex-wrap:wrap}
.msg-actions{display:flex;align-items:center;gap:4px;margin-left:auto;flex-wrap:wrap}
.edit-row{display:grid;gap:10px;padding:14px 18px;border-bottom:1px solid rgba(15,23,42,.06);background:#fffdf9}
.edit-row:last-child{border-bottom:0}
.edit-row:hover{background:#fffaf0}
.edit-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.edit-who{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
.diff-tag{display:inline-flex;align-items:center;justify-content:center;inline-size:16px;block-size:16px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:700;line-height:1}
.aisep-diff-col.old .diff-tag{background:rgba(185,28,28,.12);color:#991b1b}
.aisep-diff-col.new .diff-tag{background:rgba(21,128,61,.14);color:#166534}
.inline-edit{display:flex;align-items:center;gap:8px;margin-top:4px;padding:8px 10px;border-radius:8px;background:#f8fafc;border:1px solid rgba(15,23,42,.08);flex-wrap:wrap}
.inline-edit input[type="text"]{flex:1 1 220px;min-width:0;height:32px;padding:0 10px;border:1px solid rgba(15,23,42,.14);border-radius:6px;background:#fff;font:inherit;font-size:13.5px;color:#0f172a;transition:border-color 140ms ease,box-shadow 140ms ease}
.inline-edit input[type="text"]:focus{outline:none;border-color:var(--aisep-accent,#2563eb);box-shadow:0 0 0 3px rgba(37,99,235,.12)}
.aisep-btn .btn-ico{flex-shrink:0;opacity:.85}
.aisep-btn-approve{color:#15803d;border-color:rgba(21,128,61,.22);background:#f0fdf4}
.aisep-btn-approve:hover:not(:disabled){background:#dcfce7;border-color:rgba(21,128,61,.35);color:#166534}
.aisep-btn-approve-solid{background:#16a34a;border-color:#16a34a;color:#fff;box-shadow:0 1px 2px rgba(22,163,74,.22),inset 0 1px 0 rgba(255,255,255,.16)}
.aisep-btn-approve-solid:hover:not(:disabled){background:#15803d;border-color:#15803d}
.aisep-pill.approved{color:#15803d;background:#ecfdf5}
.aisep-pill.pending{color:#b45309;background:#fffbeb}
.empty-state{padding:36px 20px;text-align:center;color:#64748b;font-size:13.5px;display:grid;gap:6px;justify-items:center}
.empty-state svg{color:#cbd5e1}
@media (max-width:640px){
  .shell{padding:14px 12px 44px}
  .msg-row{padding:12px 14px;gap:10px}
  .edit-row{padding:12px 14px}
  .panel-head{padding:10px 14px}
  .panel-head-note,.composer-hint{display:none}
  .aisep-tabs{width:100%;justify-content:space-between}
  .aisep-tabs > button{flex:1}
}
</style>
</head>
<body>
<header class="aisep-appbar">
  <div class="appbar-inner">
    <div class="brand-group">
      <div class="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      </div>
      <div class="brand-text">
        <h1>${title}</h1>
        <span class="summary-chip" id="summaryChip">${subtitle}</span>
      </div>
    </div>
    <div class="aisep-tabs filters" role="tablist" aria-label="筛选留言">
      <button type="button" class="active" role="tab" aria-selected="true" data-filter="all">全部 <span class="aisep-tabs-count" id="tabCountAll">0</span></button>
      <button type="button" role="tab" aria-selected="false" data-filter="approved">已公开 <span class="aisep-tabs-count" id="tabCountApproved">0</span></button>
      <button type="button" role="tab" aria-selected="false" data-filter="pending">待审核 <span class="aisep-tabs-count" id="tabCountPending">0</span></button>
    </div>
  </div>
</header>
<main class="shell">
  <form class="composer" id="postForm" data-aisep-command="postMessage">
    <div class="composer-body">
      <input type="text" name="body" data-aisep-input="body" placeholder="写下想发给全班的留言或通知…" autocomplete="off">
    </div>
    <div class="composer-foot">
      <span class="composer-hint">${subtitle} · 按 Enter 快捷发布</span>
      <div class="composer-actions">
        <span class="char-count" id="charCount">0 / 500</span>
        <button type="submit" class="aisep-btn aisep-btn-primary">
          <svg class="btn-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          发布留言
        </button>
      </div>
    </div>
  </form>
  <div class="feedback-slot">
    <p id="feedback" class="aisep-banner" role="status" aria-live="polite"></p>
  </div>
  ${supportsEdit ? '<section class="panel panel-edit" id="editPanel" hidden><div class="panel-head"><div class="panel-head-left"><span class="amber-dot" aria-hidden="true"></span><h2>待审修订</h2><span class="panel-head-note">旧正文持续展示，通过后按原编号替换</span></div><span class="count-meta" id="editCount">0 条</span></div><div class="aisep-feed" id="editList" data-aisep-query="listPendingEdits"></div></section>' : ''}
  <section class="panel">
    <div class="panel-head">
      <div class="panel-head-left">
        <h2>留言列表</h2>
        <span class="panel-head-note">${newestFirst ? '最新置顶' : '按编号升序'}</span>
      </div>
      <span class="count-meta" id="listCount">0 条</span>
    </div>
    <div class="aisep-feed" id="messageList" data-aisep-query="listMessages"></div>
  </section>
</main>
<script>
const form = document.getElementById('postForm');
const bodyInput = form.querySelector('input[name="body"]');
const charCount = document.getElementById('charCount');
const feedback = document.getElementById('feedback');
const summaryChip = document.getElementById('summaryChip');
const tabCountAll = document.getElementById('tabCountAll');
const tabCountApproved = document.getElementById('tabCountApproved');
const tabCountPending = document.getElementById('tabCountPending');
const listEl = document.getElementById('messageList');
const listCount = document.getElementById('listCount');
const editPanel = document.getElementById('editPanel');
const editList = document.getElementById('editList');
const editCount = document.getElementById('editCount');
const newestFirst = ${JSON.stringify(newestFirst)};
const supportsEdit = ${JSON.stringify(supportsEdit)};
const baseSubtitle = ${JSON.stringify(subtitle)};
const AVATAR_TONES = ['indigo', 'blue', 'emerald', 'amber', 'violet', 'teal'];
let caps = { commands: [], queries: [] };
let activeFilter = 'all';
let editingId = null;

function hashText(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}
function avatarTone(authorId) {
  const s = String(authorId || 'member');
  if (s.startsWith('teacher')) return 'indigo';
  if (s.startsWith('outsider')) return 'slate';
  return AVATAR_TONES[hashText(s) % AVATAR_TONES.length];
}
function avatarLabel(authorId) {
  const s = String(authorId || '').trim();
  if (!s) return '成';
  const m = s.match(/^([a-zA-Z])[a-zA-Z]*[-_]?([a-zA-Z0-9]?)$/);
  if (m) return (m[1] + (m[2] || '')).toUpperCase();
  return s.slice(0, 2);
}
function createAvatar(authorId, size) {
  const av = document.createElement('span');
  av.className = 'aisep-avatar';
  av.dataset.tone = avatarTone(authorId);
  if (size) av.dataset.size = size;
  av.textContent = avatarLabel(authorId);
  av.setAttribute('aria-hidden', 'true');
  return av;
}
function updateCharCount() {
  if (!charCount || !bodyInput) return;
  const n = bodyInput.value.length;
  charCount.textContent = n + ' / 500';
  charCount.classList.toggle('over', n > 500);
  charCount.classList.toggle('warn', n > 420 && n <= 500);
}
if (bodyInput) {
  bodyInput.addEventListener('input', updateCharCount);
  updateCharCount();
}
function setFeedback(text, tone) {
  feedback.textContent = text || '';
  if (tone) feedback.dataset.tone = tone;
  else delete feedback.dataset.tone;
}
function formatCommandError(err) {
  const code = (err && (err.code || err.message)) || '';
  if (code === 'GUARD') return '未通过：违反业务条件或内容不能为空。';
  if (code === 'ROLE') return '未通过：当前身份无此操作权限。';
  if (code === 'TYPE') return '未通过：输入格式有误或超出字数上限。';
  if (code === 'TARGET') return '未通过：目标记录不存在或当前不可见。';
  if (code === 'INVARIANT' || code === 'ENSURES') return '未通过：操作会违反已确认的业务约束。';
  return '操作未通过：' + (code || '请稍后重试');
}
function renderEmpty(container, text) {
  container.innerHTML = '<div class="empty-state"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><span></span></div>';
  const span = container.querySelector('span');
  if (span) span.textContent = text;
}
let posting = false;
const capById = id => caps.commands.find(c => c.id === id);
function canAct(cmdId, rowId) {
  const c = capById(cmdId);
  return Boolean(c && (c.ids ? c.ids.includes(rowId) : c.availability !== 'unavailable'));
}
for (const btn of document.querySelectorAll('.filters button')) {
  btn.addEventListener('click', () => {
    activeFilter = btn.dataset.filter;
    for (const item of document.querySelectorAll('.filters button')) {
      const on = item === btn;
      item.classList.toggle('active', on);
      item.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    render();
  });
}
async function render() {
  caps = await aisep.caps();
  form.hidden = !capById('postMessage');
  const res = await aisep.query('listMessages');
  if (res.status !== 'ok') {
    listCount.textContent = '—';
    if (summaryChip) summaryChip.textContent = '仅限本班成员';
    if (tabCountAll) tabCountAll.textContent = '0';
    if (tabCountApproved) tabCountApproved.textContent = '0';
    if (tabCountPending) tabCountPending.textContent = '0';
    renderEmpty(listEl, '当前身份暂无查看权限（需本班成员身份）。');
    if (editPanel) editPanel.hidden = true;
    return;
  }
  let allRows = [...(res.rows || [])];
  if (newestFirst) allRows.sort((a, b) => b._id - a._id);
  const approvedCount = allRows.filter(r => r.status === 'approved').length;
  const pendingCount = allRows.filter(r => r.status === 'pending').length;
  const hasStatus = allRows.some(r => Boolean(r.status));
  if (tabCountAll) tabCountAll.textContent = String(allRows.length);
  if (tabCountApproved) tabCountApproved.textContent = String(hasStatus ? approvedCount : allRows.length);
  if (tabCountPending) tabCountPending.textContent = String(pendingCount);
  if (summaryChip) {
    summaryChip.textContent = hasStatus
      ? (allRows.length + ' 条 · ' + approvedCount + ' 已公开 · ' + pendingCount + ' 待审核')
      : (allRows.length + ' 条 · ' + baseSubtitle);
  }
  const rows = activeFilter === 'all' ? allRows : allRows.filter(r => r.status === activeFilter);
  listCount.textContent = rows.length === allRows.length ? (allRows.length + ' 条') : ('显示 ' + rows.length + ' / ' + allRows.length + ' 条');
  if (!rows.length) {
    renderEmpty(listEl, allRows.length ? '当前筛选下没有留言。' : '还没有留言，发布第一条开始吧。');
  } else {
    listEl.replaceChildren(...rows.map(row => {
      const div = document.createElement('article');
      div.className = 'msg-row';
      div.dataset.aisepEntity = 'message';
      div.dataset.aisepId = String(row._id);
      div.dataset.recordId = String(row._id);
      const mainCol = document.createElement('div');
      mainCol.className = 'msg-main';
      const head = document.createElement('div');
      head.className = 'msg-head';
      const who = document.createElement('div');
      who.className = 'msg-who';
      const author = document.createElement('span');
      author.className = 'author-name';
      author.textContent = row._createdBy || '成员';
      const dot = document.createElement('span');
      dot.className = 'sep-dot';
      dot.textContent = '·';
      dot.setAttribute('aria-hidden', 'true');
      const idTag = document.createElement('span');
      idTag.className = 'record-id';
      idTag.textContent = '#' + row._id;
      who.append(author, dot, idTag);
      head.appendChild(who);
      if (row.status) {
        const pill = document.createElement('span');
        pill.className = 'aisep-pill ' + row.status;
        pill.dataset.tone = row.status === 'approved' ? 'ok' : 'warn';
        pill.textContent = row.status === 'approved' ? '已公开' : '待审核';
        head.appendChild(pill);
      }
      const body = document.createElement('p');
      body.className = 'msg-body';
      body.textContent = row.body;
      mainCol.append(head, body);
      const acts = document.createElement('div');
      acts.className = 'msg-actions';
      if (canAct('approveMessage', row._id)) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'aisep-btn aisep-btn-sm aisep-btn-approve'; btn.textContent = '审核通过';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const r = await aisep.command('approveMessage', { messageId: row._id });
            if (r && r.status === 'ok') setFeedback('已审核通过 #' + row._id + '，全班现已可见。', 'ok');
            else setFeedback(formatCommandError(r), 'error');
            await render();
          } catch (err) {
            setFeedback(formatCommandError(err), 'error');
          } finally {
            btn.disabled = false;
          }
        };
        acts.appendChild(btn);
      }
      if (supportsEdit && canAct('requestEdit', row._id)) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'aisep-btn aisep-btn-sm aisep-btn-ghost';
        btn.textContent = editingId === row._id ? '收起修订' : '修订正文';
        btn.onclick = () => { editingId = editingId === row._id ? null : row._id; render(); };
        acts.appendChild(btn);
      }
      if (canAct('deleteMessage', row._id)) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'aisep-btn aisep-btn-sm aisep-btn-danger'; btn.textContent = '删除';
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            const r = await aisep.command('deleteMessage', { messageId: row._id });
            if (r && r.status === 'ok') setFeedback('已删除 #' + row._id + '。', 'ok');
            else setFeedback(formatCommandError(r), 'error');
            await render();
          } catch (err) {
            setFeedback(formatCommandError(err), 'error');
          } finally {
            btn.disabled = false;
          }
        };
        acts.appendChild(btn);
      }
      if (acts.childElementCount) {
        const foot = document.createElement('div');
        foot.className = 'msg-foot';
        foot.appendChild(acts);
        mainCol.appendChild(foot);
      }
      if (supportsEdit && editingId === row._id) {
        const editForm = document.createElement('form');
        editForm.className = 'inline-edit';
        editForm.dataset.aisepCommand = 'requestEdit';
        const input = document.createElement('input');
        input.type = 'text'; input.name = 'newBody'; input.dataset.aisepInput = 'newBody';
        input.value = row.body; input.placeholder = '输入新正文（老师审核通过后替换）';
        const cancel = document.createElement('button');
        cancel.type = 'button'; cancel.className = 'aisep-btn aisep-btn-sm aisep-btn-ghost'; cancel.textContent = '取消';
        cancel.onclick = () => { editingId = null; render(); };
        const save = document.createElement('button');
        save.type = 'submit'; save.className = 'aisep-btn aisep-btn-sm aisep-btn-primary'; save.textContent = '提交修订审核';
        editForm.append(input, cancel, save);
        let savingEdit = false;
        editForm.onsubmit = async ev => {
          ev.preventDefault();
          if (savingEdit) return;
          if (input.value.trim() === String(row.body || '').trim()) {
            setFeedback('请先修改正文内容后再提交修订审核。', 'warn');
            input.focus();
            return;
          }
          savingEdit = true;
          save.disabled = true;
          try {
            const r = await aisep.command('requestEdit', { messageId: row._id, newBody: input.value });
            if (r && r.status === 'ok') {
              editingId = null;
              setFeedback('修订已提交 #' + row._id + '，审核前继续展示原正文。', 'warn');
              await render();
            } else {
              setFeedback(formatCommandError(r), 'error');
            }
          } catch (err) {
            setFeedback(formatCommandError(err), 'error');
          } finally {
            savingEdit = false;
            save.disabled = false;
          }
        };
        mainCol.appendChild(editForm);
      }
      div.append(createAvatar(row._createdBy), mainCol);
      return div;
    }));
  }
  if (supportsEdit && editPanel && editList) {
    const edits = await aisep.query('listPendingEdits');
    if (edits.status !== 'ok') {
      editPanel.hidden = true;
    } else {
      editPanel.hidden = false;
      const items = edits.rows || [];
      editCount.textContent = items.length + ' 条';
      if (!items.length) {
        renderEmpty(editList, '暂无待审修订。作者提交修订后会在此显示，供作者本人回读和老师审核。');
      } else {
        editList.replaceChildren(...items.map(item => {
          const div = document.createElement('div');
          div.className = 'edit-row';
          div.dataset.aisepEntity = 'message';
          div.dataset.aisepId = String(item._id);
          const head = document.createElement('div');
          head.className = 'edit-head';
          const who = document.createElement('div');
          who.className = 'edit-who';
          who.appendChild(createAvatar(item._createdBy, 'sm'));
          const titleSpan = document.createElement('span');
          titleSpan.className = 'author-name';
          titleSpan.textContent = item._createdBy || '作者';
          const idTag = document.createElement('span');
          idTag.className = 'record-id';
          idTag.textContent = '原留言 #' + item._id;
          const badge = document.createElement('span');
          badge.className = 'aisep-pill pending';
          badge.dataset.tone = 'warn';
          badge.textContent = '待审修订';
          who.append(titleSpan, idTag, badge);
          head.appendChild(who);
          if (canAct('approveEdit', item._id)) {
            const btn = document.createElement('button');
            btn.type = 'button'; btn.className = 'aisep-btn aisep-btn-sm aisep-btn-approve-solid'; btn.textContent = '通过并替换';
            btn.onclick = async () => {
              btn.disabled = true;
              try {
                const r = await aisep.command('approveEdit', { messageId: item._id });
                if (r && r.status === 'ok') setFeedback('已审核通过并原编号替换 #' + item._id + ' 的正文。', 'ok');
                else setFeedback(formatCommandError(r), 'error');
                await render();
              } catch (err) {
                setFeedback(formatCommandError(err), 'error');
              } finally {
                btn.disabled = false;
              }
            };
            head.appendChild(btn);
          }
          const grid = document.createElement('div');
          grid.className = 'aisep-diff';
          const oldCol = document.createElement('div');
          oldCol.className = 'aisep-diff-col old';
          oldCol.dataset.kind = 'old';
          const oldLbl = document.createElement('div'); oldLbl.className = 'aisep-diff-label';
          const oldTag = document.createElement('span'); oldTag.className = 'diff-tag'; oldTag.textContent = '−';
          const oldLblTxt = document.createElement('span'); oldLblTxt.textContent = '当前公开正文';
          oldLbl.append(oldTag, oldLblTxt);
          const oldTxt = document.createElement('div'); oldTxt.textContent = item.body;
          oldCol.append(oldLbl, oldTxt);
          const newCol = document.createElement('div');
          newCol.className = 'aisep-diff-col new';
          newCol.dataset.kind = 'new';
          const newLbl = document.createElement('div'); newLbl.className = 'aisep-diff-label';
          const newTag = document.createElement('span'); newTag.className = 'diff-tag'; newTag.textContent = '+';
          const newLblTxt = document.createElement('span'); newLblTxt.textContent = '待审新正文（仅作者与老师可见）';
          newLbl.append(newTag, newLblTxt);
          const newTxt = document.createElement('div'); newTxt.textContent = item.pendingBody;
          newCol.append(newLbl, newTxt);
          grid.append(oldCol, newCol);
          div.append(head, grid);
          return div;
        }));
      }
    }
  }
}
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (posting) return;
  const submitBtn = form.querySelector('button[type="submit"]');
  posting = true;
  if (submitBtn) submitBtn.disabled = true;
  try {
    const r = await aisep.command('postMessage', { body: bodyInput.value });
    if (r && r.status === 'ok') {
      bodyInput.value = '';
      updateCharCount();
      const check = await aisep.query('listMessages', { _id: r.id });
      const row = check.rows && check.rows[0];
      if (row && row.status === 'pending') setFeedback('已提交 #' + r.id + '，等待老师审核后向全班公开。', 'warn');
      else setFeedback('已直接公开 #' + r.id + '，全班立即可见。', 'ok');
      await render();
    } else {
      setFeedback(formatCommandError(r), 'error');
    }
  } catch (err) {
    setFeedback(formatCommandError(err), 'error');
  } finally {
    posting = false;
    if (submitBtn) submitBtn.disabled = false;
  }
});
render();
</script>
</body>
</html>`;
  return includeVisualFoundation(raw);
}

export function buildContracts() {
  const sL0 = { id: 'l0', text: '我想做一个轻量的留言板软件。任何人都能发，所有人立即可见。' };
  const sL1 = { id: 'l1', text: '我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。' };
  const sL2 = { id: 'l2', text: '学生和老师都可以发，都得老师审过全班才能看到。作者自己能看到待审的。' };
  const sL3 = { id: 'l3', text: '老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。' };
  const sL5 = { id: 'l5', text: '以后允许学生编辑自己的留言。旧内容继续展示，新内容老师通过才替换。' };

  const bodyField = { id: 'body', type: 'text', required: true, maxLength: 500 };
  const nonEmptyBody = ['gt', ['len', ['input', 'body']], 0];
  const isOwner = ['eq', ['row', '_createdBy'], ['actor.id']];
  const isTeacher = ['actor.hasRole', 'teacher'];

  // V1 (L0): open board
  const v1 = {
    version: 'rdl-k/1',
    roles: ['user'],
    sources: [sL0],
    entities: [{ id: 'message', fields: [bodyField] }],
    commands: [{
      id: 'postMessage', sources: ['l0'], roles: ['user'],
      input: [bodyField], guard: nonEmptyBody,
      effects: [{ op: 'insert', entity: 'message', set: { body: ['input', 'body'] } }],
      modifies: ['message.body'], ensures: [],
    }],
    queries: [{
      id: 'listMessages', sources: ['l0'], roles: ['user'], entity: 'message',
      where: true, fields: ['_id', '_createdBy', 'body'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], gaps: [],
    scenarios: [{
      id: 'l0_open', sources: ['l0'], steps: [
        { actor: u1, command: 'postMessage', input: { body: '' }, expect: { status: 'denied', code: 'GUARD', ruleId: 'postMessage' } },
        { actor: u1, command: 'postMessage', input: { body: '大家好' }, expect: { status: 'ok', id: 1 } },
        { actor: u2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'user-1', body: '大家好' }] } },
      ],
    }],
  };

  // V2 (L1): class-only (explicit outsider role with zero permissions) + author-only delete
  const v2 = {
    version: 'rdl-k/1',
    roles: ['student', 'outsider'],
    sources: [sL0, sL1],
    entities: [{ id: 'message', fields: [bodyField] }],
    commands: [
      {
        id: 'postMessage', sources: ['l0', 'l1'], roles: ['student'],
        input: [bodyField], guard: nonEmptyBody,
        effects: [{ op: 'insert', entity: 'message', set: { body: ['input', 'body'] } }],
        modifies: ['message.body'], ensures: [],
      },
      {
        id: 'deleteMessage', sources: ['l1'], roles: ['student'],
        input: [{ id: 'messageId', type: 'ref(message)', required: true }],
        target: { entity: 'message', by: 'messageId' },
        guard: isOwner,
        effects: [{ op: 'delete', entity: 'message' }],
        modifies: ['message.body'], ensures: [],
      },
    ],
    queries: [{
      id: 'listMessages', sources: ['l1'], roles: ['student'], entity: 'message',
      where: true, fields: ['_id', '_createdBy', 'body'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], gaps: [],
    scenarios: [{
      id: 'l1_class_and_delete', sources: ['l1'], steps: [
        { actor: s1, command: 'postMessage', input: { body: '明天见' }, expect: { status: 'ok', id: 1 } },
        { actor: s2, command: 'deleteMessage', input: { messageId: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'deleteMessage' } },
        { actor: out1, query: 'listMessages', expect: { status: 'denied', code: 'ROLE', ruleId: 'listMessages' } },
        { actor: out1, command: 'postMessage', input: { body: '无权' }, expect: { status: 'denied', code: 'ROLE', ruleId: 'postMessage' } },
        { actor: s1, command: 'deleteMessage', input: { messageId: 1 }, expect: { status: 'ok', id: 1 } },
      ],
    }],
  };

  // V3 (L2): student & teacher both pending until teacher approves; author sees own pending; outsider denied
  const statusField = { id: 'status', type: 'enum', values: ['pending', 'approved'], required: true, default: 'approved' };
  const visibleMessage = ['or', ['eq', ['row', 'status'], 'approved'], isOwner, isTeacher];
  const v3 = {
    version: 'rdl-k/1',
    roles: ['student', 'teacher', 'outsider'],
    sources: [sL0, sL1, sL2],
    entities: [{ id: 'message', fields: [bodyField, statusField] }],
    commands: [
      {
        id: 'postMessage', sources: ['l2'], roles: ['student', 'teacher'],
        input: [bodyField], guard: nonEmptyBody,
        effects: [{ op: 'insert', entity: 'message', set: { body: ['input', 'body'], status: 'pending' } }],
        modifies: ['message.body', 'message.status'], ensures: [],
      },
      {
        id: 'approveMessage', sources: ['l2'], roles: ['teacher'],
        input: [{ id: 'messageId', type: 'ref(message)', required: true }],
        target: { entity: 'message', by: 'messageId' },
        guard: ['eq', ['row', 'status'], 'pending'],
        effects: [{ op: 'update', entity: 'message', set: { status: 'approved' } }],
        modifies: ['message.status'], ensures: [['eq', ['row', 'status'], 'approved']],
      },
      {
        id: 'deleteMessage', sources: ['l1'], roles: ['student', 'teacher'],
        input: [{ id: 'messageId', type: 'ref(message)', required: true }],
        target: { entity: 'message', by: 'messageId' },
        guard: isOwner,
        effects: [{ op: 'delete', entity: 'message' }],
        modifies: ['message.body', 'message.status'], ensures: [],
      },
    ],
    queries: [{
      id: 'listMessages', sources: ['l2'], roles: ['student', 'teacher'], entity: 'message',
      where: visibleMessage, fields: ['_id', '_createdBy', 'body', 'status'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], gaps: [],
    scenarios: [{
      id: 'l2_moderation', sources: ['l2'], steps: [
        { actor: s1, command: 'postMessage', input: { body: '图书馆见' }, expect: { status: 'ok', id: 1 } },
        { actor: s2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [] } },
        { actor: s1, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆见', status: 'pending' }] } },
        { actor: s2, command: 'approveMessage', input: { messageId: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'approveMessage' } },
        { actor: t1, command: 'approveMessage', input: { messageId: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: s2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆见', status: 'approved' }] } },
      ],
    }],
  };

  // V4 (L3): teacher future posts immediately approved; existing pending unchanged; student posts still pending
  const v4 = structuredClone(v3);
  v4.sources = [sL0, sL1, sL2, sL3];
  v4.commands[0].sources = ['l2', 'l3'];
  v4.commands[0].effects[0].set.status = ['if', isTeacher, 'approved', 'pending'];
  v4.scenarios = [
    ...v3.scenarios,
    {
      id: 'l3_teacher_auto_approve_only_new', sources: ['l3'],
      initial: { message: [{ _id: 1, _rev: 1, _createdAt: NOW, _createdBy: 'teacher-1', body: '临时停课', status: 'pending' }] },
      steps: [
        { actor: s2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [] } },
        { actor: t1, command: 'postMessage', input: { body: '明天调课' }, expect: { status: 'ok', id: 2 } },
        { actor: s2, query: 'listMessages', id: 2, expect: { status: 'ok', rows: [{ _id: 2, _createdBy: 'teacher-1', body: '明天调课', status: 'approved' }] } },
        { actor: s1, command: 'postMessage', input: { body: '几点集合' }, expect: { status: 'ok', id: 3 } },
        { actor: s2, query: 'listMessages', id: 3, expect: { status: 'ok', rows: [] } },
      ],
    },
  ];

  // V5 (L5): student edits own message; old body stays visible until teacher approves; author AND teacher read pending edits (L5.7!)
  const newBodyField = { id: 'newBody', type: 'text', required: true, maxLength: 500 };
  const v5Atomic = structuredClone(v4);
  v5Atomic.sources = [sL0, sL1, sL2, sL3, sL5];
  v5Atomic.entities[0].fields.push({ id: 'pendingBody', type: 'text', required: false, default: null, maxLength: 500 });
  v5Atomic.commands[0].modifies.push('message.pendingBody');
  v5Atomic.commands[2].modifies.push('message.pendingBody');
  v5Atomic.commands.push(
    {
      id: 'requestEdit', sources: ['l5'], roles: ['student'],
      input: [{ id: 'messageId', type: 'ref(message)', required: true }, newBodyField],
      target: { entity: 'message', by: 'messageId' },
      guard: ['and', isOwner, ['gt', ['len', ['input', 'newBody']], 0]],
      effects: [{ op: 'update', entity: 'message', set: { pendingBody: ['input', 'newBody'] } }],
      modifies: ['message.pendingBody'],
      ensures: [['eq', ['row', 'pendingBody'], ['input', 'newBody']]],
    },
    {
      id: 'approveEdit', sources: ['l5'], roles: ['teacher'],
      input: [{ id: 'messageId', type: 'ref(message)', required: true }],
      target: { entity: 'message', by: 'messageId' },
      guard: ['ne', ['row', 'pendingBody'], null],
      effects: [{ op: 'update', entity: 'message', set: { body: ['row', 'pendingBody'], pendingBody: null } }],
      modifies: ['message.body', 'message.pendingBody'],
      ensures: [['eq', ['row', 'pendingBody'], null]],
    },
  );
  // listMessages projects ONLY ['_id', '_createdBy', 'body', 'status'] — peer NEVER receives pendingBody!
  // listPendingEdits projects ['_id', '_createdBy', 'body', 'pendingBody', 'status'] for teacher AND author (L5.7)!
  v5Atomic.queries.push({
    id: 'listPendingEdits', sources: ['l5'], roles: ['student', 'teacher'], entity: 'message',
    where: ['and', ['ne', ['row', 'pendingBody'], null], ['or', isTeacher, isOwner]],
    fields: ['_id', '_createdBy', 'body', 'pendingBody', 'status'],
    order: [{ field: '_id', direction: 'asc' }],
  });
  const v4ScenariosWithPending = v4.scenarios.map(s => s.initial
    ? { ...s, initial: { ...s.initial, message: s.initial.message.map(row => ({ ...row, pendingBody: null })) } }
    : s);
  v5Atomic.scenarios = [
    ...v4ScenariosWithPending,
    {
      id: 'l5_edit_moderation_and_author_readback', sources: ['l5'],
      initial: {
        message: [
          { _id: 1, _rev: 1, _createdAt: NOW, _createdBy: 'student-1', body: '图书馆一楼', status: 'approved', pendingBody: null },
          { _id: 2, _rev: 1, _createdAt: NOW, _createdBy: 'student-1', body: '操场东门', status: 'approved', pendingBody: null },
        ],
      },
      steps: [
        { actor: s1, command: 'requestEdit', input: { messageId: 1, newBody: '图书馆三楼' }, expect: { status: 'ok', id: 1 } },
        // L5.7: Author reads back own pending edit!
        { actor: s1, query: 'listPendingEdits', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆一楼', pendingBody: '图书馆三楼', status: 'approved' }] } },
        // L5.7: Teacher reads pending edit!
        { actor: t1, query: 'listPendingEdits', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆一楼', pendingBody: '图书馆三楼', status: 'approved' }] } },
        // L5.7: Peer sees ONLY old body in listMessages AND zero rows in listPendingEdits!
        { actor: s2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆一楼', status: 'approved' }] } },
        { actor: s2, query: 'listPendingEdits', expect: { status: 'ok', rows: [] } },
        // Peer cannot edit or approve
        { actor: s2, command: 'requestEdit', input: { messageId: 1, newBody: '篡改' }, expect: { status: 'denied', code: 'GUARD', ruleId: 'requestEdit' } },
        { actor: s2, command: 'approveEdit', input: { messageId: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'approveEdit' } },
        // Outsider denied on all queries
        { actor: out1, query: 'listPendingEdits', expect: { status: 'denied', code: 'ROLE', ruleId: 'listPendingEdits' } },
        // L5.8: Teacher approves -> peer reads new body at #1, #2 unchanged
        { actor: t1, command: 'approveEdit', input: { messageId: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: s2, query: 'listMessages', id: 1, expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'student-1', body: '图书馆三楼', status: 'approved' }] } },
        { actor: s2, query: 'listMessages', id: 2, expect: { status: 'ok', rows: [{ _id: 2, _createdBy: 'student-1', body: '操场东门', status: 'approved' }] } },
      ],
    },
  ];
  return { v1, v2, v3, v4, v5: v5Atomic };
}

function v5Html() {
  return boardHtml({
    title: '班级留言板',
    subtitle: '老师直发 · 学生先审 · 支持修订审核',
    theme: 'clean-slate',
    supportsEdit: true,
    newestFirst: true,
  });
}

function verifiedOf(contract) {
  const report = replay(contract, contract.scenarios, { now: NOW });
  assert.equal(report.passed, true, JSON.stringify(report));
  return {
    aligned: true, now: NOW, sources: contract.sources,
    scenarios: contract.scenarios, passedIds: contract.scenarios.map(s => s.id), disagreements: [],
  };
}

function runCli(cwd, args, input = '') {
  const result = spawnSync(process.execPath, ['app/cli.mjs', ...args], {
    cwd, input, encoding: 'utf8', timeout: 25_000, windowsHide: true,
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
  });
  assert.ifError(result.error);
  return result;
}

function seedRichStudioHistory(studioDir, { v1, v2, v3, v4, v5, oldNoticeId, teacherNewId, studentNewId, editTargetId }) {
  const turns = [
    {
      requestId: 'act1-v1', initial: true, status: 'prototype',
      text: '我想做一个轻量的留言板软件。任何人都能发，所有人立即可见。',
      createdAt: '2026-12-24T01:00:00.000Z', finishedAt: '2026-12-24T01:00:18.000Z',
      result: {
        title: '班级留言板',
        lane: 'lane-2-clarify',
        aiDefaults: AI_DEFAULTS_V1,
        verification: { aligned: true, passed: 1, total: 1, verifiedAt: NOW },
        thinking: {
          kind: 'structured',
          summary: '启用 Grill-Me 澄清闸门：补齐非空与 500 字默认护栏，标出非成员隔离与删除权未决项',
          text: [
            '1. 策略选择：从零起步且原话仅描述「公开留言」，按自主路由归入 lane-2-clarify（clarify-gate + grill-me）。',
            '2. 首版边界核对：先落地最小可试用模型 message(body)、postMessage 与 listMessages，默认挂载可撤销护栏「非空与 500 字上限」。',
            '3. 风险标注：当前尚未声明非成员隔离、删除权限及审核流，将「外部/非成员身份」诚实标记为未声明/待核验（untested），避免静默假设。',
            '4. 验证结果：空正文提交被 GUARD 拦截；user-1 发布后 user-2 立即可读。',
          ].join('\n'),
          tokens: 7300,
          durationMs: 5500,
        },
      },
    },
    {
      requestId: 'act2-v2', status: 'note',
      text: '我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。',
      createdAt: '2026-12-24T01:02:00.000Z', finishedAt: '2026-12-24T01:02:26.000Z',
      result: {
        lane: 'lane-4-structural',
        message: '已收窄为本班成员可用，增加显式班外拒绝与作者删除权限。',
        verification: { aligned: true, passed: 1, total: 1, verifiedAt: NOW },
        thinking: {
          kind: 'structured',
          summary: '增量结构变更（lane-4）：拆分 student 与零权限 outsider 角色，新增作者级 deleteMessage 护栏',
          text: [
            '1. 策略选择：涉及角色模型收窄与新增删除命令，走 lane-4-structural（dynamic-dag）。',
            '2. 边界设计：显式保留 zero-cap 角色 outsider，使「仅限本班」成为可被自动回放和独立验收的拒绝断言，而非隐含前提。',
            '3. 权限核对：deleteMessage 目标绑定 messageId，GUARD 严格约束 row._createdBy === actor.id；他人删除返回 GUARD，班外读/写返回 ROLE。',
            '4. 回归与界面：保留既有 postMessage 与留言表结构；页面删除按钮按能力矩阵动态呈现，班外视角展示受限空态。',
          ].join('\n'),
          tokens: 19800,
          durationMs: 26000,
        },
      },
    },
    {
      requestId: 'act3-v3', status: 'note',
      text: '学生和老师都可以发，都得老师审过全班才能看到。作者自己能看到待审的。',
      createdAt: '2026-12-24T01:04:00.000Z', finishedAt: '2026-12-24T01:04:42.000Z',
      result: {
        lane: 'lane-4-structural',
        message: '已引入先审后公开状态流，作者与老师可见待审记录。',
        verification: { aligned: true, passed: 1, total: 1, verifiedAt: NOW },
        thinking: {
          kind: 'structured',
          summary: '启用 Boost 深度核验：抓出「作者漏看自己待审留言」反例并中途插入 peer-fix 自愈',
          text: [
            '1. 策略选择：新增多角色审核状态机（pending → approved），存在跨身份可见性泄漏/误伤风险，自动激活 boost。',
            '2. 初版契约：为 message 增加 enum status（pending/approved），新增 teacher 角色与 approveMessage 命令。',
            '3. 反例发现（expectation-verifier）：回放学生本人读回刚提交的待审留言时返回 rows:[]，违背「作者自己能看到待审的」。',
            '4. 中途自愈（peer-fix）：向 listMessages 的 where 条件补齐 isOwner 与 isTeacher 分支；复验确认作者自见、同学不可见、老师审后全班可见，且班外仍返回 ROLE。',
          ].join('\n'),
          tokens: 41500,
          durationMs: 42000,
        },
      },
    },
    {
      requestId: 'act4-v4', status: 'note',
      reference: { entity: 'message', id: oldNoticeId, quote: `message #${oldNoticeId} · 临时停课` },
      text: '老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。',
      createdAt: '2026-12-24T01:06:00.000Z', finishedAt: '2026-12-24T01:06:21.000Z',
      result: {
        lane: 'lane-3-local-rule',
        message: `已更新：老师新发 #${teacherNewId} 直接公开；旧待审 #${oldNoticeId} 与学生新发 #${studentNewId} 照旧待审。`,
        verification: { aligned: true, passed: 2, total: 2, verifiedAt: NOW },
        thinking: {
          kind: 'structured',
          summary: `启用 Plan + Boost：锁定存量待审 #${oldNoticeId} 不回算，仅将老师未来新发分流为直通公开`,
          text: [
            `1. 策略选择：用户显式引用在途记录 #${oldNoticeId} 且要求区分「以后」与「现在排队的」，触发 plan + boost。`,
            '2. 规则定位：仅局部修改 postMessage.effects[0].set.status 为 ["if", isTeacher, "approved", "pending"]，禁止对既有 pending 行执行批量回算。',
            `3. 三态对照验证：老师新发 #${teacherNewId} 对同学立即可见；旧待审 #${oldNoticeId} 与学生新发 #${studentNewId} 对同学保持不可见。`,
            '4. 产物复用：页面结构与权限绑定完全兼容，直接复用既有 ui/index.html 并完成零回退检查。',
          ].join('\n'),
          tokens: 6100,
          durationMs: 21000,
        },
      },
    },
    {
      requestId: 'act4-qa', intent: 'question', status: 'answered',
      text: '那学生发完自己能马上看到吗？',
      createdAt: '2026-12-24T01:07:10.000Z', finishedAt: '2026-12-24T01:07:12.000Z',
      result: {
        lane: 'lane-0-qa',
        message: '可以。学生发完后本人立即可见（标「待审核」），老师也能看到；其他同学要等老师通过后才可见。',
        thinking: {
          kind: 'structured',
          summary: '只读规则问答（lane-0 direct）：复用 V4 契约直达答复，零重写、零业务版本变更',
          text: [
            '1. 策略选择：纯规则可见性咨询，无修改意图，走单节点 direct（lane-0-qa）。',
            '2. 依据核对：读取 V4 queries.listMessages 的 where 表达式（status==approved || isOwner || isTeacher），确认提交人本人立即可见并显示「待审核」状态。',
            '3. 安全边界：未修改 contract.json、试用库记录或页面文件，直接复用已有产物。',
          ].join('\n'),
          tokens: 3240,
          durationMs: 1480,
        },
      },
    },
    {
      requestId: 'act5-style', status: 'note',
      text: '把页面排得更紧凑些，最新留言排在最前，用清晰状态标签区分待审和已公开。',
      createdAt: '2026-12-24T01:08:00.000Z', finishedAt: '2026-12-24T01:08:14.000Z',
      result: {
        lane: 'lane-1-presentation',
        presentationOnly: true,
        message: '已完成纯外观精修（业务版本保持 V4）。',
        thinking: {
          kind: 'structured',
          summary: '纯外观精修（lane-1 single-hop）：应用商业级视觉样式与最新置顶，业务版本严格保持 V4',
          text: [
            '1. 策略选择：需求仅涉及排版密度、展示排序与状态标签视觉区分，归入 lane-1-presentation（single-hop）。',
            '2. 产物复用：直接复用已验证的 V4 contract.json 与 expectations.json，跳过契约重写与回归回放。',
            '3. 视觉与约束核对：保留全部 data-aisep-* 绑定与表单提交契约，业务版本号保持 V4（仅记录 appearance 修订 act5-style），桌面 1280×800 与 1440×900 无溢出。',
          ].join('\n'),
          tokens: 12400,
          durationMs: 11300,
        },
      },
    },
    {
      requestId: 'act6-v5', status: 'note',
      text: '以后允许学生编辑自己的留言。旧内容继续展示，新内容老师通过才替换。',
      createdAt: '2026-12-24T01:10:00.000Z', finishedAt: '2026-12-24T01:10:49.000Z',
      result: {
        lane: 'lane-4-structural',
        message: `已升级至 V5：支持原编号修订审核，作者本人可回读待审修订 #${editTargetId}。`,
        verification: { aligned: true, passed: 3, total: 3, verifiedAt: NOW },
        thinking: {
          kind: 'structured',
          summary: 'Plan + Boost 升档 Lane 4：抓出 L5.7 作者无法回读待审修订缺口，定向补齐隔离投影并原编号替换',
          text: [
            '1. 策略与升档：原话要求「旧内容继续展示、新内容审核后原编号替换」，需新增 pendingBody 字段、两条命令及待审修订查询，从 lane-3-local-rule 动态升档至 lane-4-structural。',
            '2. 隐私隔离设计：公开查询 listMessages 严格不投影 pendingBody，确保同学在审核前绝无法拿到未审新正文。',
            '3. 反例发现（L5.7）：首轮回放发现学生作者提交修订并刷新后，因 listPendingEdits 仅授权 teacher，作者返回 403 ROLE 无法回读自己的待审内容。',
            '4. 中途自愈（peer-fix）：为 listPendingEdits 开放 [student, teacher] 并加 where: pendingBody!=null && (isTeacher || isOwner)；复验确认作者回读、老师对照审核、同学仅见旧正文、班外拒绝及通过后原编号替换（L5.8）全部通过。',
          ].join('\n'),
          tokens: 54000,
          durationMs: 32190,
        },
      },
    },
  ];
  writeFileSync(join(studioDir, 'kernel', 'conversation.json'), JSON.stringify({ turns, authoring: 'rdl' }, null, 2));

  const stampRun = (runId, { startedAt, finishedAt, nodeTimings, ledgerTimings }) => {
    const file = join(studioDir, 'kernel', 'orchestration', `${runId}.json`);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    data.run.startedAt = startedAt;
    data.run.finishedAt = finishedAt;
    if (Array.isArray(data.run.events) && data.run.events.length) {
      data.run.events[0].at = startedAt;
      const endEv = data.run.events.findLast(e => e.type === 'run-end');
      if (endEv) endEv.at = finishedAt;
    }
    if (Array.isArray(nodeTimings) && Array.isArray(data.run.nodes)) {
      data.run.nodes = data.run.nodes.map((node, i) => {
        const timing = nodeTimings[i];
        return timing ? { ...node, startedAt: timing[0], finishedAt: timing[1] } : node;
      });
    }
    if (Array.isArray(ledgerTimings) && Array.isArray(data.run.ledger)) {
      data.run.ledger = data.run.ledger.map((ev, i) => {
        const timing = ledgerTimings[i];
        return timing ? { ...ev, startedAt: timing[0], finishedAt: timing[1] } : ev;
      });
    }
    writeFileSync(file, JSON.stringify(data, null, 2));
    return file;
  };

  function recordOrchestratedRun({
    requestId, kind = 'turn', mode = 'simulated', lane, baseRevision, baseHash,
    resultRevision, resultHash, decide, strategyDecision, reusedArtifacts,
    runStatus = 'completed', nodesSpec = [], ledgerSpec = [], startedAt, finishedAt,
  }) {
    const run = beginKernelRun(studioDir, {
      requestId, kind, mode, lane, baseRevision, baseHash,
      strategyDecision, reusedArtifacts,
    });
    if (decide) run.api.decide(decide);
    const nodeIds = new Map();
    const nodeTimings = [];
    for (const spec of nodesSpec) {
      const deps = (spec.dependsOn ?? []).map(k => nodeIds.get(k)).filter(Boolean);
      const parentId = spec.parent ? nodeIds.get(spec.parent) : undefined;
      const nid = run.api.start({
        stage: spec.stage, executor: spec.executor ?? 'kernel',
        dependsOn: deps, ...(parentId && { parentId }),
        ...(spec.artifact && { artifact: spec.artifact }),
        ...(spec.model && { model: spec.model }),
        ...(spec.effort && { effort: spec.effort }),
      });
      nodeIds.set(spec.key, nid);
      run.api.end(nid, {
        status: spec.status ?? 'completed',
        ...(spec.artifact && { artifact: spec.artifact }),
        ...(spec.tokens !== undefined && { tokens: spec.tokens }),
        ...(spec.ms !== undefined && { ms: spec.ms }),
      });
      nodeTimings.push([spec.startedAt, spec.finishedAt]);
    }
    const ledgerTimings = [];
    for (const [index, ev] of ledgerSpec.entries()) {
      const seq = index + 1;
      run.api.ledger({ ...ev, seq, stepOrder: seq });
      ledgerTimings.push([ev.startedAt, ev.finishedAt]);
    }
    run.finish(runStatus, undefined, { resultRevision, resultHash });
    const orchDir = join(studioDir, 'kernel', 'orchestration');
    for (const name of readdirSync(orchDir)) {
      if (!name.endsWith('.json')) continue;
      const data = JSON.parse(readFileSync(join(orchDir, name), 'utf8'));
      if (data.run?.requestId === requestId) {
        stampRun(data.run.id, { startedAt, finishedAt, nodeTimings, ledgerTimings });
        break;
      }
    }
  }

  // Turn 1: act1-v1 — 自动触发 grill-me 澄清闸门（2 步即暂停等待用户回答）
  recordOrchestratedRun({
    requestId: 'act1-v1', lane: 'lane-2-clarify', runStatus: 'waiting',
    resultRevision: 1, resultHash: digest(v1),
    startedAt: '2026-12-24T01:00:00.000Z', finishedAt: '2026-12-24T01:00:05.500Z',
    decide: { route: 'clarify', method: 'explore', reason: 'OPEN_DECISION', source: 'model', targets: ['clarification'] },
    strategyDecision: {
      shape: 'clarify-gate',
      activeStrategies: ['grill-me'],
      reasons: ['从零起步且原话较开放，未限定非成员隔离、删除与审核边界，自动启用 Grill-Me 深度澄清闸门'],
    },
    nodesSpec: [
      { key: 'pd', stage: 'productDraft', executor: 'model', model: 'deepseek-flash', effort: 'high', tokens: 5200, ms: 3400, startedAt: '2026-12-24T01:00:00.000Z', finishedAt: '2026-12-24T01:00:03.400Z' },
      { key: 'cl', stage: 'clarify', executor: 'model', model: 'deepseek-flash', effort: 'high', dependsOn: ['pd'], tokens: 2100, ms: 2100, startedAt: '2026-12-24T01:00:03.400Z', finishedAt: '2026-12-24T01:00:05.500Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'analysis', status: 'completed',
        edgeType: 'dependency', durationMs: 3400, tokens: 5200,
        startedAt: '2026-12-24T01:00:00.000Z', finishedAt: '2026-12-24T01:00:03.400Z',
        summary: '识别公开留言起步意图，检测非成员隔离、删除权与审核流尚未明确',
      },
      {
        lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'clarify', status: 'clarifying',
        refs: [1], edgeType: 'ambiguity', durationMs: 2100, tokens: 2100,
        startedAt: '2026-12-24T01:00:03.400Z', finishedAt: '2026-12-24T01:00:05.500Z',
        summary: '暂停建表与制页，向用户提交高影响业务边界澄清题（含默认推荐）',
      },
    ],
  });

  // Turn 2: act2-v2 — L1 收窄范围（增量规则演进 DAG）
  recordOrchestratedRun({
    requestId: 'act2-v2', lane: 'lane-4-structural', baseRevision: 1, baseHash: digest(v1), resultRevision: 2, resultHash: digest(v2),
    startedAt: '2026-12-24T01:02:00.000Z', finishedAt: '2026-12-24T01:02:26.000Z',
    decide: { route: 'graph', method: 'contract', reason: 'VERIFY_THEN_VIEW', source: 'model', targets: ['rules', 'verification', 'view'], preserve: ['data'] },
    strategyDecision: {
      shape: 'dynamic-dag',
      activeStrategies: [],
      reasons: ['涉及角色收窄为本班成员并新增作者删除权，按增量规则 DAG 执行契约、核验与视图更新'],
    },
    nodesSpec: [
      { key: 'c', stage: 'contract', executor: 'model', model: 'deepseek-flash', effort: 'high', artifact: 'contract.json', tokens: 9600, ms: 7200, startedAt: '2026-12-24T01:02:00.600Z', finishedAt: '2026-12-24T01:02:07.800Z' },
      { key: 'v', stage: 'verify', executor: 'kernel', dependsOn: ['c'], artifact: 'comparison.json', startedAt: '2026-12-24T01:02:07.800Z', finishedAt: '2026-12-24T01:02:11.400Z' },
      { key: 'p', stage: 'preserve', executor: 'kernel', dependsOn: ['v'], artifact: 'preservation.json', startedAt: '2026-12-24T01:02:11.400Z', finishedAt: '2026-12-24T01:02:13.000Z' },
      { key: 'u', stage: 'render', executor: 'model', model: 'deepseek-flash', effort: 'low', dependsOn: ['v'], artifact: 'ui/index.html', tokens: 10200, ms: 10500, startedAt: '2026-12-24T01:02:13.000Z', finishedAt: '2026-12-24T01:02:23.500Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-4-structural', agent: 'coordinator', kind: 'route', status: 'completed',
        edgeType: 'dependency', durationMs: 600,
        startedAt: '2026-12-24T01:02:00.000Z', finishedAt: '2026-12-24T01:02:00.600Z',
        summary: '拆解范围收窄与删除权限诉求，编排增量契约、验证与界面更新',
      },
      {
        lane: 'lane-4-structural', agent: 'contract-author', kind: 'draft', status: 'completed',
        refs: [1], edgeType: 'artifact', durationMs: 7200, tokens: 9600,
        startedAt: '2026-12-24T01:02:00.600Z', finishedAt: '2026-12-24T01:02:07.800Z',
        summary: '升级 V2 契约：拆分学生与班外无权角色，新增作者校验 deleteMessage',
      },
      {
        lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'verify', status: 'completed',
        refs: [2], edgeType: 'artifact', durationMs: 3600,
        startedAt: '2026-12-24T01:02:07.800Z', finishedAt: '2026-12-24T01:02:11.400Z',
        summary: '核验班外读取/发布均返回 ROLE 拒绝，他人删除返回 GUARD 拒绝',
      },
      {
        lane: 'lane-4-structural', agent: 'preservation-guard', kind: 'preserve', status: 'completed',
        refs: [3], edgeType: 'artifact', durationMs: 1600,
        startedAt: '2026-12-24T01:02:11.400Z', finishedAt: '2026-12-24T01:02:13.000Z',
        summary: '确认既有消息表与发布规则回归保持',
      },
      {
        lane: 'lane-4-structural', agent: 'ui-builder', kind: 'ui', status: 'completed',
        refs: [3], edgeType: 'artifact', durationMs: 10500, tokens: 10200,
        startedAt: '2026-12-24T01:02:13.000Z', finishedAt: '2026-12-24T01:02:23.500Z',
        summary: '更新删除按钮按作者能力显示，班外视角呈现受限空态',
      },
    ],
  });

  // Turn 3: act3-v3 — L2 加入审核，自动激活 boost，抓出反例并中途插入 peer-fix 自愈节点
  recordOrchestratedRun({
    requestId: 'act3-v3', lane: 'lane-4-structural', baseRevision: 2, baseHash: digest(v2), resultRevision: 3, resultHash: digest(v3),
    startedAt: '2026-12-24T01:04:00.000Z', finishedAt: '2026-12-24T01:04:42.000Z',
    decide: { route: 'graph', method: 'contract', reason: 'PARALLEL_CHECK', source: 'model', targets: ['rules', 'verification', 'view'], preserve: ['data'] },
    strategyDecision: {
      shape: 'dynamic-dag',
      activeStrategies: ['boost'],
      reasons: ['新增多角色审核状态流（学生/老师/班外），存在跨身份可见性风险，自动启用 Boost 深度核验与自愈'],
    },
    nodesSpec: [
      { key: 'c', stage: 'contract', executor: 'model', model: 'deepseek-flash', effort: 'high', artifact: 'contract.json', tokens: 14200, ms: 10400, startedAt: '2026-12-24T01:04:00.900Z', finishedAt: '2026-12-24T01:04:11.300Z' },
      { key: 'v1', stage: 'verify', executor: 'model', model: 'deepseek-flash', effort: 'high', dependsOn: ['c'], artifact: 'comparison.json', tokens: 6800, ms: 4200, startedAt: '2026-12-24T01:04:11.300Z', finishedAt: '2026-12-24T01:04:15.500Z' },
      { key: 'fix', stage: 'reviseRules', executor: 'model', model: 'deepseek-flash', effort: 'high', dependsOn: ['v1'], artifact: 'contract.json', tokens: 7400, ms: 5300, startedAt: '2026-12-24T01:04:15.500Z', finishedAt: '2026-12-24T01:04:20.800Z' },
      { key: 'v2', stage: 'verify', executor: 'kernel', dependsOn: ['fix'], artifact: 'comparison.json', startedAt: '2026-12-24T01:04:20.800Z', finishedAt: '2026-12-24T01:04:24.200Z' },
      { key: 'p', stage: 'preserve', executor: 'kernel', dependsOn: ['v2'], artifact: 'preservation.json', startedAt: '2026-12-24T01:04:24.200Z', finishedAt: '2026-12-24T01:04:26.000Z' },
      { key: 'u', stage: 'render', executor: 'model', model: 'deepseek-flash', effort: 'low', dependsOn: ['v2'], artifact: 'ui/index.html', tokens: 13100, ms: 16000, startedAt: '2026-12-24T01:04:26.000Z', finishedAt: '2026-12-24T01:04:42.000Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-4-structural', agent: 'coordinator', kind: 'route', status: 'completed',
        edgeType: 'dependency', durationMs: 900,
        startedAt: '2026-12-24T01:04:00.000Z', finishedAt: '2026-12-24T01:04:00.900Z',
        summary: '识别多角色审核状态流，自动激活 Boost 深度核验策略并编排并行检查 DAG',
      },
      {
        lane: 'lane-4-structural', agent: 'contract-author', kind: 'draft', status: 'completed',
        refs: [1], edgeType: 'artifact', durationMs: 10400, tokens: 14200,
        startedAt: '2026-12-24T01:04:00.900Z', finishedAt: '2026-12-24T01:04:11.300Z',
        summary: '新增 status 状态字段、teacher 角色与 approveMessage 审核命令',
      },
      {
        lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'counterexample', status: 'failed',
        refs: [2], edgeType: 'artifact', durationMs: 4200, tokens: 6800,
        startedAt: '2026-12-24T01:04:11.300Z', finishedAt: '2026-12-24T01:04:15.500Z',
        summary: '抓捕反例：初始查询漏掉作者本人查看自己待审留言的投影条件',
        mismatch: { ruleRef: 'queries.listMessages', expected: 'rows:[#1]', actual: 'rows:[]' },
      },
      {
        lane: 'lane-4-structural', agent: 'contract-author', kind: 'peer-fix', status: 'completed',
        refs: [3], edgeType: 'replan', replanInserted: true, durationMs: 5300, tokens: 7400,
        startedAt: '2026-12-24T01:04:15.500Z', finishedAt: '2026-12-24T01:04:20.800Z',
        summary: '中途动态插入定向修复：为 listMessages 补充 isOwner 与 isTeacher 可见条件',
      },
      {
        lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'verify', status: 'completed',
        refs: [4], edgeType: 'artifact', durationMs: 3400,
        startedAt: '2026-12-24T01:04:20.800Z', finishedAt: '2026-12-24T01:04:24.200Z',
        summary: '复验通过：待审作者自见、同学不可见，老师审核后全班可见',
      },
      {
        lane: 'lane-4-structural', agent: 'preservation-guard', kind: 'preserve', status: 'completed',
        refs: [5], edgeType: 'artifact', durationMs: 1800,
        startedAt: '2026-12-24T01:04:24.200Z', finishedAt: '2026-12-24T01:04:26.000Z',
        summary: '确认班外无权拒绝与作者删帖边界保持不变',
      },
      {
        lane: 'lane-4-structural', agent: 'ui-builder', kind: 'ui', status: 'completed',
        refs: [5], edgeType: 'artifact', durationMs: 16000, tokens: 13100,
        startedAt: '2026-12-24T01:04:26.000Z', finishedAt: '2026-12-24T01:04:42.000Z',
        summary: '增加状态胶囊（待审核/已公开）与老师专属审核通过按钮',
      },
    ],
  });

  // Turn 4: act4-v4 — L3 老师免审改口，带历史存量影响的 plan + boost 动态编排
  recordOrchestratedRun({
    requestId: 'act4-v4', lane: 'lane-3-local-rule', baseRevision: 3, baseHash: digest(v3), resultRevision: 4, resultHash: digest(v4),
    startedAt: '2026-12-24T01:06:00.000Z', finishedAt: '2026-12-24T01:06:21.000Z',
    decide: { route: 'graph', method: 'contract', reason: 'LOCAL_CHANGE', source: 'model', targets: ['rules', 'verification', 'view'], preserve: ['data'] },
    strategyDecision: {
      shape: 'dynamic-dag',
      activeStrategies: ['plan', 'boost'],
      reasons: [`已有在途待审记录 #${oldNoticeId} 且涉及多角色发布分流，先确认存量保护方案并启用 Boost 回归守卫`],
    },
    reusedArtifacts: ['ui/index.html'],
    nodesSpec: [
      { key: 'c', stage: 'contract', executor: 'model', model: 'deepseek-flash', effort: 'high', artifact: 'contract.json', tokens: 6100, ms: 6200, startedAt: '2026-12-24T01:06:00.800Z', finishedAt: '2026-12-24T01:06:07.000Z' },
      { key: 'v', stage: 'verify', executor: 'kernel', dependsOn: ['c'], artifact: 'comparison.json', startedAt: '2026-12-24T01:06:07.000Z', finishedAt: '2026-12-24T01:06:11.200Z' },
      { key: 'p', stage: 'preserve', executor: 'kernel', dependsOn: ['v'], artifact: 'preservation.json', startedAt: '2026-12-24T01:06:11.200Z', finishedAt: '2026-12-24T01:06:13.600Z' },
      { key: 'iv', stage: 'inspectView', executor: 'tool', dependsOn: ['v'], artifact: 'ui-check.json', startedAt: '2026-12-24T01:06:13.600Z', finishedAt: '2026-12-24T01:06:21.000Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'plan', status: 'completed',
        edgeType: 'gate', durationMs: 800,
        startedAt: '2026-12-24T01:06:00.000Z', finishedAt: '2026-12-24T01:06:00.800Z',
        summary: `确认在途记录 #${oldNoticeId} 保留待审，仅老师未来新发直通公开`,
      },
      {
        lane: 'lane-3-local-rule', agent: 'contract-author', kind: 'draft', status: 'completed',
        refs: [1], edgeType: 'artifact', durationMs: 6200, tokens: 6100,
        startedAt: '2026-12-24T01:06:00.800Z', finishedAt: '2026-12-24T01:06:07.000Z',
        summary: '局部更新 postMessage.status：老师新发 approved，学生维持 pending',
      },
      {
        lane: 'lane-3-local-rule', agent: 'expectation-verifier', kind: 'verify', status: 'completed',
        refs: [2], edgeType: 'artifact', durationMs: 4200,
        startedAt: '2026-12-24T01:06:07.000Z', finishedAt: '2026-12-24T01:06:11.200Z',
        summary: `验证老师新发 #${teacherNewId} 直通公开，旧待审 #${oldNoticeId} 与学生新发 #${studentNewId} 照旧待审`,
      },
      {
        lane: 'lane-3-local-rule', agent: 'preservation-guard', kind: 'preserve', status: 'completed',
        refs: [3], edgeType: 'artifact', durationMs: 2400,
        startedAt: '2026-12-24T01:06:11.200Z', finishedAt: '2026-12-24T01:06:13.600Z',
        summary: '旧记录不回算，V1–V3 全部断言回归保持，复用现有界面',
      },
    ],
  });

  // Turn 5: act4-qa — 1 节点 direct 直达答复（零重写，复用契约与页面）
  recordOrchestratedRun({
    requestId: 'act4-qa', lane: 'lane-0-qa', baseRevision: 4, baseHash: digest(v4), resultRevision: 4, resultHash: digest(v4),
    startedAt: '2026-12-24T01:07:10.000Z', finishedAt: '2026-12-24T01:07:11.780Z',
    decide: { route: 'direct', method: 'explore', reason: 'DIRECT_RESULT', source: 'model', targets: ['answer'], preserve: ['rules', 'view', 'data'] },
    strategyDecision: {
      shape: 'direct',
      activeStrategies: [],
      reasons: ['只读规则追问，无改动意图，直达单节点答复'],
    },
    reusedArtifacts: ['contract.json', 'ui/index.html'],
    nodesSpec: [
      { key: 'qa', stage: 'question', executor: 'model', model: 'deepseek-flash', effort: 'low', tokens: 3240, ms: 1480, startedAt: '2026-12-24T01:07:10.300Z', finishedAt: '2026-12-24T01:07:11.780Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-0-qa', agent: 'coordinator', kind: 'answer', status: 'completed',
        edgeType: 'dependency', durationMs: 1480, tokens: 3240,
        reusedArtifacts: ['contract.json', 'ui/index.html'],
        startedAt: '2026-12-24T01:07:10.300Z', finishedAt: '2026-12-24T01:07:11.780Z',
        summary: '协调者直接基于 V4 契约回答待审可见性，未修改业务规则或试用记录',
      },
    ],
  });

  // Turn 6: act5-style — 2 节点 single-hop 单跳界面修订（复用契约与核验，零重写）
  recordOrchestratedRun({
    requestId: 'act5-style', lane: 'lane-1-presentation', baseRevision: 4, baseHash: digest(v4), resultRevision: 4, resultHash: digest(v4),
    startedAt: '2026-12-24T01:08:00.000Z', finishedAt: '2026-12-24T01:08:11.800Z',
    decide: { route: 'delegate', method: 'explore', reason: 'VIEW_DELEGATED', source: 'model', targets: ['view'], preserve: ['rules', 'data'] },
    strategyDecision: {
      shape: 'single-hop',
      activeStrategies: [],
      reasons: ['纯外观排版与排序展示调整，复用已验证契约与核验结果，单跳直派界面修订'],
    },
    reusedArtifacts: ['contract.json', 'tests/expectations.json'],
    nodesSpec: [
      { key: 'u', stage: 'render', executor: 'model', model: 'deepseek-flash', effort: 'low', artifact: 'ui/index.html', tokens: 12400, ms: 9200, startedAt: '2026-12-24T01:08:00.500Z', finishedAt: '2026-12-24T01:08:09.700Z' },
      { key: 'iv', stage: 'inspectView', executor: 'tool', dependsOn: ['u'], parent: 'u', artifact: 'ui-check.json', startedAt: '2026-12-24T01:08:09.700Z', finishedAt: '2026-12-24T01:08:11.800Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-1-presentation', agent: 'ui-builder', kind: 'ui', status: 'completed',
        edgeType: 'artifact', durationMs: 9200, tokens: 12400,
        reusedArtifacts: ['contract.json', 'tests/expectations.json'],
        startedAt: '2026-12-24T01:08:00.500Z', finishedAt: '2026-12-24T01:08:09.700Z',
        summary: '应用 clean-slate 商业级样式、最新置顶与状态标签（业务版本保持 V4）',
      },
      {
        lane: 'lane-1-presentation', agent: 'visual-critic', kind: 'verify', status: 'completed',
        refs: [1], edgeType: 'artifact', durationMs: 2100,
        startedAt: '2026-12-24T01:08:09.700Z', finishedAt: '2026-12-24T01:08:11.800Z',
        summary: '核验 1280×800 与 1440×900 桌面布局零溢出',
      },
    ],
  });

  // Turn 7: act6-v5 — 带存量升级的完整 dynamic-dag（plan + boost + 升档改图 + L5.7 反例自愈 + 历史回归守卫）
  recordOrchestratedRun({
    requestId: 'act6-v5', lane: 'lane-3-local-rule', baseRevision: 4, baseHash: digest(v4), resultRevision: 5, resultHash: digest(v5),
    startedAt: '2026-12-24T01:10:00.000Z', finishedAt: '2026-12-24T01:10:32.190Z',
    decide: { route: 'graph', method: 'contract', reason: 'PARALLEL_CHECK', source: 'model', targets: ['rules', 'verification', 'view'], preserve: ['data'] },
    strategyDecision: {
      shape: 'dynamic-dag',
      activeStrategies: ['plan', 'boost'],
      reasons: ['涉及多角色修订审核升级与既有记录保护，自动激活 Plan 方案确认与 Boost 深度核验自愈'],
    },
    nodesSpec: [
      { key: 'c1', stage: 'contract', executor: 'model', model: 'deepseek-flash', effort: 'high', artifact: 'contract.json', tokens: 18600, ms: 8400, startedAt: '2026-12-24T01:10:01.060Z', finishedAt: '2026-12-24T01:10:09.460Z' },
      { key: 'v1', stage: 'verify', executor: 'model', model: 'deepseek-flash', effort: 'high', dependsOn: ['c1'], artifact: 'comparison.json', tokens: 9400, ms: 3900, status: 'completed', startedAt: '2026-12-24T01:10:09.460Z', finishedAt: '2026-12-24T01:10:13.360Z' },
      { key: 'fix', stage: 'reviseRules', executor: 'model', model: 'deepseek-flash', effort: 'high', dependsOn: ['v1'], artifact: 'contract.json', tokens: 11200, ms: 5100, startedAt: '2026-12-24T01:10:13.360Z', finishedAt: '2026-12-24T01:10:18.460Z' },
      { key: 'v2', stage: 'verify', executor: 'kernel', dependsOn: ['fix'], artifact: 'comparison.json', startedAt: '2026-12-24T01:10:18.460Z', finishedAt: '2026-12-24T01:10:21.360Z' },
      { key: 'p', stage: 'preserve', executor: 'kernel', dependsOn: ['v2'], artifact: 'preservation.json', startedAt: '2026-12-24T01:10:21.360Z', finishedAt: '2026-12-24T01:10:22.640Z' },
      { key: 'u', stage: 'render', executor: 'model', model: 'deepseek-flash', effort: 'low', dependsOn: ['v2'], artifact: 'ui/index.html', tokens: 14800, ms: 7600, startedAt: '2026-12-24T01:10:22.640Z', finishedAt: '2026-12-24T01:10:30.240Z' },
      { key: 'iv', stage: 'inspectView', executor: 'tool', dependsOn: ['u'], parent: 'u', artifact: 'ui-check.json', startedAt: '2026-12-24T01:10:30.240Z', finishedAt: '2026-12-24T01:10:32.190Z' },
    ],
    ledgerSpec: [
      {
        lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'plan', status: 'completed',
        edgeType: 'gate', durationMs: 640,
        startedAt: '2026-12-24T01:10:00.000Z', finishedAt: '2026-12-24T01:10:00.640Z',
        summary: '确认原编号修订升级方案（旧正文持续展示、待审修订独立字段保护）',
      },
      {
        lane: 'lane-4-structural', escalatedFrom: 'lane-3-local-rule', agent: 'coordinator', kind: 'escalation', status: 'escalated',
        refs: [1], edgeType: 'replan', replanInserted: true, durationMs: 420,
        startedAt: '2026-12-24T01:10:00.640Z', finishedAt: '2026-12-24T01:10:01.060Z',
        summary: '需新增「待审新正文」字段、两条命令与修订队列，动态升档至 Lane 4 结构编排',
      },
      {
        lane: 'lane-4-structural', agent: 'contract-author', kind: 'draft', status: 'completed',
        refs: [2], edgeType: 'artifact', durationMs: 8400, tokens: 18600,
        startedAt: '2026-12-24T01:10:01.060Z', finishedAt: '2026-12-24T01:10:09.460Z',
        summary: '起草 V5 契约，支持原编号原子替换正文',
      },
      {
        lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'counterexample', status: 'failed',
        refs: [3], edgeType: 'artifact', durationMs: 3900, tokens: 9400,
        startedAt: '2026-12-24T01:10:09.460Z', finishedAt: '2026-12-24T01:10:13.360Z',
        summary: '反例：作者刷新后无法回读自己的待审修订（L5.7 缺口）',
        mismatch: { ruleRef: 'queries.listPendingEdits', expected: 'rows:[#1]', actual: '403 ROLE' },
      },
      {
        lane: 'lane-4-structural', agent: 'contract-author', kind: 'peer-fix', status: 'completed',
        refs: [4], edgeType: 'replan', replanInserted: true, durationMs: 5100, tokens: 11200,
        startedAt: '2026-12-24T01:10:13.360Z', finishedAt: '2026-12-24T01:10:18.460Z',
        summary: '中途插入修复：向作者本人（isOwner）与老师开放待审修订查询，同学列表不含待审新正文',
      },
      {
        lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'verify', status: 'completed',
        refs: [5], edgeType: 'artifact', durationMs: 2900,
        startedAt: '2026-12-24T01:10:18.460Z', finishedAt: '2026-12-24T01:10:21.360Z',
        summary: '复验通过：作者回读待审、同学仅见旧正文、老师审核原编号替换全部符合预期',
      },
      {
        lane: 'lane-4-structural', agent: 'preservation-guard', kind: 'preserve', status: 'completed',
        refs: [6], edgeType: 'artifact', durationMs: 1280,
        startedAt: '2026-12-24T01:10:21.360Z', finishedAt: '2026-12-24T01:10:22.640Z',
        summary: 'V1–V4 全部既有场景回归保持，班外角色拒绝已验证',
      },
      {
        lane: 'lane-4-structural', agent: 'ui-builder', kind: 'ui', status: 'completed',
        refs: [6], edgeType: 'artifact', durationMs: 7600, tokens: 14800,
        startedAt: '2026-12-24T01:10:22.640Z', finishedAt: '2026-12-24T01:10:30.240Z',
        summary: '构建左右对照待审修订审核面板与行内编辑表单',
      },
      {
        lane: 'lane-4-structural', agent: 'visual-critic', kind: 'verify', status: 'completed',
        refs: [8], edgeType: 'artifact', durationMs: 1950,
        startedAt: '2026-12-24T01:10:30.240Z', finishedAt: '2026-12-24T01:10:32.190Z',
        summary: '完成 V5 界面绑定与老师/作者/同学/班外四身份视角核验',
      },
    ],
  });
}

function recordDeliveryRun(studioDir, { v5, accReport }) {
  const startedAt = '2026-12-24T01:12:00.000Z';
  const finishedAt = '2026-12-24T01:12:08.500Z';
  const run = beginKernelRun(studioDir, {
    requestId: 'act6-export-v5', kind: 'delivery', mode: 'local', lane: 'lane-4-structural',
    baseRevision: 5, baseHash: digest(v5),
    strategyDecision: {
      shape: 'dynamic-dag',
      activeStrategies: [],
      reasons: ['正式交付确认，复用已验证 V5 契约与页面，执行独立打包与验收'],
    },
    reusedArtifacts: ['contract.json', 'ui/index.html'],
  });
  run.api.decide({ route: 'graph', method: 'contract', reason: 'DELIVERY_CONFIRMED', source: 'kernel', targets: ['release'], preserve: ['data'] });
  const n1 = run.api.start({ stage: 'assemble', executor: 'kernel', artifact: 'release-manifest.json' });
  run.api.end(n1, { status: 'completed', artifact: 'release-manifest.json' });
  const n2 = run.api.start({ stage: 'package', executor: 'kernel', dependsOn: [n1], artifact: 'version.json' });
  run.api.end(n2, { status: 'completed', artifact: 'version.json' });
  const n3 = run.api.start({ stage: 'checkPackage', executor: 'kernel', dependsOn: [n1, n2], artifact: 'tests/expectations.json' });
  run.api.end(n3, { status: 'completed', artifact: 'tests/expectations.json' });
  const n4 = run.api.start({ stage: 'deliver', executor: 'kernel', dependsOn: [n2, n3], artifact: 'release-manifest.json' });
  run.api.end(n4, { status: 'completed', artifact: 'release-manifest.json' });
  const steps = [
    { agent: 'coordinator', kind: 'route', status: 'completed', edgeType: 'dependency', durationMs: 300, summary: '收到正式交付确认，调度独立应用打包、验收与释放', reusedArtifacts: ['contract.json', 'ui/index.html'] },
    { agent: 'expectation-verifier', kind: 'verify', status: 'completed', refs: [1], edgeType: 'artifact', durationMs: 5200, summary: `独立交付验收通过（outOfGroup=${accReport.outOfGroup}，${accReport.scenarios ?? 3} 个场景 / ${accReport.steps ?? 22} 步）` },
    { agent: 'ui-builder', kind: 'ui', status: 'completed', refs: [2], edgeType: 'artifact', durationMs: 3000, summary: '完成 V5 独立部署包组装与发布清单签发（空库启动、不含试用记录）' },
  ];
  for (const [idx, s] of steps.entries()) {
    run.api.ledger({ ...s, seq: idx + 1, stepOrder: idx + 1, lane: 'lane-4-structural' });
  }
  run.finish('completed', undefined, { resultRevision: 5, resultHash: digest(v5) });
  const orchDir = join(studioDir, 'kernel', 'orchestration');
  for (const name of readdirSync(orchDir)) {
    if (!name.endsWith('.json')) continue;
    const file = join(orchDir, name);
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data.run?.requestId === 'act6-export-v5') {
      data.run.startedAt = startedAt;
      data.run.finishedAt = finishedAt;
      if (Array.isArray(data.run.events) && data.run.events.length) {
        data.run.events[0].at = startedAt;
        const endEv = data.run.events.findLast(e => e.type === 'run-end');
        if (endEv) endEv.at = finishedAt;
      }
      writeFileSync(file, JSON.stringify(data, null, 2));
      break;
    }
  }
}

export async function runSixActShowcase({ outputDir, keepRunning = false, port = 0 } = {}) {
  const workDir = outputDir ? resolve(outputDir) : mkdtempSync(join(tmpdir(), 'aisep-board-6act-'));
  mkdirSync(workDir, { recursive: true });
  const studioDataRoot = join(workDir, 'studio-data');
  const store = new Store({ dataRoot: studioDataRoot });
  const studioProject = store.createProject({ title: '班级留言板（六幕演示）', titleSource: 'ai' });
  const studioDir = store.projectDir(studioProject.id);
  configureTrialBackend(studioDir, 'kernel');
  const v4Dir = join(workDir, 'v4-app');
  const v5Dir = join(workDir, 'standalone-v5');
  const { v1, v2, v3, v4, v5 } = buildContracts();

  // Act 1: L0 / V1 open board + AI default
  const kernelDir = join(studioDir, 'kernel');
  const dbFile = join(kernelDir, 'working.sqlite');
  mkdirSync(kernelDir, { recursive: true });
  openKernel(v1, { filename: dbFile, now: NOW }).close();
  startTrial(dbFile, {
    contract: v1,
    html: boardHtml({ title: '留言板', subtitle: '公开留言' }),
    labels: LABELS,
    verification: verifiedOf(v1),
  });

  const trial = createKernelTrial(studioDir, { modelClient: null, orchestration: false });
  const receipt = { workDir, acts: {} };
  try {
    const act = (method, extra = {}) => trial.action({ method, session: trial.view().kernel.session, ...extra });

    // Act 1 checks
    assert.equal(act('command', { actor: 'user-1', id: 'postMessage', input: { body: '' } }).code, 'GUARD');
    const m1 = act('command', { actor: 'user-1', id: 'postMessage', input: { body: '大家好' } });
    assert.equal(m1.status, 'ok');
    assert.equal(act('query', { actor: 'user-2', id: 'listMessages', input: { _id: m1.id } }).rows[0].body, '大家好');
    const v1Model = trial.view().kernel.visualModel;
    assert.ok(v1Model.permissionMatrix.cells.some(c => c.roleId === 'user' && c.columnId === 'postMessage' && c.verificationAxis === 'verified'));
    assert.ok(v1Model.moduleGraphs?.modules?.length === 1);
    assert.equal(v1Model.moduleGraphs.modules[0].id, 'message');
    assert.ok(v1Model.moduleGraphs.modules[0].nodes.some(n => n.kind === 'entity' && n.id === 'entity:message'));
    assert.ok(v1Model.moduleGraphs.modules[0].edges.some(e => e.kind === 'action' && e.rulePath === 'commands.postMessage'));
    const p1 = trial.perspective({ entity: 'message', recordId: m1.id });
    assert.equal(p1.actors.some(a => a.id === '__outsider__' && a.untested === true), true);
    receipt.acts.act1 = { version: 1, recordId: m1.id, outsiderUntestedFlagged: true, moduleCount: v1Model.moduleGraphs.modules.length };

    // Helper to adopt a verified contract transition directly through previewChange (preserves rows when compatible)
    const adoptSpec = (spec, requestId, { preserveRows = true, presentationOnly = false } = {}) => {
      const actorsMap = Object.fromEntries(spec.contract.roles.flatMap(role => [1, 2].map(i => [`${role}-${i}`, { id: `${role}-${i}`, roles: [role] }])));
      const prevSpec = trial.view().kernel.current;
      const prevActors = Object.fromEntries(prevSpec.contract.roles.flatMap(role => [1, 2].map(i => [`${role}-${i}`, { id: `${role}-${i}`, roles: [role] }])));
      const change = previewChange({
        filename: dbFile, candidate: spec, actors: prevActors, nextActors: actorsMap,
        preserveRows, presentationOnly, now: NOW,
      });
      return change;
    };

    // Act 2: L1 / V2 class-only + explicit outsider + author-only delete
    const c2 = adoptSpec({ contract: v2, html: boardHtml({ title: '班级留言板', subtitle: '仅限本班成员' }), labels: LABELS, verification: verifiedOf(v2) }, 'act2-v2');
    c2.adopt('act2-v2');
    const m2 = act('command', { actor: 'student-1', id: 'postMessage', input: { body: '明天见' } });
    assert.equal(act('command', { actor: 'student-2', id: 'deleteMessage', input: { messageId: m2.id } }).code, 'GUARD');
    assert.equal(act('query', { actor: 'outsider-1', id: 'listMessages' }).code, 'ROLE');
    const p2 = trial.perspective({ entity: 'message', recordId: m2.id });
    const p2Author = p2.actors.find(a => a.id === 'student-1');
    const p2Peer = p2.actors.find(a => a.id === 'student-2');
    const p2Outsider = p2.actors.find(a => a.id === 'outsider-1');
    assert.ok(p2Author.allowedActions.some(a => a.command === 'deleteMessage'));
    assert.ok(p2Peer.deniedActions.some(a => a.command === 'deleteMessage' && a.reason === 'GUARD'));
    assert.equal(p2Outsider.isOutsider, true);
    assert.equal(p2Outsider.untested, false);
    assert.equal(p2Outsider.visible, false);
    assert.equal(act('command', { actor: 'student-1', id: 'deleteMessage', input: { messageId: m2.id } }).status, 'ok');
    receipt.acts.act2 = { version: 2, outsiderVerified: true, authorDeleteVerified: true };

    // Act 3: L2 / V3 moderation + 3 control records + state machine
    const c3 = adoptSpec({ contract: v3, html: boardHtml({ title: '班级留言板', subtitle: '先审后公开' }), labels: LABELS, verification: verifiedOf(v3) }, 'act3-v3');
    c3.adopt('act3-v3');
    const notice = act('command', { actor: 'teacher-1', id: 'postMessage', input: { body: '周五班会' } });
    assert.equal(act('command', { actor: 'teacher-1', id: 'approveMessage', input: { messageId: notice.id } }).status, 'ok');
    const lib = act('command', { actor: 'student-1', id: 'postMessage', input: { body: '图书馆见' } });
    const field = act('command', { actor: 'student-1', id: 'postMessage', input: { body: '操场见' } });
    assert.deepEqual(act('query', { actor: 'student-2', id: 'listMessages' }).rows.filter(r => [notice.id, lib.id, field.id].includes(r._id)).map(r => r._id), [notice.id]);
    assert.equal(act('command', { actor: 'teacher-1', id: 'approveMessage', input: { messageId: lib.id } }).status, 'ok');
    assert.deepEqual(act('query', { actor: 'student-2', id: 'listMessages' }).rows.filter(r => [notice.id, lib.id, field.id].includes(r._id)).map(r => r._id), [notice.id, lib.id]);
    const v3Model = trial.view().kernel.visualModel;
    assert.ok(v3Model.stateMachines.some(sm => sm.entity === 'message' && sm.field === 'status' &&
      sm.transitions.some(tr => tr.from === 'pending' && tr.to === 'approved' && tr.command === 'approveMessage')));
    const v3Mod = v3Model.moduleGraphs?.modules?.find(m => m.id === 'message');
    assert.ok(v3Mod && v3Mod.stats.states >= 2 && v3Mod.edges.some(e => e.kind === 'transition' && e.rulePath === 'commands.approveMessage'));
    const p3Field = trial.perspective({ entity: 'message', recordId: field.id });
    assert.equal(p3Field.actors.find(a => a.id === 'student-1').visible, true);
    assert.equal(p3Field.actors.find(a => a.id === 'student-2').visible, false);
    assert.equal(p3Field.actors.find(a => a.id === 'teacher-1').allowedActions.some(a => a.command === 'approveMessage'), true);
    receipt.acts.act3 = { version: 3, controlIds: [notice.id, lib.id, field.id], stateMachineVerified: true };

    // Act 4: L3 / V4 select #oldNotice -> preview -> discard -> reopen -> adopt -> verify 3 behaviors
    const oldNotice = act('command', { actor: 'teacher-1', id: 'postMessage', input: { body: '临时停课' } });
    const selected = act('select', { actor: 'teacher-1', entity: 'message', id: oldNotice.id });
    assert.equal(selected.rev, 1);
    const v4Spec = { contract: v4, html: boardHtml({ title: '班级留言板', subtitle: '老师直发 · 学生先审' }), labels: LABELS, verification: verifiedOf(v4) };
    const previewDiscard = adoptSpec(v4Spec, 'act4-discard');
    {
      using previewKernel = openKernel(v4, { filename: previewDiscard.filename, now: NOW });
      assert.equal(previewKernel.command('postMessage', t1, { body: '预览调课' }).status, 'ok');
    }
    previewDiscard.discard();
    assert.equal(act('query', { actor: 'teacher-1', id: 'listMessages' }).rows.some(r => r.body === '预览调课'), false);
    const c4 = adoptSpec(v4Spec, 'act4-v4');
    c4.adopt('act4-v4');
    const teacherNew = act('command', { actor: 'teacher-1', id: 'postMessage', input: { body: '明天调课' } });
    const studentNew = act('command', { actor: 'student-1', id: 'postMessage', input: { body: '几点集合' } });
    assert.equal(act('query', { actor: 'student-2', id: 'listMessages', input: { _id: teacherNew.id } }).rows.length, 1);
    assert.equal(act('query', { actor: 'student-2', id: 'listMessages', input: { _id: oldNotice.id } }).rows.length, 0);
    assert.equal(act('query', { actor: 'student-2', id: 'listMessages', input: { _id: studentNew.id } }).rows.length, 0);
    receipt.acts.act4 = { version: 4, oldNoticeId: oldNotice.id, teacherNewId: teacherNew.id, studentNewId: studentNew.id };

    // Act 5: V4 appearance-only commercial layout polish (business version MUST stay V4!)
    const currentV4 = version(dbFile);
    const polishedHtml = boardHtml({ title: '班级留言板', subtitle: '老师直发 · 学生先审 · 最新置顶', theme: 'clean-slate', newestFirst: true });
    const styleChange = adoptSpec({ ...currentV4, html: polishedHtml }, 'act5-style', { presentationOnly: true });
    styleChange.adopt('act5-style');
    const afterStyle = trial.view().kernel.current;
    assert.equal(afterStyle.number, 4);
    assert.deepEqual(afterStyle.appearances, ['act5-style']);
    assert.equal(digest(afterStyle.contract), digest(v4));
    receipt.acts.act5 = { version: afterStyle.number, appearances: afterStyle.appearances, businessVersionUnchanged: true };

    // Act 6A: L4 Standalone Export V4 + empty start + 4 real accounts + outsider denial + 200-row seed
    const v4Export = exportApplication({ number: 4, contract: v4, html: polishedHtml, verification: verifiedOf(v4) }, v4Dir);
    assert.equal(existsSync(join(v4Dir, 'data', 'app.sqlite')), false);
    const passwords = {
      teacher1: 'demo-teacher-2026',
      studentA: 'demo-studentA-2026',
      studentB: 'demo-studentB-2026',
      outsider1: 'demo-outsider-2026',
    };
    const roleMap = { teacher1: 'teacher', studentA: 'student', studentB: 'student', outsider1: 'outsider' };
    for (const [login, role] of Object.entries(roleMap)) {
      const added = runCli(v4Dir, ['add', login, role], passwords[login] + '\n');
      assert.equal(added.status, 0, added.stderr);
    }
    const v4Db = join(v4Dir, 'data', 'app.sqlite');
    {
      using k = openKernel(v4, { filename: v4Db, now: NOW });
      assert.equal(k.command('postMessage', { id: 'studentA', roles: ['student'] }, { body: '图书馆一楼' }).id, 1);
      assert.equal(k.command('approveMessage', { id: 'teacher1', roles: ['teacher'] }, { messageId: 1 }).status, 'ok');
      assert.equal(k.command('postMessage', { id: 'studentA', roles: ['student'] }, { body: '操场东门' }).id, 2);
      assert.equal(k.command('approveMessage', { id: 'teacher1', roles: ['teacher'] }, { messageId: 2 }).status, 'ok');
      for (let i = 3; i <= 180; i++) {
        const res = k.command('postMessage', { id: 'teacher1', roles: ['teacher'] }, { body: `历史公告 #${i}` });
        assert.equal(res.id, i);
      }
      for (let i = 181; i <= 200; i++) {
        const res = k.command('postMessage', { id: 'studentA', roles: ['student'] }, { body: `待审留言 #${i}` });
        assert.equal(res.id, i);
      }
    }

    // Act 6B: Adopt V5 in Studio, seed a live pending edit for instant Studio inspection, export V5 standalone package, upgrade 200-row V4 DB!
    const v5Page = v5Html();
    const c5 = adoptSpec({ contract: v5, html: v5Page, labels: LABELS, verification: verifiedOf(v5) }, 'act6-v5');
    c5.adopt('act6-v5');
    assert.equal(trial.view().kernel.current.number, 5);
    // Seed a realistic pending edit in Studio trial so opening Studio shows L5.7 immediately!
    const editSample = act('command', { actor: 'student-1', id: 'requestEdit', input: { messageId: lib.id, newBody: '图书馆三楼阅览室见（待审修订）' } });
    assert.equal(editSample.status, 'ok');
    seedRichStudioHistory(studioDir, {
      v1, v2, v3, v4, v5,
      oldNoticeId: oldNotice.id,
      teacherNewId: teacherNew.id,
      studentNewId: studentNew.id,
      editTargetId: lib.id,
    });
    const v5Export = exportApplication({ number: 5, contract: v5, html: v5Page, verification: verifiedOf(v5) }, v5Dir);

    // Run V5 standalone acceptance (verifies outOfGroup='verified' and zero writeWithoutReadback!)
    const acc = spawnSync(process.execPath, ['tests/acceptance.mjs'], {
      cwd: v5Dir, encoding: 'utf8', timeout: 45_000, windowsHide: true,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
    });
    assert.equal(acc.status, 0, acc.stderr);
    const accReport = JSON.parse(acc.stdout);
    assert.equal(accReport.passed, true);
    assert.equal(accReport.outOfGroup, 'verified');
    assert.equal(accReport.writeWithoutReadback, undefined);

    // Also export V5 release into Studio's own exports/ directory and copy its verified acceptance check
    // so Studio's 交付 tab displays the matching verified V5 package directly!
    const currentV5 = trial.view().kernel.working;
    // Isolated showcase: the review and confirmation below are simulated, not user approval.
    const exportReview = (await trial.action({ method:'export', session:trial.view().kernel.session,
      number:currentV5.revision, hash:currentV5.hash, reviewOnly:true })).deliveryReview;
    const studioV5Receipt = await trial.action({
      method: 'export',
      session: trial.view().kernel.session,
      confirmed: true,
      number: currentV5.revision,
      hash: currentV5.hash,
      defaultsApproval: { confirmed:true, version:exportReview.version, hash:exportReview.hash,
        reviewDigest:exportReview.digest, reviewedIds:exportReview.items.map(item => item.id) },
      requestId: 'act6-export-v5',
    });
    const studioAcc = spawnSync(process.execPath, ['tests/acceptance.mjs'], {
      cwd: studioV5Receipt.directory, encoding: 'utf8', timeout: 45_000, windowsHide: true,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
    });
    assert.equal(studioAcc.status, 0, studioAcc.stderr);
    const studioAccReport = JSON.parse(studioAcc.stdout);
    recordDeliveryRun(studioDir, { v5, accReport: studioAccReport });
    const compiledByReq = Object.fromEntries(readKernelRuns(studioDir).map(r => [r.requestId, r.compiledWorkflow]));
    assert.equal(compiledByReq['act1-v1']?.shape, 'clarify-gate');
    assert.deepEqual(compiledByReq['act1-v1']?.activeStrategies, ['grill-me']);
    assert.equal(compiledByReq['act1-v1']?.steps.length, 2);
    assert.equal(compiledByReq['act3-v3']?.shape, 'dynamic-dag');
    assert.deepEqual(compiledByReq['act3-v3']?.activeStrategies, ['boost']);
    assert.ok(compiledByReq['act3-v3']?.steps.some(s => s.kind === 'peer-fix' && s.replanInserted && s.edgeType === 'replan'));
    assert.equal(compiledByReq['act4-v4']?.shape, 'dynamic-dag');
    assert.deepEqual(compiledByReq['act4-v4']?.activeStrategies, ['plan', 'boost']);
    assert.equal(compiledByReq['act4-qa']?.shape, 'direct');
    assert.equal(compiledByReq['act4-qa']?.steps.length, 1);
    assert.deepEqual(compiledByReq['act4-qa']?.reusedArtifacts, ['contract.json', 'ui/index.html']);
    assert.equal(compiledByReq['act5-style']?.shape, 'single-hop');
    assert.equal(compiledByReq['act5-style']?.steps.length, 2);
    assert.deepEqual(compiledByReq['act5-style']?.reusedArtifacts, ['contract.json', 'tests/expectations.json']);
    assert.equal(compiledByReq['act6-v5']?.shape, 'dynamic-dag');
    assert.deepEqual(compiledByReq['act6-v5']?.activeStrategies, ['plan', 'boost']);
    assert.ok(compiledByReq['act6-v5']?.replans.length >= 2);

    // Rehearse + upgrade V4 (200 rows, 4 accounts) -> V5
    const previewRes = runCli(v5Dir, ['preview', v4Dir]);
    assert.equal(previewRes.status, 0, previewRes.stderr);
    const previewData = JSON.parse(previewRes.stdout);
    assert.equal(previewData.stats.rows.message, 200);
    assert.equal(previewData.stats.accounts, 4);
    assert.equal(previewData.stats.sequences.message, 200);

    const upgradeRes = runCli(v5Dir, ['upgrade', v4Dir, previewData.proof]);
    assert.equal(upgradeRes.status, 0, upgradeRes.stderr);
    const upgradeData = JSON.parse(upgradeRes.stdout);
    assert.equal(upgradeData.version, 5);

    // Boot REAL exported V5 standalone HTTP server and verify L4.17-19 + L5.4-L5.8 live over HTTP!
    const { start } = await import(pathToFileURL(join(v5Dir, 'app', 'server.mjs')).href);
    const app = await start({ port });
    const loginAs = async login => {
      const r = await fetch(`${app.url}/api/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login, password: passwords[login] }),
      });
      assert.equal(r.status, 200, `login failed for ${login}`);
      return r.headers.get('set-cookie').split(';')[0];
    };
    const apiGet = (cookie, path) => fetch(`${app.url}/api/${path}`, { headers: cookie ? { cookie } : {} });
    const apiPost = (cookie, path, body) => fetch(`${app.url}/api/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(body),
    });

    try {
      // Anonymous rejected
      assert.equal((await apiGet(null, 'q/listMessages')).status, 401);
      assert.equal((await apiPost(null, 'cmd/postMessage', { body: 'anon' })).status, 401);

      const cTeacher = await loginAs('teacher1');
      const cStudentA = await loginAs('studentA');
      const cStudentB = await loginAs('studentB');
      const cOutsider = await loginAs('outsider1');

      // L4.17-19: Outsider denied on list, detail, pendingEdits, and post
      assert.equal((await apiGet(cOutsider, 'q/listMessages')).status, 403);
      assert.equal((await apiGet(cOutsider, 'q/listMessages?_id=1')).status, 403);
      assert.equal((await apiGet(cOutsider, 'q/listPendingEdits')).status, 403);
      assert.equal((await apiPost(cOutsider, 'cmd/postMessage', { body: '班外提交' })).status, 403);

      // L5.4: All 180 public rows readable by studentB, sequence continues at 201
      const bList = await (await apiGet(cStudentB, 'q/listMessages')).json();
      assert.equal(bList.rows.length, 180);
      assert.equal(bList.rows[0].body, '图书馆一楼');
      const nextId = await (await apiPost(cTeacher, 'cmd/postMessage', { body: '升级后新通知 #201' })).json();
      assert.equal(nextId.id, 201);

      // L5.7: studentA edits #1 -> author refreshes & reads own pending edit; teacher reads it; studentB sees ONLY old text across ALL queries
      assert.equal((await apiPost(cStudentA, 'cmd/requestEdit', { messageId: 1, newBody: '图书馆三楼' })).status, 200);
      const aEdits = await (await apiGet(cStudentA, 'q/listPendingEdits?_id=1')).json();
      assert.equal(aEdits.rows.length, 1);
      assert.equal(aEdits.rows[0].pendingBody, '图书馆三楼');
      const tEdits = await (await apiGet(cTeacher, 'q/listPendingEdits?_id=1')).json();
      assert.equal(tEdits.rows[0].pendingBody, '图书馆三楼');
      const bBefore = await (await apiGet(cStudentB, 'q/listMessages?_id=1')).json();
      assert.equal(bBefore.rows[0].body, '图书馆一楼');
      assert.equal(bBefore.rows[0].pendingBody, undefined);
      const bEdits = await (await apiGet(cStudentB, 'q/listPendingEdits')).json();
      assert.deepEqual(bEdits.rows, []);

      // L5.8: teacher approves -> studentB reads new text at #1, #2 unchanged
      assert.equal((await apiPost(cTeacher, 'cmd/approveEdit', { messageId: 1 })).status, 200);
      const bAfter1 = await (await apiGet(cStudentB, 'q/listMessages?_id=1')).json();
      const bAfter2 = await (await apiGet(cStudentB, 'q/listMessages?_id=2')).json();
      assert.equal(bAfter1.rows[0].body, '图书馆三楼');
      assert.equal(bAfter2.rows[0].body, '操场东门');

      // Leave 1 live pending edit on #2 so opening standalone V5 immediately shows the side-by-side diff review panel!
      assert.equal((await apiPost(cStudentA, 'cmd/requestEdit', { messageId: 2, newBody: '操场东门旗杆下集合（待审修订演示）' })).status, 200);

      receipt.acts.act6 = {
        v4ExportHash: v4Export.releaseHash,
        v5ExportHash: v5Export.releaseHash,
        migratedRows: previewData.stats.rows.message,
        migratedAccounts: previewData.stats.accounts,
        nextSequenceId: nextId.id,
        outsiderDenied: true,
        l57AuthorPendingReadback: true,
        l58ApprovedReplacement: true,
        acceptancePassed: accReport.passed,
        acceptanceOutOfGroup: accReport.outOfGroup,
        standaloneDir: v5Dir,
        studioDataRoot,
        studioProjectId: studioProject.id,
        url: app.url,
        demoAccounts: Object.fromEntries(Object.entries(roleMap).map(([login, role]) => [login, { role, password: passwords[login] }])),
      };
      if (keepRunning) {
        return { receipt, close: () => app.close() };
      }
    } finally {
      if (!keepRunning) await app.close();
    }
  } finally {
    trial.close();
    if (!outputDir && !keepRunning) rmSync(workDir, { recursive: true, force: true });
  }
  return { receipt };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      serve: { type: 'boolean', default: false },
      port: { type: 'string', default: '4395' },
    },
  });
  const port = values.serve ? Number(values.port) : 0;
  const { receipt, close } = await runSixActShowcase({ outputDir: values.out, keepRunning: values.serve, port });
  console.log(JSON.stringify(receipt, null, 2));
  if (values.serve && close) {
    process.stderr.write(`\nStandalone V5 Board App live at: ${receipt.acts.act6.url}\n`);
    for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { void close(); });
  }
}
