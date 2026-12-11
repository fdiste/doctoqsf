// Post-processing of the interpreted survey:
//  - variable names (document {Tag} > learned library > generated in house style)
//  - recode values (explicit > learned library > Yes/No & consent rules > scale order)
//  - display logic from "[if ...]" notes, nested follow-ups and "skip to" notes
//  - page breaks wherever display logic depends on a question on the same page
//  - consent / screen-out branches to End of Survey

import { questionTag, choiceName, keywords, matrixPrefix, sanitizeTag, uniquify, fitName, numbered, MAX_NAME } from './naming.js';
import { normalize, htmlToText, wordCount } from './text.js';

export const DEFAULT_SETTINGS = {
  naming: 'descriptive', // 'descriptive' | 'numbers'
  positiveHigh: true, // recode descending agreement/quality scales so the most positive option is highest
  naRecode: '', // '' keeps position; otherwise a value for Not applicable / Don't know / Prefer not to answer
  required: 'off', // default for questions: 'off' | 'request' | 'on'
  consentBranch: true,
  choiceNames: true, // VariableNaming for multi-select choices
};

// ---------------------------------------------------------------- helpers

function allQuestions(survey) {
  const out = [];
  for (const b of survey.blocks) for (const el of b.elements) if (el.kind === 'q') out.push({ q: el.q, block: b });
  return out;
}

