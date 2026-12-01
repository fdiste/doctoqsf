#!/usr/bin/env node
// Command line: node cli.js survey.docx [more.docx ...] [-o out_dir] [--library past.qsf ...]
//               [--naming numbers] [--required on|request|off] [--na-recode 99] [--no-reverse] [--report]
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { convertDocx, DEFAULT_SETTINGS } from './src/index.js';
import { reportText } from './src/report.js';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) {
  console.log(`doctoqsf — convert Word survey drafts to Qualtrics .qsf files

Usage: node cli.js <survey.docx> [...] [options]

Options:
  -o, --out <dir>          where to write the .qsf files (default: next to each .docx)
  --library <file.qsf>     learn variable names / recodes from a past survey (repeatable)
  --no-builtin-library     do not use the bundled example surveys as a naming library
  --naming numbers         name questions Q1, Q2 ... instead of descriptive names
  --required on|request|off   default response requirement (default: off)
  --na-recode <value>      recode for N/A, Don't know, Prefer not to answer (default: keep position)
  --no-reverse             keep document order for recodes of "most positive first" scales
  --no-consent-branch      do not end the survey when consent is declined
  --report                 print a review report of what was detected
`);
  process.exit(0);
}

const files = [];
const libs = [];
const settings = { ...DEFAULT_SETTINGS };
let out = null;
let report = false;
let builtin = true;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-o' || a === '--out') out = args[++i];
  else if (a === '--library') libs.push(args[++i]);
  else if (a === '--no-builtin-library') builtin = false;
  else if (a === '--naming') settings.naming = args[++i];
  else if (a === '--required') settings.required = args[++i];
  else if (a === '--na-recode') settings.naRecode = args[++i];
  else if (a === '--no-reverse') settings.positiveHigh = false;
  else if (a === '--no-consent-branch') settings.consentBranch = false;
  else if (a === '--report') report = true;
  else files.push(a);
}

const extraQsfs = libs.map((f) => ({ name: path.basename(f, '.qsf'), json: JSON.parse(fs.readFileSync(f, 'utf8')) }));
let failed = false;
for (const f of files) {
  const { survey, qsf, problems } = await convertDocx(fs.readFileSync(f), {
    JSZip, DOMParser, fileName: path.basename(f), settings, extraQsfs, library: builtin ? undefined : null,
  });
  const dest = path.join(out || path.dirname(f), `${path.basename(f, path.extname(f))}.qsf`);
  if (out) fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(dest, JSON.stringify(qsf));
  const nq = qsf.SurveyElements.filter((e) => e.Element === 'SQ').length;
  console.log(`✔ ${path.basename(f)} -> ${dest}  (${survey.blocks.length} blocks, ${nq} questions)`);
  if (report) console.log(reportText(survey));
  for (const p of problems) { console.log(`  ✖ ${p}`); failed = true; }
}
process.exit(failed ? 1 : 0);
