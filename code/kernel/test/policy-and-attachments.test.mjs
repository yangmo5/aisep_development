import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_RUNTIME_POLICY,
  loadRuntimePolicy,
  normalizeRuntimePolicy,
  saveRuntimePolicy,
} from '../../server/policy.mjs';
import {
  ingestProjectAttachment,
  loadTurnAttachments,
  readAttachmentIndex,
  resolveAttachmentFile,
} from '../../server/skills/document-skill.mjs';
import { createMeter } from '../gen/usage.mjs';

function makeTmpDir(prefix = 'aisep-wave1-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function tinyPngBase64() {
  // 1x1 red PNG
  return 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
}

test('runtime-policy: load, normalize, save & hot-reload roundtrip', () => {
  const tmp = makeTmpDir('aisep-policy-');
  const policyFile = path.join(tmp, 'runtime-policy.json');
  try {
    const initial = loadRuntimePolicy(policyFile);
    assert.equal(initial.schema, 'aisep-runtime-policy/1');
    assert.equal(initial.attachments.requireTextWithAttachments, true);
    assert.equal(initial.routing.triageEffort, 'off');

    const saved = saveRuntimePolicy({
      attachments: { maxPerTurn: 8, maxPdfVisualPages: 6 },
      routing: { maxSelfHealRounds: 3, teamworkMinModules: 3 },
      skills: [
        { id: 'pdf-reader', name: 'PDF 阅读器', kind: 'document', enabled: false, extensions: ['.pdf'] },
      ],
    }, policyFile);

    assert.equal(saved.attachments.maxPerTurn, 8);
    assert.equal(saved.attachments.maxPdfVisualPages, 6);
    assert.equal(saved.routing.maxSelfHealRounds, 3);
    assert.equal(saved.routing.teamworkMinModules, 3);
    assert.equal(saved.skills.length, 1);
    assert.equal(saved.skills[0].enabled, false);

    // Hot-reload from disk
    const reloaded = loadRuntimePolicy(policyFile);
    assert.deepEqual(reloaded, saved);

    // Out-of-range values clamp cleanly
    const clamped = normalizeRuntimePolicy({
      attachments: { maxPerTurn: 999, maxImageMB: -5 },
      routing: { triageEffort: 'invalid' },
    }, DEFAULT_RUNTIME_POLICY);
    assert.equal(clamped.attachments.maxPerTurn, 20);
    assert.equal(clamped.attachments.maxImageMB, 1);
    assert.equal(clamped.routing.triageEffort, 'off');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('document-skill: ingests PNG, TXT/CSV, text PDF, scanned PDF (PyMuPDF vision), DOCX & XLSX', () => {
  const tmp = makeTmpDir('aisep-att-');
  const fixtureDir = path.join(tmp, 'fixtures');
  const projectDir = path.join(tmp, 'project');
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });

  // Generate real PDF (text), scanned PDF (image-only), DOCX, and XLSX via Python stdlib + PyMuPDF
  const pyGen = `
import os, sys, zipfile, base64, fitz
out = sys.argv[1]

# 1. Text PDF
doc = fitz.open()
page = doc.new_page()
page.insert_text((72, 72), "AISEP ERP Procurement Spec\\nBudget limit: 50000\\nApproval required above 10000")
doc.save(os.path.join(out, "spec.pdf"))
doc.close()

# 2. Scanned (image-only) PDF
png_bytes = base64.b64decode("${tinyPngBase64()}")
sdoc = fitz.open()
spage = sdoc.new_page(width=200, height=200)
spage.insert_image(fitz.Rect(10, 10, 190, 190), stream=png_bytes)
sdoc.save(os.path.join(out, "scanned.pdf"))
sdoc.close()

# 3. Minimal valid DOCX
docx_xml = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Warehouse SOP Document</w:t></w:r></w:p>
    <w:p><w:r><w:t>Stock must never go negative.</w:t></w:r></w:p>
  </w:body>
</w:document>'''
with zipfile.ZipFile(os.path.join(out, "sop.docx"), "w") as z:
    z.writestr("word/document.xml", docx_xml)

# 4. Minimal valid XLSX
ss_xml = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t>SKU</t></si>
  <si><t>Price</t></si>
  <si><t>Bolt-M8</t></si>
</sst>'''
sheet_xml = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row>
  </sheetData>
</worksheet>'''
with zipfile.ZipFile(os.path.join(out, "bom.xlsx"), "w") as z:
    z.writestr("xl/sharedStrings.xml", ss_xml)
    z.writestr("xl/worksheets/sheet1.xml", sheet_xml)
`;
  execFileSync('python', ['-c', pyGen, fixtureDir], { encoding: 'utf8' });

  try {
    const policy = loadRuntimePolicy();

    // 1. PNG image
    const pngMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'ui-sketch.png',
      dataUrl: `data:image/png;base64,${tinyPngBase64()}`,
      policy,
    });
    assert.equal(pngMeta.kind, 'image');
    assert.equal(pngMeta.skill, 'vision-image');
    const resolvedPng = resolveAttachmentFile(projectDir, pngMeta.id);
    assert.ok(resolvedPng && fs.existsSync(resolvedPng.fullPath));

    // 2. CSV / Text
    const csvMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'roles.csv',
      dataBase64: Buffer.from('role,permission\nbuyer,create_po\nfinance,approve_po\n', 'utf8').toString('base64'),
      policy,
    });
    assert.equal(csvMeta.kind, 'document');
    assert.equal(csvMeta.skill, 'text-reader');
    assert.ok(csvMeta.extractedFile);

    // 3. Text PDF
    const pdfMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'spec.pdf',
      dataBase64: fs.readFileSync(path.join(fixtureDir, 'spec.pdf')).toString('base64'),
      policy,
    });
    assert.equal(pdfMeta.kind, 'document');
    assert.equal(pdfMeta.skill, 'pdf-reader');
    assert.equal(pdfMeta.pages, 1);

    // 4. Scanned PDF -> automatic PNG rasterization via PyMuPDF
    const scannedMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'scanned.pdf',
      dataBase64: fs.readFileSync(path.join(fixtureDir, 'scanned.pdf')).toString('base64'),
      policy,
    });
    assert.equal(scannedMeta.kind, 'document');
    assert.equal(scannedMeta.scanned, true);
    assert.ok(Array.isArray(scannedMeta.visualPages) && scannedMeta.visualPages.length >= 1, 'scanned PDF should produce visual PNG pages');

    // 5. DOCX
    const docxMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'sop.docx',
      dataBase64: fs.readFileSync(path.join(fixtureDir, 'sop.docx')).toString('base64'),
      policy,
    });
    assert.equal(docxMeta.kind, 'document');
    assert.equal(docxMeta.skill, 'office-reader');
    assert.ok(docxMeta.extractedFile);

    // 6. XLSX
    const xlsxMeta = ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'bom.xlsx',
      dataBase64: fs.readFileSync(path.join(fixtureDir, 'bom.xlsx')).toString('base64'),
      policy,
    });
    assert.equal(xlsxMeta.kind, 'document');
    assert.equal(xlsxMeta.skill, 'office-reader');
    assert.ok(xlsxMeta.extractedFile);

    // Index persistence check
    const index = readAttachmentIndex(projectDir);
    assert.equal(index.length, 6);

    // Turn loader packages text blocks + image_url data URLs (PNG + scanned PDF page!)
    const loaded = loadTurnAttachments(projectDir, [
      pngMeta.id,
      csvMeta.id,
      pdfMeta.id,
      scannedMeta.id,
      docxMeta.id,
      xlsxMeta.id,
    ]);
    assert.equal(loaded.records.length, 6);
    assert.ok(loaded.imageDataUrls.length >= 2, 'should include both PNG and scanned PDF visual page');
    assert.ok(loaded.imageDataUrls.every((img) => typeof img.url === 'string' && img.url.startsWith('data:image/')));
    const combinedDocs = loaded.documentBlocks.join('\n\n');
    assert.match(combinedDocs, /Procurement Spec/);
    assert.match(combinedDocs, /50000/);
    assert.match(combinedDocs, /Warehouse SOP Document/);
    assert.match(combinedDocs, /never go negative/);
    assert.match(combinedDocs, /Bolt-M8/);
    assert.match(combinedDocs, /42/);
    assert.match(combinedDocs, /buyer,create_po/);

    // Unsupported extension rejected cleanly
    assert.throws(() => ingestProjectAttachment({
      projectDir,
      projectId: 'p_test',
      name: 'malware.exe',
      dataBase64: Buffer.from('MZ').toString('base64'),
      policy,
    }), /不支持的文件类型/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('usage meter: forwards multimodal images as OpenAI image_url content blocks', async () => {
  const tmp = makeTmpDir('aisep-mm-');
  const seenTurns = [];
  const fakeClient = {
    model: 'deepseek-flash',
    async chat(turns) {
      seenTurns.push(turns);
      return {
        content: JSON.stringify({ ok: true }),
        finishReason: 'stop',
        usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 },
      };
    },
  };
  try {
    const meter = createMeter(tmp, fakeClient);
    const call = meter.forLevel('test');
    const imgUrl = `data:image/png;base64,${tinyPngBase64()}`;
    await call('intake', 'Review attached wireframe', { prompt: 'Build ERP' }, 0, {
      images: [{ name: 'wireframe.png', url: imgUrl }],
    });
    assert.equal(seenTurns.length, 1);
    const userMsg = seenTurns[0].find((m) => m.role === 'user');
    assert.ok(Array.isArray(userMsg.content), 'multimodal user content should be an array');
    assert.equal(userMsg.content[0].type, 'text');
    assert.equal(userMsg.content[1].type, 'image_url');
    assert.equal(userMsg.content[1].image_url.url, imgUrl);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
