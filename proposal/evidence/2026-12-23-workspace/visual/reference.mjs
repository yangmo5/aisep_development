import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';
import { includeVisualFoundation } from '../../../../code/kernel/gen/visual-foundation.mjs';
import { loadSnapshot, root, save, sha, snapshot } from './cases.mjs';

// These are authored interface references over the real contracts and service handlers.
// Keep them outside the product generator, with separate provenance from model output.
function replaceOnce(html, source, replacement) {
  const start = html.indexOf(source);
  assert.ok(start >= 0 && html.indexOf(source, start + source.length) === -1, source);
  return html.slice(0, start) + replacement + html.slice(start + source.length);
}

const style = (html, css) => replaceOnce(html, '</head>', `<style>\n${css}\n</style>\n</head>`);

function score(html) {
  const start = html.indexOf('    <div class="score-row">');
  const end = html.indexOf('    <div class="notice"', start);
  assert.ok(start > 0 && end > start);
  html = html.slice(0, start) + `    <div class="score-row aisep-focus-grid" aria-label="比分">
      <button type="button" id="btnLeft" class="score-card score-pad left" data-aisep-command="scoreLeftStart">
        <span class="team-name">左方</span>
        <span class="score aisep-readout" id="scoreLeft">–</span>
        <span class="tap">加一分 <span aria-hidden="true">＋</span></span>
      </button>
      <div class="colon" aria-hidden="true">:</div>
      <button type="button" id="btnRight" class="score-card score-pad right" data-aisep-command="scoreRightStart">
        <span class="team-name">右方</span>
        <span class="score aisep-readout" id="scoreRight">–</span>
        <span class="tap">加一分 <span aria-hidden="true">＋</span></span>
      </button>
    </div>\n\n` + html.slice(end);
  html = replaceOnce(html, "els.winnerText.textContent = '胜方：' + (WINNER_LABEL[game.winner] || WINNER_LABEL.none);",
    "els.winnerText.textContent = game.finished && WINNER_LABEL[game.winner] ? WINNER_LABEL[game.winner] + '获胜' : '';");
  html = replaceOnce(html, "els.btnLeft.textContent = game ? '左方加一分' : '左方首分';",
    "els.btnLeft.setAttribute('aria-label', '左方 ' + els.scoreLeft.textContent + ' 分' + (leftBase ? '，加一分' : ''));" );
  html = replaceOnce(html, "els.btnRight.textContent = game ? '右方加一分' : '右方首分';",
    "els.btnRight.setAttribute('aria-label', '右方 ' + els.scoreRight.textContent + ' 分' + (rightBase ? '，加一分' : ''));" );
  return style(html, `
:root { --ink-2:#c6d5e1; --readout-size:clamp(4rem, 16vw, 10rem); }
body { display:flex; flex-direction:column; min-height:100svh; }
.board { flex:1; min-height:0; --gutter:clamp(18px, 4vw, 36px); padding:var(--gutter); }
.topline { border-bottom:1px solid var(--line); padding-bottom:14px; }
.topline h1 { letter-spacing:.04em; }
.score-row { align-items:stretch; }
.colon { align-self:center; }
.score-pad { --side-color:var(--left); justify-content:space-between; min-height:clamp(222px, 36vh, 334px);
  padding:clamp(18px, 3vh, 28px) 10px 16px; border-color:color-mix(in srgb,var(--side-color) 52%,var(--line));
  background:linear-gradient(155deg,color-mix(in srgb,var(--side-color) 15%,var(--surface)),var(--surface)); }
.score-pad.right { --side-color:var(--right); }
.score-pad:hover:not(:disabled) { background:linear-gradient(155deg,color-mix(in srgb,var(--side-color) 25%,var(--surface)),var(--surface)); }
.score-pad:focus-visible { outline:3px solid var(--side-color); outline-offset:4px; }
.score-pad .score { font-size:var(--readout-size); font-family:var(--font); transform:none; }
.score-pad .tap { display:flex; align-items:center; gap:6px; min-height:29px; padding:4px 12px;
  border-radius:5px; color:var(--side-color); background:color-mix(in srgb,var(--side-color) 12%,transparent); }
.score-pad.locked { border-color:var(--line); background:var(--surface); }
.score-pad.locked .tap { visibility:hidden; }
.state-panel { min-height:68px; }
.state-line { align-items:baseline; }
.winner-text { color:var(--ink); font-size:1.32rem; }
.reset-btn.primary { min-width:156px; }
`);
}

