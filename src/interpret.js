// Turns the flat list of Word paragraphs/tables into a survey model:
//   survey = { name, blocks: [{ key, name, elements: [{kind:'q', q} | {kind:'pb'}] }], warnings }
// Explicit markers from the recommended format ([Multi], {VarName}, [If Q3 = Yes], [=5] ...)
// take priority; otherwise layout heuristics drawn from real survey drafts are used.

import { plain, isAll, cutRanges, trimRuns, runsToHtml, normalize, wordCount, htmlToText } from './text.js';

// ---------------------------------------------------------------- directives

const TYPE_DIRECTIVES = [
  [/^(single|single[- ]answer|single[- ]select|mc|multiple choice|radio)$/i, { kind: 'mc', multi: false }],
  [/^(multi|multiple|multi[- ]select|multiple[- ]answer|select all( that apply)?|check all( that apply)?|checkbox(es)?)$/i, { kind: 'mc', multi: true }],
  [/^(dropdown|drop[- ]down( list)?)$/i, { kind: 'mc', selector: 'DL' }],
  [/^(text|short text|text box|single line)$/i, { kind: 'te', size: 'SL' }],
  [/^(text entry|open text entry)$/i, { kind: 'te' }],
  [/^(essay|long text|paragraph|multi[- ]line|open[- ]ended|open text|comment box)$/i, { kind: 'te', size: 'ML' }],
  [/^(number|numeric|numeric entry|number entry|integer)$/i, { kind: 'te', size: 'SL', content: 'number' }],
  [/^(email|email address)$/i, { kind: 'te', size: 'SL', content: 'email' }],
  [/^(zip|zip ?code|postal code)$/i, { kind: 'te', size: 'SL', content: 'zip' }],
  [/^(form|form fields?)$/i, { kind: 'form' }],
  [/^(matrix|grid|likert matrix)$/i, { kind: 'matrix' }],
  [/^(descriptive|descriptive text|text block|intro|instructions?|display text)$/i, { kind: 'db' }],
  [/^(constant sum|sum to 100|percent(age)? split)$/i, { kind: 'cs' }],
];

const REQUIRED_RE = /^(required|force response|force|mandatory)$/i;
const REQUEST_RE = /^(request response|request|soft required)$/i;
const IGNORE_RE = /^(all|everyone|all respondents|optional)$/i;
const LOGIC_RE = /^(if|show if|display if|ask if|only if|for|visible to|shown? to|ask|display|only)\b|\bonly$|^show\b|^hide\b/i;

function classifyDirective(raw) {
  const d = raw.trim().replace(/\s+/g, ' ');
  if (!d) return null;
  if (IGNORE_RE.test(d)) return { type: 'ignore' };
  if (/^note\s*:/i.test(d) || /^(programmer|prog|designer|internal) note\b/i.test(d)) return { type: 'note', text: d.replace(/^[^:]*:\s*/, '') };
  if (/^page ?break$/i.test(d)) return { type: 'pagebreak' };
  if (/^block\s*:/i.test(d)) return { type: 'block', name: d.replace(/^block\s*:\s*/i, '') };
  if (/^=\s*-?\d+(\.\d+)?$/.test(d)) return { type: 'recode', value: d.replace(/^=\s*/, '') };
  if (/^(recode|value|code)\s*[:=]?\s*-?\d+$/i.test(d)) return { type: 'recode', value: d.match(/-?\d+$/)[0] };
  if (/^(exclusive|exclusive answer|none option)$/i.test(d)) return { type: 'exclusive' };
  if (/^(specify|text entry box|with text( box)?|allow text|write[- ]in)$/i.test(d)) return { type: 'textentry' };
  if (/^(end survey|end of survey|skip to end( of survey)?|terminate|screen ?out)$/i.test(d)) return { type: 'endsurvey' };
  let m = d.match(/^(skip|go|jump) to (question |q)?(\S+)$/i);
  if (m) return { type: 'skip', target: m[3] };
  if (/^randomi[sz]e( choices| order)?$/i.test(d)) return { type: 'randomize' };
  if (REQUIRED_RE.test(d)) return { type: 'required', value: 'on' };
  if (REQUEST_RE.test(d)) return { type: 'required', value: 'request' };
  m = d.match(/^(?:var(?:iable)?|tag|name)\s*[:=]\s*(.+)$/i);
  if (m) return { type: 'tag', value: m[1].trim() };
  m = d.match(/^(?:columns?)\s*[:=]?\s*(\d+)$/i);
  if (m) return { type: 'columns', value: Number(m[1]) };
  m = d.match(/^(?:min(?:imum)?\s*(\d+)\s*,?\s*)?max(?:imum)?\s*(\d+)\s*(choices|selections)?$/i);
  if (m) return { type: 'range', min: m[1] || null, max: m[2] };
  m = d.match(/^sum(?: to)?\s*(\d+)$/i);
  if (m) return { type: 'type', value: { kind: 'cs', total: m[1] } };
  for (const [re, v] of TYPE_DIRECTIVES) if (re.test(d)) return { type: 'type', value: v };
  if (/^(text entry|numeric entry|number entry|open[- ]ended|list ranged?)$/i.test(d)) return { type: 'type', value: { kind: 'te' } };
  if (LOGIC_RE.test(d) || /^(if|for)\s/i.test(d)) return { type: 'logic', text: d };
  return { type: 'unknown', text: d };
}

