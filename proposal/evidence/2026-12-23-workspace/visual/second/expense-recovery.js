const $ = id => document.getElementById(id);
const statusText = { pending:'待审批', approved:'已通过' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function claimRow(live, row, approver) {
  const item = live.markRow(el('li', 'claim-row'), 'claim', row);
  const details = el('div', 'claim-main');
  const headline = el('div', 'claim-top');
  const amount = el('span', 'amount-block');
  amount.append(live.field(el('span', 'amount-value'), 'amount', row.amount), el('span', 'unit', '元'));
  headline.append(live.field(el('span', 'claim-reason'), 'reason', row.reason), amount);
  details.append(headline);
  item.append(details);
  if (approver) {
    const info = el('div', 'claim-meta');
    info.append(el('span', 'meta-label', '提交人'), live.field(el('span', 'submitter'), '_createdBy', row._createdBy));
    details.append(info);
  }
  const status = live.field(el('span', `tag ${row.status === 'approved' ? 'approved' : 'pending'}`),
    'status', statusText[row.status] ?? row.status);
  if (approver) details.append(status);
  else item.append(status);
  if (approver && live.can('approveClaim', row)) {
    const button = el('button', 'primary approve-btn', '点头通过');
    button.type = 'button';
    button.dataset.aisepCommand = 'approveClaim';
    button.setAttribute('aria-label', `点头通过 ${row.reason}`);
    button.addEventListener('click', async () => {
      await live.run(button, 'approveClaim', { claimId:row._id }, {
        notice:$('pendingFeedback'), success:'已点头通过。',
        errors:{ TARGET:'这笔报销已不可审批，待办列表已更新。' },
      });
      if (!button.isConnected) $('managerTitle').focus({ preventScroll:true });
    });
    item.append(button);
  }
  return item;
}

function showRows(live, rows, approver) {
  const list = $(approver ? 'pendList' : 'myList');
  const empty = $(approver ? 'pendEmpty' : 'myEmpty');
  list.replaceChildren(...rows.slice().reverse().map(row => claimRow(live, row, approver)));
  empty.hidden = rows.length > 0;
  $(approver ? 'pendingCount' : 'myCount').textContent = `${rows.length} 笔`;
}

const view = aisepView(async live => {
  const mine = live.hasQuery('myClaims');
  const pending = live.hasQuery('pendingApprovals');
  const [myRows, pendingRows] = await Promise.all([
    mine ? live.rows('myClaims') : [], pending ? live.rows('pendingApprovals') : [],
  ]);
  $('identity').textContent = [mine && '同事', pending && '负责人'].filter(Boolean).join(' / ');
  $('identity').hidden = !mine && !pending;
  $('colleagueSection').hidden = !mine;
  $('managerSection').hidden = !pending;
  $('claimForm').hidden = !live.can('submitClaim');
  showRows(live, myRows, false);
  showRows(live, pendingRows, true);
}, { notice:$('viewStatus') });

const form = $('claimForm');
const reason = $('reasonInput');
reason.addEventListener('input', () => reason.setCustomValidity(''));
view.bindForm(form, $('submitClaimBtn'), 'submitClaim', {
  read(values) {
    const trimmed = values.reason?.trim();
    if (trimmed) return { ...values, reason:trimmed };
    reason.setCustomValidity('请填写事由');
    reason.reportValidity();
  },
  notice:$('claimFeedback'),
  errors:{ TYPE:'请检查事由和金额。', GUARD:'报销金额须为正整数，请更正后提交。' },
  saved() { form.reset(); reason.focus({ preventScroll:true }); },
});

const refresh = $('retry');
const readNotice = $('viewStatus');
new MutationObserver(() => { refresh.hidden = readNotice.dataset.tone !== 'warn'; })
  .observe(readNotice, { attributes:true, attributeFilter:['data-tone'] });
refresh.addEventListener('click', async () => {
  refresh.disabled = true;
  if (await view.reload()) {
    for (const id of ['claimFeedback', 'pendingFeedback']) {
      const notice = $(id);
      if (notice.dataset.tone === 'warn') notice.textContent = '';
    }
    if (!$('claimForm').hidden) reason.focus();
    else if (!$('managerSection').hidden) $('managerTitle').focus();
  }
  refresh.disabled = false;
});
