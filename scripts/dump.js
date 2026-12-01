import fs from 'node:fs';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { readDocx } from '../src/docx.js';
const { items } = await readDocx(fs.readFileSync(process.argv[2]), { JSZip, DOMParser });
for (const it of items) {
  if (it.type === 'table') { console.log('TABLE', it.rows.map(r => r.map(c => c.text.replace(/\n/g,' / ').slice(0,25)).join(' | ')).join('\n      ')); continue; }
  if (!it.text.trim()) continue;
  const f = [it.heading ? 'H'+it.heading : '', it.list ? `L${it.list.ilvl}:${it.list.fmt}:${it.list.label}` : '', it.runs.every(r=>r.bold||!r.text.trim())?'B':'', it.runs.every(r=>r.italic||!r.text.trim())?'I':'', it.runs.some(r=>r.highlight)?'HL':''].filter(Boolean).join(',');
  console.log(`[${f}]`, it.text.slice(0, 90).replace(/\n/g,'⏎'));
}
