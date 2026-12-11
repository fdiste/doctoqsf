import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { convertDocx, buildLibrary } from '../src/index.js';

const dir = new URL('../examples/docx/', import.meta.url).pathname;
// The example surveys are kept out of version control (they contain real names);
// tests that need them are skipped when they are not present.
const HAVE = fs.existsSync(dir);
const t = (name, fn) => test(name, { skip: HAVE ? false : 'examples/ not present' }, fn);
const file = (prefix) => path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith(prefix)));
const NOW = new Date('2026-01-01T00:00:00');

async function convert(p, opts = {}) {
  return convertDocx(fs.readFileSync(p), { JSZip, DOMParser, fileName: path.basename(p), now: NOW, seed: 'test', ...opts });
}

function questions(survey) {
  return survey.blocks.flatMap((b) => b.elements.filter((e) => e.kind === 'q').map((e) => e.q));
}
const byTag = (survey, tag) => questions(survey).find((q) => q.tag === tag);
const byNum = (survey, n) => questions(survey).find((q) => q.docNumber === String(n));
const sq = (qsf, tag) => qsf.SurveyElements.find((e) => e.Element === 'SQ' && e.Payload.DataExportTag === tag).Payload;
const choiceTexts = (q, ids) => ids.map((id) => q.choices.find((c) => c.id === id).text);
const logicChoices = (survey, q) => q.logic.groups.flatMap((g) => g.items.map((it) => {
  const t = questions(survey).find((x) => x.key === it.q);
  return `${it.op === 'Selected' ? '' : '!'}${t.choices.find((c) => c.id === it.choice).text}`;
}));

t('every example document converts to a structurally valid .qsf', async () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.docx'))) {
    const { qsf, problems } = await convert(path.join(dir, f));
    assert.deepEqual(problems, [], f);
    assert.ok(qsf.SurveyElements.filter((e) => e.Element === 'SQ').length > 10, f);
    // round-trips as JSON
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(qsf)));
  }
});

t('Child Welfare: blocks, consent branch, logic and matrices match the real survey', async () => {
  const { survey, qsf } = await convert(file('Child_Welfare'));
  const names = survey.blocks.map((b) => b.name);
  for (const n of ['Background & Screening Questions', 'Child Welfare Knowledge', 'Financial Wellness/Strain', 'Demographics']) assert.ok(names.includes(n), n);

  const consent = byTag(survey, 'Consent');
  assert.equal(consent.required, 'on');
  assert.deepEqual(consent.choices.map((c) => c.recode), ['1', '0']);
  const flow = qsf.SurveyElements.find((e) => e.Element === 'FL').Payload.Flow;
  const branch = flow.find((f) => f.Type === 'Branch');
  assert.ok(branch && branch.Flow[0].Type === 'EndSurvey');
  assert.match(branch.BranchLogic['0']['0'].ChoiceLocator, /SelectableChoice\/2$/);

  // [if BSW]
  assert.deepEqual(logicChoices(survey, byNum(survey, 2)), ['Bachelors of Social Work (BSW)']);
  // [if non-IV-E above] -> certificate-only / none
  assert.equal(logicChoices(survey, byNum(survey, 6)).length, 3);
  assert.ok(logicChoices(survey, byNum(survey, 6)).every((t) => !/Title IV-E/.test(t)));
  // [for currently employed] / [for previously employed]
  assert.match(logicChoices(survey, byNum(survey, 9))[0], /currently employed/);
  assert.match(logicChoices(survey, byNum(survey, 10))[0], /previously been employed/);
  // [Title IV-E Only] -> program question, both IV-E choices
  const iv = logicChoices(survey, byNum(survey, 43));
  assert.equal(iv.length, 2);
  assert.ok(iv.every((t) => /Title IV-E Fellowship/.test(t)));

  const matrices = questions(survey).filter((q) => q.kind === 'matrix');
  assert.equal(matrices.length, 5);
  assert.equal(matrices[0].answers.length, 4);
  // "(reverse-coded)" note removed from the statement text
  assert.ok(matrices[1].choices.every((c) => !/reverse/i.test(c.text)));
  assert.ok(matrices[1].notes.some((n) => /reverse/i.test(n)) || matrices[1].choices.some((c) => c.notes.length));

  // Yes/No/Unsure recodes follow the house convention
  assert.deepEqual(byNum(survey, 2).choices.map((c) => c.recode), ['1', '0', '2']);
  // Exclusive "None of the above" in multi-select
  const q8 = byNum(survey, 8);
  assert.equal(q8.multi, true);
  assert.equal(q8.choices.at(-1).exclusive, true);
  assert.equal(sq(qsf, q8.tag).Choices['3'].ExclusiveAnswer, true);
  // open-ended designer note became a question
  assert.ok(questions(survey).some((q) => q.kind === 'te' && /We invite you to provide more information/.test(q.text)));
  // numeric + zip validation
  assert.equal(byNum(survey, 45).content, 'number');
  assert.equal(byNum(survey, 48).content, 'zip');
  assert.equal(sq(qsf, byNum(survey, 48).tag).Validation.Settings.Type, 'MinChar');
  assert.ok(byNum(survey, 45).notes.some((n) => /number validation/i.test(n)));
});

