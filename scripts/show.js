import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { readDocx } from '../src/docx.js';
import { interpret } from '../src/interpret.js';
let post = null;
try { post = (await import('../src/enrich.js')).enrich; } catch {}
const f = process.argv[2];
const doc = await readDocx(fs.readFileSync(f), { JSZip, DOMParser });
let s = interpret(doc, { fileName: path.basename(f) });
const { BUILTIN_LIBRARY } = await import('../src/library-data.js');
if (post && !process.env.RAW) s = post(s, { library: process.env.NOLIB ? null : BUILTIN_LIBRARY });
console.log('SURVEY:', s.name);
for (const b of s.blocks) {
  console.log(`\n== BLOCK: ${b.name}`);
  for (const el of b.elements) {
    if (el.kind === 'pb') { console.log('   --- page break'); continue; }
    const q = el.q;
    const typ = q.kind + (q.selector ? '/' + q.selector : '') + (q.size ? '/' + q.size : '') + (q.content ? '/' + q.content : '');
    console.log(`  [${q.docNumber ?? '-'}] ${q.tag ?? ''} <${typ}> ${q.text.slice(0, 80).replace(/\n/g, ' ')}`);
    if (q.answers.length) console.log('      scale:', q.answers.map(a => a.text + (a.recode != null ? '=' + a.recode : '')).join(' | '));
    for (const c of q.choices) console.log(`      - ${c.text.slice(0, 60)}${c.recode != null ? ' =' + c.recode : ''}${c.name ? ' {' + c.name + '}' : ''}${c.textEntry ? ' [TE]' : ''}${c.exclusive ? ' [EXCL]' : ''}${c.logicRaw.length ? ' [LOGIC ' + c.logicRaw + ']' : ''}${c.skipTo ? ' [SKIP→' + c.skipTo + ']' : ''}${c.logicText ? ' {show: ' + c.logicText + '}' : ''}`);
    if (q.rawLogic.length || q.logicText) console.log('      logic:', q.rawLogic.join(' ; '), '=>', q.logicText ?? '');
    if (q.parentKey) console.log('      nested under', q.parentKey, 'choice', q.parentChoice && q.parentChoice.text);
    for (const w of q.warnings) console.log('      ! ' + w);
    for (const n of q.notes) console.log('      note: ' + n);
  }
}
for (const w of s.warnings) console.log('WARN', w);