function expense(html) {
  html = replaceOnce(html, '<div class="op" id="submitOp"', '<div class="op aisep-entry-grid" id="submitOp"');
  html = replaceOnce(html, '<h2>我的报销</h2>', '<h2>新报销</h2>');
  html = replaceOnce(html, '<ul id="myList" class="recs"></ul>', '<h2 class="ledger-heading">我的报销</h2>\n  <ul id="myList" class="recs"></ul>');
  return style(html, `
:root { --bg:#eff3ed; --surface:#fbfcfa; --ink:#172521; --ink-2:#425751;
  --primary:#10584e; --accent:#086952; --line:#d7e0d8; --line-strong:#b6c6bc; }
body { background:var(--bg); }
main { width:min(100%, 970px); max-width:none; margin-inline:auto; padding:clamp(19px,4.5vw,55px); }
main > h1 { color:var(--ink); font-size:clamp(29px, 4.8vw, 54px); letter-spacing:-.04em;
  padding-bottom:clamp(14px,3vw,26px); border-bottom:2px solid var(--primary); margin-bottom:24px; }
h2 { font-size:17px; margin:0 0 12px; color:var(--primary); }
#submitOp { display:grid; grid-template-columns:minmax(110px, 1fr) minmax(120px, 27%) max-content;
  align-items:end; gap:12px; padding:clamp(13px, 2.5vw, 25px); border:1px solid var(--line);
  border-radius:14px; background:var(--surface); }
#submitOp input { min-width:0; height:48px; font-size:16px; border:1px solid var(--line-strong); }
#submitOp #amount { font-size:24px; letter-spacing:-.02em; font-weight:700; }
#submitOp #submitBtn { min-height:48px; white-space:nowrap; background:var(--primary); }
#submitOp .field { grid-column:auto; min-width:0; }
#submitOp .field:has(#note) { grid-column:1 / -1; }
#submitOp #note { min-height:38px; height:38px; }
#colleagueSec > .rule { margin:10px 0 0; }
.ledger-heading { margin-top:28px; }
.recs { background:var(--surface); border:1px solid var(--line); border-radius:10px; }
.recs .rec { min-height:65px; gap:12px; padding:12px 14px; align-items:center; }
.recs .amt { min-width:65px; text-align:right; font-size:20px; font-variant-numeric:tabular-nums; }
.rec .tag { min-width:78px; justify-content:center; }
.rec .grow > span:has([data-aisep-field="note"]), .rec [data-aisep-field="note"] { display:block; color:var(--ink-2); margin:3px 0 0; }
#managerSec > .rule { margin:0 0 13px; }
#managerSec .rec { display:grid; grid-template-columns:1fr minmax(56px, max-content) max-content; }
#managerSec .meta { grid-column:1 / -1; margin-bottom:-8px; }
#managerSec button.primary { background:var(--primary); }
@media (max-width:520px) {
  #submitOp { grid-template-columns:minmax(0,1fr) max-content; }
  #submitOp .field:has(#reason) { grid-column:1 / -1; }
  #submitOp .amtf { grid-column:1; }
  #submitOp #submitBtn { grid-column:2; }
}
`);
}