/**
 * Pull [directives] and a {VarName} out of a run list.
 * Returns { runs (cleaned), directives: [...], tag, unknown: [...] }.
 * Unknown bracket text (e.g. "[insert school name]") is left in place.
 */
function extractDirectives(runs) {
  const text = plain(runs);
  const ranges = [];
  const directives = [];
  let tag = null;
  const bracket = /\[([^\[\]]{1,200})\]/g;
  let m;
  while ((m = bracket.exec(text))) {
    const d = classifyDirective(m[1]);
    if (!d || d.type === 'unknown') continue;
    ranges.push([m.index, m.index + m[0].length]);
    if (d.type === 'tag') tag = d.value;
    else directives.push(d);
  }
  const curly = /\{([A-Za-z_][A-Za-z0-9_.\-]{0,39})\}/g;
  while ((m = curly.exec(text))) {
    ranges.push([m.index, m.index + m[0].length]);
    tag = m[1];
  }
  // Highlighted / plain parenthetical notes for the analyst, e.g. "(reverse-coded)".
  const notes = [];
  const paren = /\(\s*(reverse[- ]?(coded|scored|code)|r)\s*\)/gi;
  while ((m = paren.exec(text))) {
    ranges.push([m.index, m.index + m[0].length]);
    notes.push(m[1].toLowerCase().startsWith('r') && m[1].length === 1 ? 'reverse-coded' : m[1]);
  }
  for (const n of notes) directives.push({ type: 'note', text: /^reverse/i.test(n) ? 'Reverse-coded item' : n });
  let out = cutRanges(runs, ranges);
  out = trimRuns(out);
  return { runs: out, directives, tag };
}

// ---------------------------------------------------------------- line model

const UNDERSCORE_RE = /^[\s_—–.-]*_{3,}[\s_.-]*$/;
const TEXT_NUM_RE = /^\s*(?:q(?:uestion)?\s*)?(\d+[a-z]?)\s*[.):]\s+/i;
const CHOICE_LETTER_RE = /^\s*\(?([a-z])[.)]\s+/i; // a. / a) / (a) typed by hand
const BULLET_CHAR_RE = /^\s*[•●○□☐☑▪◦‣⁃∙o\-–*]\s+/;

function isChoiceFmt(fmt) {
  return fmt === 'bullet' || /letter|roman/i.test(fmt || '') || fmt === 'none';
}

function prepLine(p) {
  const raw = p.runs;
  const text = plain(raw).replace(/ /g, ' ');
  const trimmed = text.trim();
  const line = {
    src: p,
    text: trimmed,
    runs: trimRuns(raw),
    list: p.list,
    heading: p.heading,
    isTitle: p.isTitle,
    bold: isAll(raw, 'bold'),
    italic: isAll(raw, 'italic'),
    highlight: raw.some((r) => r.highlight && r.text.trim()),
    strike: isAll(raw, 'strike'),
    underscore: UNDERSCORE_RE.test(trimmed),
    textNumber: null,
    typedChoice: false,
    comments: p.comments || [],
  };
  if (!p.list) {
    const m = TEXT_NUM_RE.exec(trimmed);
    if (m && !/^\d+\s*[.):]\s*\d/.test(trimmed)) {
      line.textNumber = m[1];
      line.runs = trimRuns(cutRanges(line.runs, [[0, plain(line.runs).indexOf(m[0].trim()) + m[0].trim().length]]));
    } else if (CHOICE_LETTER_RE.test(trimmed) && wordCount(trimmed) <= 25) {
      const mm = CHOICE_LETTER_RE.exec(plain(line.runs));
      line.typedChoice = true;
      line.runs = trimRuns(cutRanges(line.runs, [[0, mm[0].length]]));
    } else if (BULLET_CHAR_RE.test(trimmed)) {
      const mm = BULLET_CHAR_RE.exec(plain(line.runs));
      line.typedChoice = true;
      line.runs = trimRuns(cutRanges(line.runs, [[0, mm[0].length]]));
    }
  }
  line.text = plain(line.runs).trim();
  return line;
}

// ---------------------------------------------------------------- model builders

let keySeq = 0;
function newQuestion(fields) {
  keySeq += 1;
  return {
    key: `q${keySeq}`,
    docNumber: null,
    kind: null, // mc | matrix | te | form | db | cs
    multi: false,
    selector: null,
    size: null, // SL | ML | ESTB  (text entry)
    content: null, // number | email | zip
    textRuns: [],
    html: '',
    text: '',
    instructions: [],
    tag: null,
    tagSource: null,
    choices: [],
    answers: [],
    required: null,
    logic: null,
    rawLogic: [],
    randomize: false,
    columns: null,
    total: null,
    range: null,
    notes: [],
    warnings: [],
    parentKey: null,
    parentChoice: null,
    level: -1,
    choiceLevel: null,
    plainChoicesOk: false,
    underscoreLines: 0,
    explicitType: null,
    endSurveyChoices: [],
    skips: [],
    ...fields,
  };
}

function newChoice(runs, extra = {}) {
  const { runs: clean, directives, tag } = extractDirectives(runs);
  const c = {
    id: null,
    runs: clean,
    text: '',
    html: '',
    recode: null,
    name: tag || null,
    textEntry: false,
    exclusive: false,
    italic: isAll(clean, 'italic'),
    logicRaw: [],
    logic: null,
    skipTo: null,
    endSurvey: false,
    notes: [],
    ...extra,
  };
  for (const d of directives) {
    if (d.type === 'recode') c.recode = d.value;
    else if (d.type === 'exclusive') c.exclusive = true;
    else if (d.type === 'textentry') c.textEntry = true;
    else if (d.type === 'logic') c.logicRaw.push(d.text);
    else if (d.type === 'endsurvey') c.endSurvey = true;
    else if (d.type === 'skip') c.skipTo = d.target;
    else if (d.type === 'note') c.notes.push(d.text);
  }
  finishChoiceText(c);
  return c;
}