t('Child Welfare: the built-in library restores the variable names used in the real survey', async () => {
  const { survey } = await convert(file('Child_Welfare'));
  for (const t of ['PostBSW', 'FinSupport', 'Knowledge', 'Race', 'Zipcode']) assert.ok(byTag(survey, t), t);
  const k = byTag(survey, 'Knowledge');
  assert.equal(k.choices[0].name, 'KNOWMiTEAM');
});

t('Attorney survey: logic notes, choice-level logic, numeric entry, generated names', async () => {
  const { survey, qsf } = await convert(file('Public_Defender_Attorney'), { library: null });
  const q2 = byNum(survey, 2);
  assert.deepEqual(logicChoices(survey, q2).sort(), ['No', 'Partially']);
  const cost = q2.choices.find((c) => /Cost constraints/.test(c.text));
  assert.ok(cost.logic);
  assert.match(logicChoices(survey, { logic: cost.logic })[0], /MAC/);
  assert.ok(sq(qsf, q2.tag).Choices[String(cost.id)].DisplayLogic);
  for (const n of [11, 33, 34, 35]) assert.match(logicChoices(survey, byNum(survey, n))[0], /^Staff attorney/);
  assert.equal(byNum(survey, 13).content, 'number');
  // ordinal "No / Mostly no / Mostly yes / Yes" is not treated as a Yes/No question
  assert.deepEqual(byNum(survey, 12).choices.map((c) => c.recode), ['1', '2', '3', '4']);
  assert.deepEqual(byNum(survey, 1).choices.map((c) => c.recode), ['1', '2', '3']);
  assert.equal(byNum(survey, 8).kind, 'matrix');
  assert.equal(byNum(survey, 8).choices.length, 9);
  assert.equal(byNum(survey, 23).kind, 'form');
  // unique, descriptive generated names
  const tags = questions(survey).map((q) => q.tag);
  assert.equal(new Set(tags.map((t) => t.toLowerCase())).size, tags.length);
  assert.equal(byNum(survey, 36).tag, 'Race');
  assert.equal(byNum(survey, 24).tag, 'AddParalegals');
  // multi-select choices share the question stem
  const q2names = byNum(survey, 2).choices.map((c) => c.name);
  const stem = q2names[0].split('_')[0];
  assert.ok(q2names.every((n) => n.startsWith(`${stem}_`)) && byNum(survey, 2).tag.startsWith(stem), q2names.join());
  assert.equal(byNum(survey, 36).choices[1].name, 'Race_White');
  // a page break separates question 1 from the question that depends on it
  const block = survey.blocks.find((b) => b.elements.some((e) => e.q === q2));
  const i = block.elements.findIndex((e) => e.q === q2);
  assert.equal(block.elements[i - 1].kind, 'pb');
});

t('MDHHS: nested follow-ups, form fields and assumed Yes/No', async () => {
  const { survey } = await convert(file('MDHHS'));
  const tele = questions(survey).find((q) => /telehealth services on a regular basis/.test(q.text));
  assert.deepEqual(logicChoices(survey, tele), ['Yes']);
  const barriers = questions(survey).find((q) => /barriers your agency faces to provide supervision/.test(q.text));
  assert.ok(logicChoices(survey, barriers).every((t) => /^No/.test(t)));
  assert.equal(byNum(survey, 8).kind, 'form');
  assert.equal(byNum(survey, 14).kind, 'form');
  assert.equal(byNum(survey, 16).kind, 'mc'); // "Increase, please explain:" choices keep text boxes
  assert.ok(byNum(survey, 16).choices.every((c) => c.textEntry));
  assert.equal(byNum(survey, 5).choices[0].textEntry, true); // "Yes, what is the name of the program?"
  assert.equal(byNum(survey, 2).content, null); // "agency name" is not an age question
  assert.deepEqual(byNum(survey, 29).choices.map((c) => c.text), ['Yes', 'No']);
});

t('Farm Share: plain-paragraph choices and "skip to question 28"', async () => {
  const { survey } = await convert(file('OPEN_IN_WORD'));
  assert.equal(byNum(survey, 6).choices.length, 4);
  assert.equal(byNum(survey, 17).choices.length, 5);
  assert.equal(byNum(survey, 1).kind, 'form');
  assert.equal(byNum(survey, 3).kind, 'te');
  assert.equal(byNum(survey, 19).kind, 'matrix');
  assert.equal(byNum(survey, 19).choices.at(-1).textEntry, true);
  for (const n of [26, 27]) assert.deepEqual(logicChoices(survey, byNum(survey, n)), ['!No']);
  assert.equal(byNum(survey, 28).logic, null);
  assert.equal(byTag(survey, 'Consent').choices[1].endSurvey, true);
});

