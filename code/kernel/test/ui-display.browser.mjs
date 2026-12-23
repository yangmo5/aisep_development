import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateUi } from '../ui-check.mjs';
import { example } from './example.mjs';

function page(body, css = '', onLoad = '') {
  return `<!doctype html><html><head><title>Desktop sample</title><style>${css}</style></head><body>
    ${body}<div id="sample"></div>
    <script>
      async function render() {
        const { rows } = await aisep.query('own');
        const sample = document.querySelector('#sample');
        sample.dataset.aisepEntity = 'item';
        sample.dataset.aisepId = rows[0]._id;
        ${onLoad}
      }
      render();
    </script>
  </body></html>`;
}

function viewport(display, width) {
  assert.ok(display, 'validateUi returns desktop display observations');
  const result = display.viewports.find(sample => sample.width === width);
  assert.ok(result?.observations, `Chrome layout was measured at ${width}px`);
  return result;
}

test('the embedded viewport reports document overflow and locates the wide element', async () => {
  const html = page('<main id="wide"><button>Apply</button></main>', '#wide { min-width: 640px; }');
  const { display, ...initialization } = await validateUi(example(), html);
  assert.deepEqual(initialization, {
    queries: ['own'], commands: [], records: 1, controls: ['Apply'], title: 'Desktop sample',
  });
  assert.ok(display, 'validateUi returns desktop display observations');
  assert.deepEqual(display.viewports.map(({ mode, width, height }) => [mode, width, height]), [
    ['standalone', 1440, 900], ['embedded', 480, 720], ['embedded', 760, 720],
  ]);
  const narrow = viewport(display, 480);
  assert.equal(narrow.observations.controlsChecked, 1);
  assert.equal(narrow.observations.documentWidth, 480);
  assert.equal(narrow.observations.scrollWidth, 640);
  assert.equal(narrow.observations.horizontalOverflowPx, 160);
  assert.equal(narrow.issues.length, 1);
  assert.equal(narrow.issues[0].code, 'page-horizontal-overflow');
  assert.equal(narrow.issues[0].severity, 'advice');
  assert.equal(narrow.issues[0].location, '#wide');
  assert.equal(narrow.issues[0].evidence.overflowPx, 160);
  assert.ok(narrow.issues[0].recommendation.length > 0);
  assert.deepEqual(viewport(display, 760).issues, []);
  assert.deepEqual(viewport(display, 1440).issues, []);
  assert.ok(display.limitations.length > 0);
});

test('table scrollers, ordinary vertical scrolling and visually hidden controls stay usable', async () => {
  const html = page(`
    <div id="scroll"><table><tr><td>First</td><td><button id="far-right">Open</button></td></tr></table></div>
    <div id="vertical"><button id="far-down">Open below</button></div>
    <div class="escaped"><button id="positioned">Positioned</button></div>
    <label><input class="visually-hidden" type="checkbox">Toggle</label>
    <button hidden>Hidden</button><button disabled>Disabled</button>
    <section style="margin-top:1200px"><button>Below the fold</button></section>`, `
    #scroll { width:360px; overflow-x:auto; }
    table { width:900px; table-layout:fixed; }
    #vertical { height:38px; overflow-y:auto; }
    #far-down { margin-top:100px; }
    .escaped { width:40px; height:30px; overflow:hidden; }
    #positioned { position:absolute; left:80px; top:136px; }
    .visually-hidden { position:absolute; width:1px; height:1px; clip-path:inset(50%); }
  `);
  const { display } = await validateUi(example(), html);
  for (const width of [480, 760, 1440]) {
    const sample = viewport(display, width);
    assert.equal(sample.observations.horizontalOverflowPx, 0);
    assert.deepEqual(sample.observations.scrollRegions, [{ location: '#scroll', clientWidth: 360, scrollWidth: 900 }]);
    assert.deepEqual(sample.issues, []);
  }
});

test('clipped controls, real hit-test obstruction and tiny targets produce actionable advice', async () => {
  const html = page(`
    <div id="clip"><button id="cut">Apply these settings</button></div>
    <div class="layer"><span role="button" tabindex="0" id="covered">Apply changes</span><div id="obstruction"></div></div>
    <div class="layer"><button id="reachable">Apply</button><div class="pass-through"></div></div>
    <button id="small" aria-label="Toggle">+</button>`, `
    #clip { width: 235px; }
    #cut { width: 220px; }
    .layer { position:relative; width:170px; height:44px; }
    .layer :is(button, [role=button]) { display:block; width:100%; height:100%; }
    .layer > div { position:absolute; inset:0; }
    .pass-through { pointer-events:none; }
    @media (max-width: 500px) {
      #clip { width:90px; overflow:hidden; }
      #obstruction { background:gray; }
      #small { min-height:0; width:8px; height:8px; padding:0; font-size:6px; }
    }
    @media (min-width: 501px) { #obstruction { pointer-events:none; } }
  `);
  const { display } = await validateUi(example(), html);
  const { issues, observations } = viewport(display, 480);
  assert.equal(observations.horizontalOverflowPx, 0);
  assert.deepEqual(issues.map(({ code, location }) => [code, location]), [
    ['control-clipped', '#cut'], ['control-obscured', '#covered'], ['control-small-target', '#small'],
  ]);
  assert.equal(issues[0].evidence.clipLocation, '#clip');
  assert.equal(issues[1].evidence.blockerLocation, '#obstruction');
  assert.equal(issues[2].evidence.widthPx, 8);
  assert.ok(issues.every(issue => issue.severity === 'advice' && issue.recommendation));
  assert.deepEqual(viewport(display, 760).issues, []);
});

test('layout samples wait for delayed resize rendering in the same loaded document', async () => {
  const html = page('<main id="resized"><button>Apply</button></main>', '', `
    const initialWidth = innerWidth;
    addEventListener('resize', () => {
      const resizedWidth = innerWidth;
      setTimeout(() => {
        if (resizedWidth !== innerWidth) return;
        document.querySelector('#resized').style.minWidth = initialWidth === 1440 && resizedWidth < 500 ? '630px' : '0';
        aisep.query('own');
      }, 65);
    });
  `);
  const { display, queries, commands } = await validateUi(example(), html);
  assert.ok(queries.length >= 3);
  assert.ok(queries.every(id => id === 'own'));
  assert.deepEqual(commands, []);
  assert.equal(viewport(display, 480).observations.horizontalOverflowPx, 150);
  assert.equal(viewport(display, 760).observations.horizontalOverflowPx, 0);
});

test('resize-time API calls remain covered by the existing contract validation', async () => {
  const html = page('<main><button>Apply</button></main>', '', `
    addEventListener('resize', () => aisep.query('undeclared-query'));
  `);
  await assert.rejects(() => validateUi(example(), html), /query.*undeclared-query/i);
});
