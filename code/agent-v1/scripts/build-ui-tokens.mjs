import fs from 'node:fs';

const source = new URL('../ui/shared/design-tokens.json', import.meta.url);
const output = new URL('../ui/shared/design-tokens.css', import.meta.url);
const tokens = JSON.parse(fs.readFileSync(source, 'utf8'));
const css = [
  '/* Generated from design-tokens.json. Run node scripts/build-ui-tokens.mjs. */',
  ':root {',
  ...Object.entries(tokens).map(([key, value]) => `  --se-${key}: ${value};`),
  '}', '',
].join('\n');

if (process.argv.includes('--check')) {
  if (fs.readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== css) {
    throw new Error('Shared CSS is stale. Run node agent-v1/scripts/build-ui-tokens.mjs from code/.');
  }
  console.log(`Verified ${Object.keys(tokens).length} shared design tokens.`);
} else {
  fs.writeFileSync(output, css);
}