const NONSUB_RE = /^(n\/?a\b|not applicable|na\s*[-–]|(i )?(don'?t|do not) know|unsure|not sure|prefer not|decline|rather not|no opinion)/i;
const POS_RE = /^(strongly agree|completely agree|very satisfied|extremely satisfied|excellent|very likely|extremely likely|definitely|always|a great deal|very easy|very good|very confident|extremely confident|very knowledgeable|extremely important|very important|very helpful|extremely helpful|very effective|very well|completely)\b/i;
const NEG_RE = /^(strongly disagree|completely disagree|very dissatisfied|extremely dissatisfied|very poor|poor|very unlikely|extremely unlikely|definitely not|never|not at all|very difficult|not important|not at all important|not helpful|not at all helpful|not effective|not well|none)\b/i;

function stem(w) {
  w = w.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

const LOGIC_STOP = new Set('a an the to of in on at for if is are was be by with and or only who whom that this those these people respondents respondent participants participant answered answer selected select chose choose said say above below previous prior question q item visible shown show display ask asked display skip i am my we our you your'.split(' '));

function tokens(s) {
  return normalize(s).replace(/[^a-z0-9\- ]+/g, ' ').split(/\s+/).filter(Boolean).filter((w) => !LOGIC_STOP.has(w)).map(stem);
}

function scoreValue(value, choiceText) {
  const nv = normalize(value).replace(/[.,;:]+$/, '');
  const nc = normalize(choiceText);
  if (!nv) return 0;
  if (nc === nv) return 3;
  const esc = nv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^${esc}\\b`).test(nc)) return 2.5;
  if (new RegExp(`\\b${esc}\\b`).test(nc)) return 2;
  const vt = tokens(nv);
  if (!vt.length) return 0;
  const ct = new Set(tokens(nc));
  const hit = vt.filter((t) => ct.has(t)).length;
  if (hit === vt.length) return 1.8;
  return hit / vt.length;
}

// ---------------------------------------------------------------- library

/** Look up a question in the learned library. */
function libraryMatch(library, q) {
  if (!library || !library.questions) return null;
  const nt = normalize(q.text).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!nt) return null;
  const qt = new Set(nt.split(' ').filter((w) => w.length > 2));
  let best = null;
  let bestScore = 0;
  for (const e of library.questions) {
    if (e.kind !== q.kind && !(e.kind === 'te' && q.kind === 'te')) continue;
    if (e.norm === nt) { best = e; bestScore = 1; break; }
    const et = e.tokens;
    if (!et || !et.length || !qt.size) continue;
    let inter = 0;
    for (const w of et) if (qt.has(w)) inter++;
    const jacc = inter / (qt.size + et.length - inter);
    if (jacc > bestScore) { bestScore = jacc; best = e; }
  }
  if (bestScore >= 0.8) return best;
  // Matrices: recognise them by their statements even if the stem was reworded.
  if (q.kind === 'matrix' && q.choices.length) {
    const rows = q.choices.map((c) => normalize(c.text));
    let bm = null;
    let bmHits = 0;
    for (const e of library.questions) {
      if (e.kind !== 'matrix' || !e.rows) continue;
      const hits = rows.filter((r) => e.rows[r]).length;
      if (hits > bmHits) { bmHits = hits; bm = e; }
    }
    if (bm && bmHits >= Math.max(1, Math.ceil(rows.length / 2))) return bm;
  }
  return null;
}

function choiceSetKey(choices) {
  return choices.map((c) => normalize(c.text).replace(/[^a-z0-9]+/g, ' ').trim()).join('|');
}

// ---------------------------------------------------------------- recodes

function isYesNoSet(choices) {
  const t = choices.map((c) => normalize(c.text));
  if (!(t.some((x) => /^yes\b/.test(x)) && t.some((x) => /^no\b/.test(x)) && t.length <= 5)) return false;
  // Every other choice must be a non-answer ("Unsure", "I don't know", "N/A", "Maybe"),
  // so ordinal scales like "No / Mostly no / Mostly yes / Yes" keep 1..n.
  return t.every((x) => /^(yes|no)\b/.test(x) || NONSUB_RE.test(x) || /^maybe\b/.test(x));
}

function assignRecodes(q, list, settings, library, isConsent) {
  if (!list.length) return;
  const explicit = list.some((c) => c.recode != null && c.recode !== '');
  if (explicit) {
    list.forEach((c, i) => { if (c.recode == null || c.recode === '') c.recode = String(i + 1); });
    q.recodeSource = 'document';
    return;
  }
  const lib = library && library.choiceSets && library.choiceSets[choiceSetKey(list)];
  if (lib) {
    list.forEach((c, i) => { c.recode = String(lib[i]); });
    q.recodeSource = 'library';
    return;
  }
  if (isConsent) {
    list.forEach((c, i) => { c.recode = /^(no|i do not|i don'?t|do not|decline|disagree)/i.test(normalize(c.text)) ? '0' : String(i === 0 ? 1 : i + 1); });
    q.recodeSource = 'rule';
    return;
  }
  if (isYesNoSet(list)) {
    let nextCode = 2;
    for (const c of list) {
      const t = normalize(c.text);
      if (/^yes\b/.test(t)) c.recode = '1';
      else if (/^no\b/.test(t)) c.recode = '0';
      else c.recode = String(nextCode++);
    }
    q.recodeSource = 'rule';
    return;
  }
  const sub = list.filter((c) => !NONSUB_RE.test(c.text.trim()));
  let ordered = list.map((c, i) => ({ c, pos: i + 1 }));
  if (settings.positiveHigh && sub.length >= 3 && POS_RE.test(sub[0].text.trim()) && NEG_RE.test(sub[sub.length - 1].text.trim())) {
    // Descending scale written "most positive first": reverse codes for substantive options.
    const n = sub.length;
    sub.forEach((c, i) => { c.recode = String(n - i); });
    let extra = n + 1;
    for (const c of list) if (c.recode == null) c.recode = settings.naRecode !== '' ? settings.naRecode : String(extra++);
    q.recodeSource = 'reversed';
    return;
  }
  for (const { c, pos } of ordered) c.recode = String(pos);
  if (settings.naRecode !== '') for (const c of list) if (NONSUB_RE.test(c.text.trim())) c.recode = settings.naRecode;
  q.recodeSource = 'order';
}

// ---------------------------------------------------------------- logic

function parseExplicit(raw) {
  // [If Q3 = Yes, Unsure]  [If DegreeProgram != BSW]  [Show if Q2 is No]  [If Q4 = 2]
  const t = raw.replace(/^(?:show if|display if|ask if|only if|if)\s+/i, '').trim();
  const parts = t.split(/\s+and\s+(?=(?:Q\d|[A-Za-z_][\w.-]*\s*(?:=|!=|≠|<>|\bis\b|\bequals\b)))/i);
  const out = [];
  for (const p of parts) {
    const m = /^(Q(?:uestion)?\s*\d+[a-z]*|[A-Za-z_][\w.\-]*|previous(?: question| q)?)\s*(!=|≠|<>|==|=|\bis not\b|\bis\b|\bequals\b|\bnot\b)\s*(.+)$/i.exec(p.trim());
    if (!m) return null;
    const neg = /!=|≠|<>|is not|\bnot\b/i.test(m[2]);
    const values = m[3].split(/\s*,\s*|\s+or\s+/i).map((v) => v.trim().replace(/^["“']|["”']$/g, '')).filter(Boolean);
    out.push({ ref: m[1].replace(/\s+/g, ''), neg, values });
  }
  return out;
}

function findByRef(ref, ctx) {
  if (/^previous/i.test(ref)) return ctx.previous;
  const num = /^Q(?:uestion)?(\d+[a-z]*)$/i.exec(ref);
  if (num) {
    const hit = ctx.all.find((x) => x.q.docNumber && x.q.docNumber.toLowerCase() === num[1].toLowerCase());
    if (hit) return hit.q;
  }
  const byTag = ctx.all.find((x) => x.q.tag && x.q.tag.toLowerCase() === ref.toLowerCase());
  if (byTag) return byTag.q;
  if (num) {
    // Qn without doc numbering: nth question
    const n = Number(num[1]);
    const qs = ctx.all.filter((x) => x.q.kind !== 'db');
    if (qs[n - 1]) return qs[n - 1].q;
  }
  return null;
}

function matchChoices(target, values) {
  const ids = new Set();
  for (const v of values) {
    if (/^\d+$/.test(v)) {
      const byRecode = target.choices.find((c) => String(c.recode) === v);
      const c = byRecode || target.choices[Number(v) - 1];
      if (c) { ids.add(c.id); continue; }
    }
    let best = 0;
    let hits = [];
    for (const c of target.choices) {
      const s = scoreValue(v, c.text);
      if (s > best + 1e-9) { best = s; hits = [c]; } else if (Math.abs(s - best) < 1e-9 && s > 0) hits.push(c);
    }
    if (best >= 1) hits.forEach((c) => ids.add(c.id));
    else return null;
  }
  return [...ids];
}

function buildGroups(target, ids, neg) {
  if (!neg) return [{ items: ids.map((id) => ({ q: target.key, choice: id, op: 'Selected' })) }];
  if (!target.multi) {
    const rest = target.choices.filter((c) => !ids.includes(c.id)).map((c) => c.id);
    return [{ items: rest.map((id) => ({ q: target.key, choice: id, op: 'Selected' })) }];
  }
  return ids.map((id) => ({ items: [{ q: target.key, choice: id, op: 'NotSelected' }] }));
}

/** Resolve a free-text or explicit condition into logic groups. */
function resolveCondition(raw, ctx) {
  const explicit = parseExplicit(raw);
  if (explicit) {
    const groups = [];
    let ok = true;
    for (const part of explicit) {
      const target = findByRef(part.ref, ctx);
      if (!target || !target.choices.length) { ok = false; break; }
      const ids = matchChoices(target, part.values);
      if (!ids || !ids.length) { ok = false; break; }
      groups.push(...buildGroups(target, ids, part.neg));
    }
    if (ok && groups.length) return { groups, fuzzy: false };
  }

  // Free text: "IF No or Partially to previous Q", "if BSW", "for staff attorneys ONLY", "Title IV-E Only"
  let t = raw.trim();
  let target = null;
  const prevRe = /\b(?:to|on|in|for|from)?\s*(?:the\s+)?(?:previous|prior|last|preceding|above)\s+(?:q\b|question|item)\.?/i;
  if (prevRe.test(t)) { target = ctx.previous; t = t.replace(prevRe, ' '); }
  const qRef = /\b(?:to|on|in|for|from)?\s*(?:the\s+)?(?:Q|question)\s*(\d+[a-z]?)\b/i.exec(t);
  if (!target && qRef) { target = findByRef(`Q${qRef[1]}`, ctx); t = t.replace(qRef[0], ' '); }
  t = t.replace(/^(?:show if|display if|ask if|only if|if|for|visible (?:only )?to|shown? (?:only )?to|ask(?:ed)? (?:only )?(?:of|to)?|only|display(?:ed)? to)\s+/i, '')
    .replace(/\s+(?:only|above|selected|respondents?)\s*$/i, '')
    .replace(/\s+only\b/i, '')
    .replace(/\b(those who|people who|respondents who|if they|they)\s+(answered|said|selected|chose|are|were|have)\b/i, '')
    .trim();
  let neg = false;
  const negM = /^(?:non|not)[\s-]+(.+)$/i.exec(t) || /^(?:not|no)\s+(.+)$/i.exec(t);
  if (negM && !/^no\b$/i.test(t) && !/^no[,\s]/i.test(t) && /^(non|not)/i.test(t)) { neg = true; t = negM[1]; }
  const values = t.split(/\s+or\s+|\s*,\s*|\s*;\s*/i).map((v) => v.trim()).filter(Boolean);
  if (!values.length) return null;

  const candidates = [];
  if (target) candidates.push({ q: target, bonus: 1 });
  else {
    if (ctx.parent) candidates.push({ q: ctx.parent, bonus: 2 });
    const before = ctx.all.slice(0, ctx.index).filter((x) => x.q.kind === 'mc' && x.q.choices.length).reverse();
    before.forEach((x, i) => {
      let bonus = -i * 0.01;
      if (/screen|background|eligib|about you|role|consent/i.test(x.block.name)) bonus += 0.6;
      if (!x.q.multi) bonus += 0.05;
      candidates.push({ q: x.q, bonus });
    });
  }
  let best = null;
  for (const cand of candidates) {
    const ids = matchChoices(cand.q, values);
    if (!ids || !ids.length) continue;
    // Quality: average best score of the values.
    let qual = 0;
    for (const v of values) qual += Math.max(...cand.q.choices.map((c) => scoreValue(v, c.text)));
    qual = qual / values.length + cand.bonus;
    if (!best || qual > best.qual) best = { q: cand.q, ids, qual, direct: cand.bonus >= 1, raw: qual - cand.bonus };
    if (target) break;
  }
  if (!best) return null;
  // Exact answer-text matches on an explicitly referenced (or parent) question are not "fuzzy".
  return { groups: buildGroups(best.q, best.ids, neg), fuzzy: !(best.direct && best.raw >= 2.5) };
}

function andGroups(a, b) {
  if (!a || !a.groups.length) return b;
  if (!b || !b.groups.length) return a;
  return { groups: [...a.groups, ...b.groups], fuzzy: a.fuzzy || b.fuzzy };
}

export function logicText(logic, byKey) {
  if (!logic || !logic.groups || !logic.groups.length) return '';
  return logic.groups.map((g) => g.items.map((it) => {
    const tq = byKey[it.q];
    const c = tq && tq.choices.find((x) => x.id === it.choice);
    const label = tq ? (tq.tag || tq.key) : it.q;
    return `${label} ${it.op === 'Selected' ? '=' : '≠'} "${c ? c.text : '?'}"`;
  }).join(' OR ')).map((s, i, arr) => (arr.length > 1 && s.includes(' OR ') ? `(${s})` : s)).join(' AND ');
}

// ---------------------------------------------------------------- main

export function enrich(survey, opts = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...(opts.settings || {}) };
  const library = opts.library || null;
  survey.settings = settings;
  survey.options = library && library.options ? library.options : null;
  let all = allQuestions(survey);
  const byKey = {};
  for (const x of all) byKey[x.q.key] = x.q;

  // ---- consent detection
  for (let i = 0; i < all.length && i < 8; i++) {
    const { q, block } = all[i];
    if (q.kind !== 'mc' || q.multi) continue;
    const ctxText = `${q.text} ${block.name}`;
    if (!/consent|agree to (participate|take part|be part)|i agree|acknowledge|voluntary|participat/i.test(ctxText)) continue;
    const negs = q.choices.filter((c) => /^(no\b|i do not|i don'?t|do not|decline|disagree)/i.test(normalize(c.text)));
    if (negs.length && negs.length < q.choices.length) {
      q.consent = true;
      if (settings.consentBranch) negs.forEach((c) => { c.endSurvey = true; });
      if (!q.required) q.required = 'on';
      if (!q.tag) { q.tag = 'Consent'; q.tagSource = 'rule'; }
      break;
    }
  }

  // ---- tags (document > library > generated)
  const firstDb = all.find((x) => x.q.kind === 'db');
  let seq = 0;
  for (const x of all) {
    const { q, block } = x;
    if (q.kind !== 'db') seq += 1;
    q.seq = seq;
    if (q.tag && q.tagSource === 'document') {
      const t = sanitizeTag(q.tag);
      if (t !== q.tag) q.notes.push(`Variable name “${q.tag}” was shortened to “${t}” (Qualtrics allows ${MAX_NAME} characters).`);
      q.tag = t;
      continue;
    }
    const lib = libraryMatch(library, q);
    if (lib) {
      q.tag = sanitizeTag(lib.tag);
      q.tagSource = 'library';
      q.libraryEntry = lib;
      continue;
    }
    if (q.tag) continue;
    if (settings.naming === 'numbers') {
      q.tag = q.kind === 'db' ? `Text${block.elements.indexOf(block.elements.find((e) => e.q === q)) + 1}_${survey.blocks.indexOf(block) + 1}` : `Q${q.docNumber || seq}`;
      q.tagSource = 'generated';
      continue;
    }
    let tag;
    if (q.kind === 'db') {
      const first = block.elements.find((e) => e.kind === 'q') && block.elements.find((e) => e.kind === 'q').q === q;
      if (x === firstDb && survey.blocks.indexOf(block) === 0) tag = 'IntroText';
      else if (first) tag = `${keywords(block.name, 2) || 'Section'}Intro`;
      else tag = `${keywords(q.text, 2) || 'Info'}Text`;
    } else {
      tag = questionTag(q.text);
      if (!tag || tag === 'Q' || (q.kind === 'matrix' && /^(Please|Rate|Following)/i.test(tag))) {
        tag = keywords(block.name, 2) || `Q${q.docNumber || seq}`;
      }
    }
    q.tag = sanitizeTag(tag);
    q.tagSource = 'generated';
  }

  // ---- matrix row tags and multi-select choice names
  for (const { q } of all) {
    if (q.kind === 'matrix' && settings.naming !== 'numbers') {
      const pref = matrixPrefix(q.tag);
      const libRows = q.libraryEntry && q.libraryEntry.rows ? q.libraryEntry.rows : {};
      const names = q.choices.map((c) => {
        if (c.name) return sanitizeTag(c.name);
        const lr = libRows[normalize(c.text)] || (library && library.rows && library.rows[normalize(c.text)]);
        if (lr) return sanitizeTag(lr);
        return sanitizeTag(pref + (keywords(c.text, 2) || String(c.id)));
      });
      uniquify(names).forEach((n, i) => { q.choices[i].name = n; });
    }
    if (q.kind === 'mc' && q.multi && settings.choiceNames && settings.naming !== 'numbers') {
      // Each choice is named <question stem>_<choice>, e.g. MainBarriers_HeavyCaseload.
      // A name written in the document ({Name}) is kept exactly as written.
      const libNames = q.libraryEntry && q.libraryEntry.choiceNames ? q.libraryEntry.choiceNames : {};
      const suffixes = q.choices.map((c) => {
        let n = libNames[normalize(c.text)] || choiceName(c.text);
        const stemRe = new RegExp(`^${String(q.tag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_?`, 'i');
        n = n.replace(stemRe, '') || n; // library names that already carry a stem
        return sanitizeTag(n);
      });
      uniquify(suffixes).forEach((n, i) => {
        const c = q.choices[i];
        if (c.name) { c.name = sanitizeTag(c.name); c.nameAuto = false; } else { c.nameSuffix = n; c.nameAuto = true; }
      });
    }
    if (q.kind === 'form' || q.kind === 'cs') {
      if (settings.naming !== 'numbers') {
        const names = q.choices.map((c) => c.name || q.tag + (keywords(c.text, 2) || c.id));
        uniquify(names.map((n) => sanitizeTag(n))).forEach((n, i) => { q.choices[i].name = n; });
      }
    }
  }

  // Generated tags that collide: add the word that tells them apart
  // ("AddWays" x4 -> "AddWaysParalegals", "AddWaysFellows", ...).
  {
    const groups = {};
    for (const { q } of all) if (q.tagSource === 'generated' && q.kind !== 'db') (groups[q.tag.toLowerCase()] = groups[q.tag.toLowerCase()] || []).push(q);
    for (const list of Object.values(groups)) {
      if (list.length < 2) continue;
      const words = list.map((q) => keywords(q.text, 8).match(/[A-Z0-9][a-z0-9]*/g) || []);
      list.forEach((q, i) => {
        const others = new Set(words.filter((_, j) => j !== i).flat());
        const distinct = words[i].find((w) => !others.has(w) && !q.tag.includes(w));
        if (!distinct) return;
        // Within the 20-character limit, keep the distinguishing word and drop
        // shared words from the front: "DifficultAfford"+"Textbooks" -> "AffordTextbooks".
        const parts = q.tag.match(/[A-Z]{2,}(?=[A-Z][a-z]|$)|[A-Z]?[a-z0-9]+|[A-Z]+/g) || [q.tag];
        while (parts.length > 1 && parts.join('').length + distinct.length > MAX_NAME) parts.shift();
        q.tag = sanitizeTag(parts.join('') + distinct);
      });
    }
  }

  // Unique question tags + matrix row tags across the survey.
  {
    const qs = all.map((x) => x.q);
    const uq = uniquify(qs.map((q) => q.tag));
    qs.forEach((q, i) => { q.tag = uq[i]; });
    // Multi-select choice names take the final question name as their stem.
    for (const q of qs) for (const c of q.choices) if (c.nameAuto) c.name = stemmedName(q.tag, c.nameSuffix);
    const used = new Set(qs.map((q) => q.tag.toLowerCase()));
    for (const q of qs) {
      if (q.kind !== 'matrix') continue;
      for (const c of q.choices) {
        if (!c.name) continue;
        let n = c.name;
        let k = 2;
        while (used.has(n.toLowerCase())) n = numbered(c.name, k++);
        c.name = n;
        used.add(n.toLowerCase());
      }
    }
  }

  // ---- recodes
  for (const { q } of all) {
    if (q.kind === 'mc') {
      const lib = q.libraryEntry && q.libraryEntry.recodes && choiceSetKey(q.choices) === q.libraryEntry.choiceKey ? q.libraryEntry.recodes : null;
      if (lib && !q.choices.some((c) => c.recode != null)) {
        q.choices.forEach((c, i) => { c.recode = String(lib[i]); });
        q.recodeSource = 'library';
      } else assignRecodes(q, q.choices, settings, library, q.consent);
    }
    if (q.kind === 'matrix') assignRecodes(q, q.answers, settings, library, false);
  }

  // ---- logic
  all = allQuestions(survey);
  all.forEach((x, index) => {
    const { q } = x;
    const prev = all.slice(0, index).reverse().find((y) => y.q.kind !== 'db');
    const ctx = { all, index, previous: prev ? prev.q : null, parent: q.parentKey ? byKey[q.parentKey] : null };
    let logic = null;
    const unresolved = [];
    for (const raw of q.rawLogic) {
      const r = resolveCondition(raw, ctx);
      if (r) logic = andGroups(logic, r);
      else unresolved.push(raw);
    }
    if (!q.rawLogic.length && q.parentKey && q.parentChoice) {
      logic = { groups: [{ items: [{ q: q.parentKey, choice: q.parentChoice.id, op: 'Selected' }] }], fuzzy: false };
      q.notes.push(`Follow-up question shown when "${q.parentChoice.text}" is selected (based on indentation in the document).`);
    }
    if (logic) {
      q.logic = logic;
      if (logic.fuzzy) q.notes.push(`Display logic interpreted from the note "${q.rawLogic.join('; ')}" — please verify.`);
    }
    for (const u of unresolved) q.warnings.push(`Could not turn the note "[${u}]" into display logic; set it manually in Qualtrics.`);
    // choice-level logic
    for (const c of q.choices) {
      if (!c.logicRaw.length) continue;
      let cl = null;
      for (const raw of c.logicRaw) {
        const r = resolveCondition(raw, { ...ctx, parent: null });
        if (r) cl = andGroups(cl, r);
        else q.warnings.push(`Could not resolve the choice note "[${raw}]" on "${c.text}".`);
      }
      if (cl) { c.logic = cl; if (cl.fuzzy) q.notes.push(`Choice "${c.text}" display logic interpreted from "${c.logicRaw.join('; ')}" — please verify.`); }
    }
  });

  // ---- skip instructions -> display logic on the skipped questions
  all.forEach((x, index) => {
    for (const c of x.q.choices) {
      if (!c.skipTo) continue;
      const tIdx = all.findIndex((y, j) => j > index && y.q.docNumber && y.q.docNumber.toLowerCase() === String(c.skipTo).toLowerCase());
      if (tIdx < 0) { x.q.warnings.push(`"Skip to ${c.skipTo}" on "${c.text}": question ${c.skipTo} was not found.`); continue; }
      let end = tIdx;
      while (end - 1 > index && all[end - 1].q.kind === 'db') end--; // intro text of the target section
      for (let j = index + 1; j < end; j++) {
        const y = all[j].q;
        if (y.kind === 'db' && all[j].block !== x.block) continue;
        y.logic = andGroups(y.logic, { groups: [{ items: [{ q: x.q.key, choice: c.id, op: 'NotSelected' }] }], fuzzy: false });
        y.notes.push(`Hidden when ${x.q.tag} = "${c.text}" (from "skip to ${c.skipTo}").`);
      }
      x.q.notes.push(`"${c.text}" skips to question ${c.skipTo}: the questions in between get display logic.`);
    }
  });

  // ---- end-of-survey choices: split the block after the question so a branch can follow it
  for (const b of [...survey.blocks]) {
    for (let i = 0; i < b.elements.length; i++) {
      const el = b.elements[i];
      if (el.kind !== 'q' || !el.q.choices.some((c) => c.endSurvey)) continue;
      const rest = b.elements.splice(i + 1);
      if (rest.some((e) => e.kind === 'q')) {
        const nb = { key: `${b.key}x`, name: `${b.name} (cont.)`, elements: rest.filter((e, k) => !(k === 0 && e.kind === 'pb')) };
        survey.blocks.splice(survey.blocks.indexOf(b) + 1, 0, nb);
      }
      b.endAfter = b.endAfter || [];
      b.endAfter.push({ q: el.q.key, choices: el.q.choices.filter((c) => c.endSurvey).map((c) => c.id) });
      break;
    }
  }

  insertLogicPageBreaks(survey);

  // ---- required defaults & readable logic
  for (const { q } of allQuestions(survey)) {
    if (!q.required) q.required = q.kind === 'db' ? 'off' : settings.required;
    if ((q.kind === 'te' || q.kind === 'form') && (q.content === 'number' || q.content === 'email')) {
      q.notes.push(`Add ${q.content === 'number' ? 'number' : 'email'} validation in Qualtrics (Response requirements › Add validation › Content type).`);
    }
    q.logicText = logicText(q.logic, byKey);
    for (const c of q.choices) c.logicText = logicText(c.logic, byKey);
  }
  return survey;
}

/** Insert a page break before any question whose logic depends on a question on the same page. */
export function insertLogicPageBreaks(survey) {
  for (const b of survey.blocks) {
    const out = [];
    let page = new Set();
    for (const el of b.elements) {
      if (el.kind === 'pb') { out.push(el); page = new Set(); continue; }
      const q = el.q;
      const deps = new Set();
      const add = (lg) => { if (lg) for (const g of lg.groups) for (const it of g.items) deps.add(it.q); };
      add(q.logic);
      for (const c of q.choices) add(c.logic);
      if ([...deps].some((k) => page.has(k))) {
        out.push({ kind: 'pb', auto: true });
        page = new Set();
      }
      out.push(el);
      page.add(q.key);
    }
    // no leading / doubled page breaks
    b.elements = out.filter((e, i) => !(e.kind === 'pb' && (i === 0 || (out[i - 1] && out[i - 1].kind === 'pb') || i === out.length - 1)));
  }

}

/**
 * Name of a multi-select choice: question stem + "_" + choice part, within the
 * 20-character limit. The stem is kept to 10 characters so every choice of a
 * question shares the same stem and the choice part stays readable.
 */
export function stemmedName(tag, suffix) {
  // Stem: whole words from the start of the question name, up to 10 characters
  // ("FormatDegree" -> "Format"); a single longer word is trimmed.
  const parts = String(tag).match(/[A-Z]{2,}(?=[A-Z][a-z]|[0-9_]|$)|[A-Z]?[a-z0-9]+|[A-Z]+|[0-9]+/g) || [String(tag)];
  let stem = '';
  for (const p of parts) { if ((stem + p).length > 10) break; stem += p; }
  if (!stem) stem = fitName(parts[0], 10);
  return `${stem}_${fitName(suffix, MAX_NAME - stem.length - 1)}`;
}
