(() => {
  const frame = document.querySelector('iframe');
  window.addEventListener('message', async event => {
    if (event.source !== frame.contentWindow || event.origin !== 'null') return;
    const { type, seq, method, id, input } = event.data ?? {};
    if (type !== 'aisep:request' || !Number.isSafeInteger(seq)) return;
    if (!['caps', 'query', 'command'].includes(method)) return;
    const reply = payload => event.source.postMessage({ type: 'aisep:response', seq, ...payload }, '*');
    try { reply({ value: await aisep[method](id, input) }); }
    catch (error) { reply({ code: error.code ?? 'HOST_UNAVAILABLE' }); }
  });
  frame.src = '/ui/index.html';
})();
