import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { convertDocx } from '../src/index.js';
for (const f of process.argv.slice(2)) {
  const { survey } = await convertDocx(fs.readFileSync(f), { JSZip, DOMParser, fileName: path.basename(f), library: null });
  console.log('##', path.basename(f).slice(0, 30));
  for (const b of survey.blocks) for (const e of b.elements) if (e.kind === 'q' && e.q.kind !== 'db') {
    const q = e.q;
    const items = (q.kind === 'matrix' || q.multi) ? ' | ' + q.choices.map((c) => c.name).join(', ') : '';
    console.log(`  ${q.tag.padEnd(26)} ${q.text.slice(0, 60).replace(/\s+/g, ' ')}${items.slice(0, 160)}`);
  }
}