t('Client satisfaction: two-column item tables and positive-high recodes', async () => {
  const { survey } = await convert(file('Public_Defender_Client'));
  const m = questions(survey).filter((q) => q.kind === 'matrix');
  assert.equal(m.length, 2);
  assert.equal(m[0].choices.length, 5);
  assert.equal(m[0].answers[0].text, 'Strongly Agree');
  assert.equal(m[0].answers[0].recode, '5');
  assert.equal(m[0].answers[4].recode, '1');
  const sat = questions(survey).find((q) => /other support services/.test(q.text));
  assert.equal(sat.choices.length, 6);
  const race = questions(survey).find((q) => /race\/ethnicity/.test(q.text));
  assert.equal(race.multi, true);
  assert.ok(race.choices.find((c) => /not listed/.test(c.text)).textEntry);
  // option off: document order
  const { survey: s2 } = await convert(file('Public_Defender_Client'), { settings: { positiveHigh: false } });
  assert.equal(questions(s2).find((q) => q.kind === 'matrix').answers[0].recode, '1');
});

test('Recommended-format template: every marker is honoured', async () => {
  const { survey, qsf, problems } = await convert(new URL('../templates/Survey_Template.docx', import.meta.url).pathname, { library: null });
  assert.deepEqual(problems, []);
  assert.equal(survey.name, 'Survey Title Goes Here');
  assert.deepEqual(survey.blocks.map((b) => b.name), ['Introduction', 'Consent', 'Background', 'Knowledge and Attitudes', 'Your Experience', 'Thank You']);
  const tags = questions(survey).map((q) => q.tag);
  for (const t of ['Consent', 'DegreeProgram', 'PostBSW', 'Format', 'Employed', 'University', 'Knowledge', 'Satisfaction', 'Pantry', 'PantryUse', 'Staff', 'Age', 'Zip', 'Comments']) assert.ok(tags.includes(t), t);
  assert.deepEqual(logicChoices(survey, byTag(survey, 'PostBSW')), ['Bachelor of Social Work (BSW)']);
  assert.equal(byTag(survey, 'PostBSW').logic.fuzzy, false);
  assert.deepEqual(byTag(survey, 'Format').choices.map((c) => c.name), ['Format_InPerson', 'Format_Online', 'Format_Hybrid', 'Format_Other', 'Format_None']);
  assert.equal(byTag(survey, 'Format').choices[4].exclusive, true);
  assert.equal(byTag(survey, 'University').selector, 'DL');
  assert.deepEqual(byTag(survey, 'Knowledge').answers.map((a) => a.recode), ['1', '2', '3', '4']);
  assert.deepEqual(byTag(survey, 'Knowledge').choices.map((c) => c.name), ['KNOWModel', 'KNOWRisk', 'KNOWPrevention']);
  assert.deepEqual(byTag(survey, 'Satisfaction').choices.map((c) => c.recode), ['5', '4', '3', '2', '1', '99']);
  assert.deepEqual(logicChoices(survey, byTag(survey, 'PantryUse')), ['!No']);
  assert.equal(byTag(survey, 'Staff').kind, 'form');
  assert.equal(byTag(survey, 'Staff').content, 'number');
  assert.equal(byTag(survey, 'Age').content, 'number');
  assert.equal(byTag(survey, 'Comments').size, 'ML');
  assert.equal(byTag(survey, 'DegreeProgram').required, 'on');
  assert.equal(sq(qsf, 'University').Selector, 'DL');
  const ce = questions(survey).find((q) => /Which setting are you employed in/.test(q.text));
  assert.deepEqual(logicChoices(survey, ce), ['Yes']);
});

t('library learned from a .qsf supplies names and recodes', () => {
  const lib = buildLibrary([{ name: 'x', json: JSON.parse(fs.readFileSync(new URL('../examples/qsf/Anton_Art_Center_Gallery_Survey.qsf', import.meta.url), 'utf8')) }]);
  const e = lib.questions.find((q) => q.tag === 'Company');
  assert.ok(e);
  assert.deepEqual(e.recodes, ['0', '1', '3', '5']);
  assert.ok(lib.rows['come to a future exhibit']);
});

t('every variable name fits the 20-character Qualtrics limit', async () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.docx'))) {
    for (const library of [undefined, null]) {
      const { qsf, problems } = await convert(path.join(dir, f), { library });
      assert.deepEqual(problems, [], f);
      for (const e of qsf.SurveyElements.filter((x) => x.Element === 'SQ')) {
        const p = e.Payload;
        const names = [p.DataExportTag, ...Object.values(p.ChoiceDataExportTags || {}), ...Object.values(p.VariableNaming || {})];
        for (const n of names) assert.ok(n.length <= 20, `${f}: ${n}`);
      }
    }
  }
});

t('naming=numbers uses document question numbers', async () => {
  const { survey } = await convert(file('Public_Defender_Attorney'), { library: null, settings: { naming: 'numbers' } });
  assert.equal(byNum(survey, 7).tag, 'Q7');
});