function finishChoiceText(c) {
  let runs = c.runs;
  let text = plain(runs);
  // Skip instructions written next to an answer: "No  skip to question 28."
  const skipRe = /[\s(\-–—]*\b(?:please\s+)?(?:skip|go|jump)\s+to\s+(?:question\s+|q\s*)?(\d+[a-z]?)\b[.)]*\s*$/i;
  let m = skipRe.exec(text);
  if (m) {
    c.skipTo = c.skipTo || m[1];
    runs = trimRuns(cutRanges(runs, [[m.index, text.length]]));
    text = plain(runs);
  }
  m = /[\s(\-–—]*\b(?:please\s+)?(?:continue|proceed)\s+(?:to|with)\s+the\s+next\s+question[.)]*\s*$/i.exec(text);
  if (m) {
    runs = trimRuns(cutRanges(runs, [[m.index, text.length]]));
    text = plain(runs);
  }
  m = /[\s(\-–—]*\b(?:end|terminate|exit)\s+(?:the\s+)?survey[.)]*\s*$/i.exec(text);
  if (m && wordCount(text) > 3) {
    c.endSurvey = true;
    runs = trimRuns(cutRanges(runs, [[m.index, text.length]]));
    text = plain(runs);
  }
  // Recode written as "Strongly agree (5)" or "Strongly agree = 5"
  m = /\s*(?:\(\s*(-?\d+)\s*\)|=\s*(-?\d+))\s*$/.exec(text);
  if (m && c.recode == null && wordCount(text) > 1) {
    c.recodeCandidate = m[1] || m[2];
    c.recodeCandidateRange = [m.index, text.length];
  }
  // Fill-in blanks: "Other: ________"
  if (/_{2,}/.test(text)) {
    c.textEntry = true;
    const ranges = [];
    const re = /\s*_{2,}\s*/g;
    let mm;
    while ((mm = re.exec(text))) ranges.push([mm.index, mm.index + mm[0].length]);
    runs = trimRuns(cutRanges(runs, ranges));
    text = plain(runs);
  }
  c.runs = runs;
  c.text = text.replace(/\s+/g, ' ').trim();
  c.html = runsToHtml(runs);
  if (!c.textEntry && looksLikeSpecify(c.text)) c.textEntry = true;
}