function booking(html) {
  html = replaceOnce(html, 'class="table-wrap"', 'class="table-wrap aisep-scroll"');
  html = replaceOnce(html, '  input.focus();\n }finally{\n  S.busyReg=false;updateButtons();',
    `  if(r.ok&&S.instruments.length){
   $('regDetails').open=false;
   $('instList').querySelector('[aria-pressed="true"]')?.focus();
  }else input.focus();
 }finally{
  S.busyReg=false;updateButtons();`);
  const deny = "setMsg($('bookMsg'),errMsg(e,'book'),'err');";
  html = replaceOnce(html, deny, `const refreshed=e?.code==='GUARD' ? await loadBookings(true) : true;
   setMsg($('bookMsg'),errMsg(e,'book')+(refreshed?'':' 已占用时段暂未刷新。'),'err');`);
  return style(html, `
:root { --bg:#f2f4fb; --surface:#fff; --ink:#19274e; --ink-2:#354467; --muted:#506183;
  --line:#d6ddef; --line-strong:#aab9d7; --accent:#2f55bc; --primary:#244aad; }
body { background:var(--bg); }
.app { max-width:1190px; padding:clamp(15px,4vw,40px); }
.top { padding-bottom:14px; border-bottom:2px solid var(--primary); margin-bottom:16px; }
.top h1 { font-size:clamp(25px, 4.1vw, 40px); letter-spacing:-.035em; }
.layout { grid-template-columns:1fr; gap:14px; }
.panel { padding:clamp(14px, 2.5vw, 22px); border:1px solid var(--line); border-radius:12px; }
aside.panel .list { display:flex; flex-wrap:wrap; gap:8px; }
aside .item { min-height:42px; width:auto; min-width:min(140px,100%); flex:0 1 auto; border-radius:6px; }
aside .item.selected { border-color:var(--accent); color:#193c9a; background:#e8efff; }
.reg-box { padding-bottom:0; }
.work-grid { grid-template-columns:minmax(0, 1.45fr) minmax(250px, 1fr); gap:18px; }
.work-grid .table-wrap { max-height:335px; min-height:104px; overflow:auto; }
th { position:sticky; top:0; background:#edf1fc; }
.form-area { padding:12px; border:1px solid var(--line); border-radius:9px; background:#f8faff; }
.form-grid { grid-template-columns:1fr; }
.form-grid h3 { margin:0 0 4px; }
.time-row { grid-template-columns:1fr; }
.primary { background:var(--primary); min-height:42px; }
.rule { color:var(--ink-2); background:#eff3fd; border-left-color:var(--accent); }
.msg.err { color:#9d251f; font-weight:600; }
@media (max-width:735px) { .work-grid { grid-template-columns:1fr; } .time-row {grid-template-columns:repeat(2,minmax(0,1fr));} }
@media (max-width:535px) { .time-row {grid-template-columns:1fr;} .work-grid .table-wrap{max-height:150px;} }
`);
}

const transforms = [
  ['score', 'first/score', score],
  ['expense-field', 'revision/expense-field', expense],
  ['booking-redraw', 'revision/booking-redraw', booking],
];
const run = process.argv[2] ?? 'reference';
assert.match(run, /^[a-z0-9-]+$/u);
const out = join(root, 'runs', run);
mkdirSync(out, { recursive:true });
for (const [id, path, transform] of transforms) {
  const source = loadSnapshot(join(root, 'runs', path, 'snapshot'));
  const html = includeVisualFoundation(transform(source.html.replaceAll('\r\n', '\n')));
  const dir = join(out, id);
  mkdirSync(dir);
  const file = join(dir, 'reference.html');
  writeFileSync(file, html, { flag:'wx' });
  const inspection = await validateUi(source.contract, html, { checkCreate:true, sampleTargets:true });
  save(join(dir, 'ui-check.json'), inspection);
  snapshot(join(dir, 'snapshot'), source, file);
  save(join(dir, 'result.json'), { kind:'author-edited reference', modelCalls:0, source:path, sha256:sha(html) });
  console.log(`${id} reference checked`);
}