export function looksLikeSpecify(t) {
  return /^other\s*($|[:(,\-–—]|\s+\(|please)/i.test(t)
    || /:\s*$/.test(t)
    || (/\?\s*$/.test(t) && /^(yes|no|other)\b/i.test(t))
    || /\bplease\s+(specify|describe|explain|list)\b|\(specify\)|\bself[- ]describe\b|\bnot listed\b/i.test(t);
}

function applyQuestionDirectives(q, directives) {
  for (const d of directives) {
    switch (d.type) {
      case 'type': {
        // Markers combine: [Form] [Number] -> form fields with number validation.
        const prev = q.explicitType;
        const v = d.value;
        if (prev && prev.kind && prev.kind !== 'te' && v.kind === 'te' && v.content) q.explicitType = { ...prev, content: v.content };
        else if (prev && prev.kind === 'te' && prev.content && v.kind && v.kind !== 'te') q.explicitType = { ...v, content: prev.content };
        else q.explicitType = { ...(prev || {}), ...v };
        break;
      }
      case 'required': q.required = d.value; break;
      case 'logic': q.rawLogic.push(d.text); break;
      case 'note': q.notes.push(d.text); break;
      case 'randomize': q.randomize = true; break;
      case 'columns': q.columns = d.value; break;
      case 'range': q.range = { min: d.min, max: d.max }; break;
      default: break;
    }
  }
}

function setQuestionText(q, runs) {
  const { runs: clean, directives, tag } = extractDirectives(runs);
  applyQuestionDirectives(q, directives);
  if (tag) { q.tag = tag; q.tagSource = 'document'; }
  // "[text entry]" style hints written inline
  q.textRuns = clean;
  q.text = plain(clean).replace(/\s+/g, ' ').trim();
  q.html = runsToHtml(clean);
  return directives;
}

// ---------------------------------------------------------------- tables

function cellText(cell) {
  return cell.paras.map((p) => plain(p.runs)).join('\n').trim();
}

function cellRuns(cell) {
  const runs = [];
  cell.paras.forEach((p, i) => {
    if (i) runs.push({ text: '\n', bold: false, italic: false, underline: false, highlight: false });
    runs.push(...p.runs);
  });
  return trimRuns(runs);
}

function expandRow(row) {
  const out = [];
  for (const c of row) {
    out.push(c);
    for (let i = 1; i < (c.span || 1); i++) out.push({ paras: [], text: '', span: 1, ghost: true });
  }
  return out;
}

const MARK_RE = /^[\s☐☑☒□○◯●•o0Xx✓✔()\[\]_-]*$/;

function classifyTable(t) {
  const rows = t.rows.map(expandRow).filter((r) => r.some((c) => cellText(c)));
  if (!rows.length) return { type: 'empty' };
  const width = Math.max(...rows.map((r) => r.length));
  if (width === 1) {
    return { type: 'text', rows };
  }
  const head = rows[0].map(cellText);
  const h0 = normalize(head[0]);
  // "Survey Item | Response Options" layout
  if (width === 2 && /item|question|statement/.test(h0) && /response|option|answer|choice|scale/.test(normalize(head[1]))) {
    return { type: 'itemlist', rows: rows.slice(1) };
  }
  // Matrix: header row of scale points, first column statements, body cells empty/marks.
  const body = rows.slice(1);
  const scale = head.slice(1).filter((h) => h);
  const bodyEmpty = body.every((r) => r.slice(1).every((c) => MARK_RE.test(cellText(c))));
  if (body.length && scale.length >= 1 && bodyEmpty && (!head[0] || wordCount(head[0]) <= 6)) {
    return { type: scale.length === 1 ? 'formtable' : 'matrix', head: rows[0], body, rows };
  }
  if (width === 2 && body.length >= 1 && rows.every((r) => !cellText(r[1]) || MARK_RE.test(cellText(r[1])))) {
    return { type: 'formtable', head: null, body: rows, rows };
  }
  return { type: 'unknown', rows };
}

// ---------------------------------------------------------------- interpreter

function isHeaderLine(line) {
  if (line.list || !line.text) return false;
  if (line.textNumber) return false;
  if (line.heading >= 1 && line.heading <= 4) return true;
  if (line.isTitle) return true;
  if (!line.bold) return false;
  const t = line.text;
  if (wordCount(t) > 12) return false;
  if (/[?!]$/.test(t)) return false;
  if (/\.$/.test(t) && wordCount(t) > 5) return false;
  if (/_{3,}/.test(t)) return false;
  return true;
}

function cleanBlockName(t) {
  return t.replace(/\s+/g, ' ').replace(/[:.]\s*$/, '').trim().slice(0, 100);
}

function guessTitle(lines, fileName) {
  // Title = leading heading/bold/short lines before any content.
  const parts = [];
  let i = 0;
  for (; i < Math.min(lines.length, 4); i++) {
    const l = lines[i];
    if (l.list || l.textNumber) break;
    const looksTitle = l.isTitle || l.heading === 1 || (l.bold && wordCount(l.text) <= 14)
      || (i === 0 && wordCount(l.text) <= 12 && /survey|assessment|questionnaire|evaluation|form/i.test(l.text));
    if (!looksTitle) break;
    // Stop at a generic section word that should be a block.
    if (/^(introduction|intro|section\b|part\b|consent|instructions)/i.test(l.text) && parts.length) break;
    if (/^(introduction|intro|instructions)\b/i.test(l.text)) break;
    parts.push(l.text);
    if (/survey|assessment|questionnaire|evaluation/i.test(l.text)) { i++; break; }
  }
  let name = parts.join(' - ').replace(/\s+/g, ' ').trim();
  if (!name && fileName) {
    name = fileName.replace(/\.docx$/i, '').replace(/^OPEN_IN_WORD_ONLY_/i, '').replace(/[_]+/g, ' ');
  }
  name = name.replace(/\s*[-–]?\s*\b(DRAFT|FINAL)\b.*$/i, '').replace(/\s+\d{1,2}[._]\d{1,2}[._]\d{2,4}\s*$/, '').trim();
  return { name: name || 'Imported Survey', consumed: parts.length ? i : 0 };
}

function stemLike(line) {
  return line && !line.italic && !line.list && line.text && !line.underscore && !isHeaderLine(line);
}

/**
 * @param {{items: Array}} doc   output of readDocx
 * @param {{fileName?: string}} opts
 */
export function interpret(doc, opts = {}) {
  keySeq = 0;
  const warnings = [];
  const raw = [];
  for (const it of doc.items) {
    if (it.type === 'table') raw.push({ table: it });
    else {
      const l = prepLine(it);
      if (l.text || l.underscore) raw.push(l);
      if (it.pageBreak && raw.length) raw[raw.length - 1].pageBreakAfter = true;
    }
  }

  const lines = raw;
  const title = guessTitle(lines.filter((l) => !l.table), opts.fileName);
  const survey = { name: title.name, blocks: [], warnings };

  let block = null;
  const startBlock = (name) => {
    block = { key: `b${survey.blocks.length + 1}`, name: name || `Block ${survey.blocks.length + 1}`, elements: [] };
    survey.blocks.push(block);
    return block;
  };
  const ensureBlock = () => block || startBlock(survey.blocks.length ? null : 'Introduction');

  let pendingText = []; // lines of descriptive text
  let stack = []; // open questions (outermost first)
  let lastQ = null; // last created question (any)
  let headerAsStem = null; // header line that may actually be a question stem (e.g. "Statement of Consent")

  const emitQ = (q) => {
    ensureBlock();
    block.elements.push({ kind: 'q', q });
    lastQ = q;
    return q;
  };

  const flushText = () => {
    if (!pendingText.length) return;
    const runs = [];
    const htmlParts = [];
    let listOpen = false;
    for (const l of pendingText) {
      if (l.isBullet) {
        if (!listOpen) { htmlParts.push('<ul>'); listOpen = true; }
        htmlParts.push(`<li>${runsToHtml(l.runs)}</li>`);
      } else {
        if (listOpen) { htmlParts.push('</ul>'); listOpen = false; }
        htmlParts.push(runsToHtml(l.runs));
      }
      runs.push(...l.runs);
    }
    if (listOpen) htmlParts.push('</ul>');
    const html = htmlParts.join('<br><br>').replace(/<br><br><ul>/g, '<ul>').replace(/<\/ul><br><br>/g, '</ul>').replace(/<\/li><br><br><li>/g, '</li><li>');
    const q = newQuestion({ kind: 'db', explicitType: { kind: 'db' } });
    q.html = html;
    q.text = htmlToText(html);
    q.textRuns = runs;
    for (const l of pendingText) for (const c of l.comments || []) q.notes.push(`Comment (${c.author}): ${c.text}`);
    pendingText = [];
    emitQ(q);
  };

  const closeQuestions = () => { stack = []; };

  const startQuestion = (line, fields = {}) => {
    flushText();
    const q = newQuestion(fields);
    setQuestionText(q, line.runs);
    if (line.textNumber) q.docNumber = line.textNumber;
    else if (line.list && !isChoiceFmt(line.list.fmt)) q.docNumber = String(line.list.number);
    for (const c of line.comments || []) q.notes.push(`Comment (${c.author}): ${c.text}`);
    if (headerAsStem) headerAsStem = null;
    emitQ(q);
    return q;
  };

  const addChoice = (q, line, level) => {
    const c = newChoice(line.runs);
    if (!c.text && !c.textEntry) return null;
    if (/^(numeric entry|number entry|numeric|text entry|open[- ]ended|list ranged?|short answer|free text|fill in)$/i.test(c.text)) {
      q.entryHint = /numer|number/i.test(c.text) ? 'number' : 'text';
      return null;
    }
    if (line.strike) return null;
    q.choices.push(c);
    if (level != null && q.choiceLevel == null) q.choiceLevel = level;
    return c;
  };

  for (let i = title.consumed; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];

    // ------------------------------------------------ tables
    if (line.table) {
      handleTable(line.table);
      continue;
    }

    const t = line.text;

    // ------------------------------------------------ standalone directives / notes
    if (/^\[\s*(note|programmer note|designer note|internal note)\s*:/i.test(t) && /\]\s*$/.test(t)) {
      (lastQ ? lastQ.notes : warnings).push(t.replace(/^\[\s*[^:]*:\s*/, '').replace(/\]\s*$/, ''));
      continue;
    }
    if (/^\[[^\]]+\]$/.test(t)) {
      const d = classifyDirective(t.slice(1, -1));
      if (d && d.type === 'pagebreak') { flushText(); closeQuestions(); ensureBlock().elements.push({ kind: 'pb' }); continue; }
      if (d && d.type === 'block') { flushText(); closeQuestions(); startBlock(cleanBlockName(d.name)); continue; }
      if (d && d.type === 'note') { (lastQ ? lastQ.notes : warnings).push(d.text); continue; }
    }
    if (/^(-{3,}|\*{3,}|={3,})$/.test(t)) { flushText(); closeQuestions(); ensureBlock().elements.push({ kind: 'pb' }); continue; }
    if (/^(this page (is )?intentionally left blank|please continue (with the questions )?on the (following|next) page)/i.test(t)) continue;
    // Designer notes such as "** one open-ended: We invite you to ..."
    if (/^\*{1,2}\s*\S/.test(t) && !line.list) {
      const m = /^\*{1,2}\s*(?:(?:one|an?|add(?: an?)?)\s+)?open[- ]ended(?:\s+question)?\s*:\s*(.+)$/i.exec(t);
      if (m) {
        closeQuestions();
        const idx = plain(line.runs).indexOf(m[1]);
        const q = startQuestion({ ...line, runs: trimRuns(cutRanges(line.runs, [[0, idx]])), textNumber: null, list: null });
        q.explicitType = { kind: 'te', size: 'ML' };
        q.notes.push('Created from a note in the document ("open-ended").');
        continue;
      }
      (lastQ ? lastQ.notes : warnings).push(t.replace(/^\*+\s*/, ''));
      continue;
    }

    const top = stack[stack.length - 1];

    // ------------------------------------------------ headers -> blocks
    if (isHeaderLine(line)) {
      flushText();
      closeQuestions();
      // A header immediately followed by choices is really a question ("Statement of Consent").
      if (next && !next.table && (next.typedChoice || (next.list && isChoiceFmt(next.list.fmt)))) {
        headerAsStem = line;
      }
      startBlock(cleanBlockName(t));
      continue;
    }

    // ------------------------------------------------ list items
    if (line.list) {
      const lvl = line.list.ilvl;
      const choiceFmt = isChoiceFmt(line.list.fmt);

      // Italic bullets following descriptive text are part of the text.
      if (!stack.length && pendingText.length && line.italic && choiceFmt) {
        pendingText.push({ ...line, isBullet: true });
        continue;
      }

      // Pop questions that this item is not nested under.
      while (stack.length) {
        const q = stack[stack.length - 1];
        if (lvl > q.level) break;
        if (lvl === q.level && choiceFmt && !q.listChoiceFmt && (q.choiceLevel == null || q.choiceLevel === lvl)) break;
        stack.pop();
      }
      const cur = stack[stack.length - 1];

      if (cur) {
        const nested = cur.choices.length && cur.choiceLevel != null && lvl > cur.choiceLevel;
        if (nested) {
          const parentChoice = cur.choices[cur.choices.length - 1];
          const q = startQuestion(line, { level: lvl, listChoiceFmt: choiceFmt, parentKey: cur.key, parentChoice });
          q.docNumber = `${cur.docNumber || ''}${line.list.label.replace(/[.()\s]/g, '')}`;
          stack.push(q);
          continue;
        }
        if (cur.choiceLevel != null && lvl < cur.choiceLevel && lvl <= cur.level) {
          // fall through to new question below
        } else {
          addChoice(cur, line, lvl);
          continue;
        }
      }

      // Not inside a question.
      if (choiceFmt && (headerAsStem || (pendingText.length && stemLike(pendingText[pendingText.length - 1])) || (lastQ && lastQ.kind === null && false))) {
        // Choices with no numbered stem: the previous plain paragraph / header is the stem.
        let stemLine;
        if (headerAsStem && !pendingText.length) {
          stemLine = headerAsStem;
        } else {
          stemLine = pendingText.pop();
        }
        headerAsStem = null;
        const q = startQuestion(stemLine, { level: -1, plainStem: true });
        stack = [q];
        addChoice(q, line, lvl);
        continue;
      }
      if (choiceFmt && line.list.fmt === 'bullet' && !stack.length) {
        // A bulleted list with no stem: descriptive text.
        pendingText.push({ ...line, isBullet: true });
        continue;
      }
      const q = startQuestion(line, { level: lvl, listChoiceFmt: choiceFmt });
      stack = [q];
      continue;
    }

    // ------------------------------------------------ non-list paragraphs
    if (top) {
      const noChoicesYet = top.choices.length === 0;
      if (line.underscore) { top.underscoreLines += 1; continue; }
      // "First Name: ________" -> form field
      if (/_{3,}/.test(t) && /^[^_]{1,60}:?\s*_{3,}/.test(t) && !line.textNumber) {
        const c = addChoice(top, line, null);
        if (c) c.formField = true;
        continue;
      }
      if (line.italic && noChoicesYet && !line.typedChoice) {
        top.instructions.push(line.runs);
        continue;
      }
      if (line.typedChoice) { addChoice(top, line, top.level + 1); continue; }
      const short = wordCount(t) <= 18 && !/\?$/.test(t) && !line.textNumber;
      if (short && top.plainChoicesOk !== false && (top.plainStem || top.textNumbered || top.choices.length) && !line.bold) {
        // Plain-paragraph choices (no list formatting), e.g. "Never / Rarely / ...".
        const prevIsChoiceish = top.choices.length || noChoicesYet;
        if (prevIsChoiceish && (top.textNumbered || top.plainStem) && !(top.choiceLevel != null && top.choiceLevel >= 0 && top.choices.length && !top.plainChoices)) {
          const c = addChoice(top, line, null);
          if (c) top.plainChoices = true;
          continue;
        }
      }
      if (line.italic && top.choices.length && wordCount(t) <= 12 && top.plainChoices) {
        addChoice(top, line, null);
        continue;
      }
      if (/^\[[^\]]+\]$/.test(t)) {
        const d = classifyDirective(t.slice(1, -1));
        if (d && d.type === 'type') { top.explicitType = d.value; continue; }
      }
      closeQuestions();
    }

    if (line.underscore) {
      if (lastQ && lastQ.kind == null) lastQ.underscoreLines += 1;
      continue;
    }

    // Typed number: "7. During the past month ..."
    if (line.textNumber) {
      closeQuestions();
      const q = startQuestion(line, { level: -1, textNumbered: true });
      stack = [q];
      continue;
    }

    // Typed choices "a) ..." with no open question: previous paragraph / header is the stem.
    if (line.typedChoice) {
      const stemLine = headerAsStem && !pendingText.length ? headerAsStem : pendingText.pop();
      headerAsStem = null;
      if (stemLine) {
        const q = startQuestion(stemLine, { level: -1, plainStem: true });
        stack = [q];
        addChoice(q, line, 0);
        continue;
      }
    }

    // A plain paragraph that is clearly a question (ends with "?" and is followed by
    // choice-like lines) starts a question; otherwise it is descriptive text.
    if (!line.italic && /\?\s*(\[[^\]]*\])?\s*$/.test(t) && next && !next.table) {
      const nextIsChoice = next.list || next.typedChoice || next.underscore || (wordCount(next.text) <= 10 && !isHeaderLine(next) && !/[?.:]$/.test(next.text) && !next.textNumber);
      if (nextIsChoice && !next.list) {
        const q = startQuestion(line, { level: -1, plainStem: true });
        stack = [q];
        continue;
      }
    }
    pendingText.push(line);
    for (const c of line.comments || []) warnings.push(`Comment on "${t.slice(0, 40)}…" (${c.author}): ${c.text}`);
  }
  flushText();

  function handleTable(tbl) {
    const info = classifyTable(tbl);
    if (info.type === 'empty') return;
    const top = stack[stack.length - 1];
    if (info.type === 'matrix') {
      let q;
      if (top && top.choices.length === 0) {
        q = top; // the numbered stem right before the table
      } else {
        // Use the last descriptive paragraph as the stem if it reads like one.
        flushPendingAsStem();
        q = stack.length && stack[stack.length - 1].choices.length === 0 ? stack[stack.length - 1] : null;
        if (!q) {
          flushText();
          q = emitQ(newQuestion({ level: -1 }));
          q.text = '';
          q.warnings.push('No question text was found above this table; a placeholder stem was used.');
        }
      }
      q.explicitType = q.explicitType && q.explicitType.kind !== 'matrix' ? q.explicitType : { kind: 'matrix' };
      q.kind = 'matrix';
      q.answers = info.head.slice(1).filter((c) => cellText(c)).map((c) => {
        const ch = newChoice(cellRuns(c));
        return ch;
      });
      for (const r of info.body) {
        const runs = cellRuns(r[0]);
        const lineLike = prepLine({ runs, list: null });
        const c = newChoice(lineLike.runs);
        if (lineLike.textNumber) c.docNumber = lineLike.textNumber;
        if (c.text) q.choices.push(c);
      }
      closeQuestions();
      return;
    }
    if (info.type === 'formtable') {
      let q = top && top.choices.length === 0 ? top : null;
      if (!q) { flushPendingAsStem(); q = stack.length && stack[stack.length - 1].choices.length === 0 ? stack[stack.length - 1] : null; }
      if (!q) { flushText(); q = emitQ(newQuestion({ level: -1 })); q.warnings.push('No question text was found above this table.'); }
      q.explicitType = { kind: 'form' };
      const label = info.head ? cellText(info.head[1]) : '';
      for (const r of info.body) {
        const c = newChoice(cellRuns(r[0]));
        if (c.text) q.choices.push(c);
      }
      if (label) q.notes.push(`Table column: ${label}`);
      if (/#|number|hours|count|amount|percent|%/i.test(label)) q.content = 'number';
      closeQuestions();
      return;
    }
    if (info.type === 'itemlist') {
      flushText();
      closeQuestions();
      handleItemList(info.rows);
      return;
    }
    // Unknown / one-column table: treat its text as paragraphs.
    for (const r of info.rows) {
      for (const c of r) {
        for (const p of c.paras) {
          const l = prepLine(p);
          if (l.text) pendingText.push(l);
        }
      }
    }
    if (info.type === 'unknown') warnings.push('A table could not be interpreted as a question and was kept as text.');
  }

  function flushPendingAsStem() {
    if (!pendingText.length) return;
    const last = pendingText[pendingText.length - 1];
    if (/[:?]\s*$/.test(last.text) || /\b(rate|indicate|following)\b/i.test(last.text)) {
      pendingText.pop();
      const q = startQuestion(last, { level: -1, plainStem: true });
      stack = [q];
    }
  }

  // "Survey Item | Response Options" two-column tables.
  function handleItemList(rows) {
    const entries = [];
    let prevOpts = null;
    for (const r of rows) {
      const itemRuns = cellRuns(r[0]);
      const optParas = (r[1] ? r[1].paras : []).map(prepLine).filter((l) => l.text || l.underscore);
      let opts;
      if (optParas.length) { opts = optParas; prevOpts = { opts, id: entries.length }; }
      const ln = prepLine({ runs: itemRuns, list: null });
      entries.push({ line: ln, opts: opts || (prevOpts && prevOpts.opts) || [], group: opts ? entries.length : prevOpts ? prevOpts.id : entries.length });
    }
    // Group consecutive statement rows that share a response scale into a matrix.
    let i = 0;
    while (i < entries.length) {
      const e = entries[i];
      const isStatement = (x) => !/\?\s*(\([^)]*\))?\s*$/.test(x.line.text) && !/select all|check all/i.test(x.line.text);
      let j = i;
      while (j + 1 < entries.length && entries[j + 1].group === e.group && isStatement(entries[j + 1]) && isStatement(e)) j++;
      if (j > i) {
        const q = emitQ(newQuestion({ level: -1, explicitType: { kind: 'matrix' } }));
        const scale = e.opts.map((l) => l.text).join(' ').toLowerCase();
        q.text = /agree/.test(scale) ? 'Please indicate how much you agree or disagree with the following statements.'
          : /satisf/.test(scale) ? 'How satisfied are you with the following?'
            : 'Please rate the following:';
        q.html = q.text;
        q.warnings.push('Question text was generated for this matrix (the document lists statements only).');
        q.answers = e.opts.map((l) => newChoice(l.runs));
        for (let k = i; k <= j; k++) {
          const c = newChoice(entries[k].line.runs);
          q.choices.push(c);
        }
        i = j + 1;
        continue;
      }
      const q = startQuestion(e.line, { level: -1 });
      if (!e.opts.length) {
        // no response options -> open text
      }
      for (const l of e.opts) {
        if (l.underscore) { q.underscoreLines++; continue; }
        addChoice(q, l, 0);
      }
      i++;
    }
  }

  // ------------------------------------------------ finalize each question
  for (const b of survey.blocks) {
    for (const el of b.elements) if (el.kind === 'q') finalizeQuestion(el.q);
  }
  // Drop empty blocks (e.g. title-only headers) but keep their name for the next block if it has none.
  survey.blocks = survey.blocks.filter((b) => b.elements.length);
  if (!survey.blocks.length) startBlock('Block 1');
  return survey;
}

// ---------------------------------------------------------------- finalize

const YESNO_LEAD = /^(would|do|does|did|are|is|have|has|will|can|could|should|were|was)\b/i;

function finalizeQuestion(q) {
  // Instructions (italic lines under the stem) are appended to the question text.
  if (q.instructions.length) {
    const ins = q.instructions.map((r) => runsToHtml(r)).join('<br>');
    q.html = q.html ? `${q.html}<br><br>${ins}` : ins;
    q.text = htmlToText(q.html);
  }
  if (q.kind === 'db') { q.explicitType = { kind: 'db' }; }

  const et = q.explicitType || {};
  const lc = q.text.toLowerCase();
  const multiHint = /select all|check all|all that apply|mark all|choose all|select (up to|any)/i.test(q.text);

  // Explicit recodes "(5)" on every choice.
  const cands = q.choices.filter((c) => c.recodeCandidate != null);
  if (q.choices.length >= 2 && cands.length === q.choices.length) {
    for (const c of q.choices) {
      c.recode = c.recodeCandidate;
      c.runs = trimRuns(cutRanges(c.runs, [c.recodeCandidateRange]));
      c.text = plain(c.runs).replace(/\s+/g, ' ').trim();
      c.html = runsToHtml(c.runs);
    }
  }
  if (q.answers.length) {
    const ac = q.answers.filter((c) => c.recodeCandidate != null);
    if (ac.length === q.answers.length) {
      for (const c of q.answers) {
        c.recode = c.recodeCandidate;
        c.runs = trimRuns(cutRanges(c.runs, [c.recodeCandidateRange]));
        c.text = plain(c.runs).replace(/\s+/g, ' ').trim();
        c.html = runsToHtml(c.runs);
      }
    }
  }

  let kind = et.kind || q.kind;
  if (!kind) {
    if (q.entryHint) kind = 'te';
    else if (q.choices.length) {
      const formish = q.choices.length >= 1 && q.choices.every((c) => c.formField || (/:\s*$/.test(c.text) && !/please|specify|explain|describe/i.test(c.text)))
        && q.choices.some((c) => c.formField || !/^other\b/i.test(c.text));
      kind = formish ? 'form' : 'mc';
    } else if (/\[text entry\]|\btext entry\b/i.test(q.text)) kind = 'te';
    else if (YESNO_LEAD.test(q.text) && !/anything|anyone|other comments|else|\b(what|which|how|why|who|where|when)\b/i.test(q.text) && !q.underscoreLines && !q.content) {
      kind = 'mc';
      q.choices = [newChoice([{ text: 'Yes' }]), newChoice([{ text: 'No' }])];
      q.warnings.push('No answer choices were listed; Yes/No was assumed.');
    } else if (multiHint) {
      kind = 'te';
      q.size = 'ML';
      q.warnings.push('Says "select all that apply" but no choices were listed; created as a text box — add choices in Qualtrics or in the document.');
    } else kind = 'te';
  }
  q.kind = kind;

  if (kind === 'mc') {
    q.multi = et.multi != null ? et.multi : multiHint;
    q.selector = et.selector || (q.multi ? 'MAVR' : 'SAVR');
    if (et.selector === 'DL') q.multi = false;
    if (q.columns) q.selector = q.multi ? 'MACOL' : 'SACOL';
    if (!q.choices.length) q.warnings.push('Multiple-choice question with no choices.');
    if (q.multi) {
      for (const c of q.choices) {
        if (/^none( of (the|these) above)?\b|^n\/a\b|^not applicable|prefer not to (answer|say)|^(i )?(don'?t|do not) know/i.test(c.text) || (c.italic && /none|prefer|know|applicable|n\/a/i.test(c.text))) c.exclusive = true;
      }
    }
  }
  if (kind === 'te') {
    q.size = et.size || q.size || null;
    q.content = et.content || q.content || (q.entryHint === 'number' ? 'number' : null);
    if (!q.content) {
      if (/zip ?code|postal code/i.test(lc)) q.content = 'zip';
      else if (/\bemail\b/i.test(lc) && !/\bemails?\b.*\?$/.test('')) q.content = /email address|your email|e-mail/.test(lc) ? 'email' : null;
      else if (/\bhow many\b|^what is your age\b|\bage in years\b|\bhow old\b|\bhow much\b.*\b(dollars|\$)/i.test(lc) || (/\b(number of|# of)\b/i.test(lc) && wordCount(lc) < 15)) q.content = 'number';
    }
    if (!q.size) {
      if (q.content) q.size = 'SL';
      else if (q.underscoreLines === 1) q.size = 'SL';
      else if (/\bname\b|\btitle\b|\brole\b/i.test(lc) && wordCount(lc) <= 10) q.size = 'SL';
      else q.size = 'ML';
    }
    q.choices = [];
  }
  if (kind === 'form') {
    if (et.content) q.content = et.content;
    for (const c of q.choices) {
      c.text = c.text.replace(/\s*:\s*$/, '');
      c.html = c.html.replace(/\s*:\s*(<\/[a-z]+>)*$/, '$1');
      c.textEntry = false;
    }
    if (!q.content && /how many|number of|# of|count/i.test(lc)) q.content = 'number';
  }
  if (kind === 'cs') {
    q.total = et.total || q.total || (/100|percent|%/.test(lc) ? '100' : null);
  }
  if (kind === 'matrix' && !q.answers.length) {
    // Matrix declared but options listed as choices: assume the choices are the scale? Keep as MC.
    if (q.choices.length) {
      q.kind = 'mc';
      q.selector = 'SAVR';
      q.warnings.push('Marked as matrix but no table was found; created as multiple choice.');
    }
  }
  if (q.kind === 'matrix') {
    for (const c of q.choices) {
      if (/^other\b/i.test(c.text) && looksLikeSpecify(c.text)) c.textEntry = true;
      else c.textEntry = false;
    }
  }
  if (!q.text && q.kind !== 'db') {
    q.text = q.kind === 'matrix' ? 'Please rate the following:' : 'Question';
    q.html = q.text;
  }
  if (q.kind === 'db' && !q.text) q.warnings.push('Empty descriptive text.');
  // Required defaults are applied at export time from settings.
  q.choices.forEach((c, idx) => { c.id = idx + 1; });
  q.answers.forEach((c, idx) => { c.id = idx + 1; });
}
