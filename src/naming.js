// Variable-name (DataExportTag) generation in the style of the example
// surveys: short CamelCase tags built from the key words of the question
// (e.g. "DegreeProgram", "Zipcode", "FinSupport"), prefix + keyword tags for
// matrix rows ("KNOWMiTEAM") and short names for multi-select choices.

const STOP = new Set(`a an the and or but nor of to in on at by for from with without into onto about above below
over under than then as is are was were be been being am do does did done doing have has had having will would
shall should can could may might must i me my mine we us our ours you your yours he him his she her hers it its
they them their theirs this that these those there here what which who whom whose when where why how whether
if any all each every some such no not only own same so too very s t just also please select apply following
best describes describe statement statements item items rate level extent agreement agree disagree indicate
think thinking currently current approximately often much many one following: e.g eg i.e ie etc yes
check answer question questions survey regarding following. other others most more less like would
please, kind type types per you've you're i'm don't didn't doesn't isn't aren't we're it's that's
general overall typically usually ever okay sure able feel feels felt enough get got make made going
point past month months week weeks day days year still need needs want think know based given statement
rating time times whether experience experienced respond response responses following: seem seemed
able. thinking provide provided receive received use used say said tell share describe`.split(/\s+/));

// Well-known concepts -> tag, checked against the question text.
const KNOWN = [
  [/\bzip\s*-?\s*code|\bpostal code/i, 'Zipcode'],
  [/\b(what is your|your) age\b|\bage in years|\bhow old\b/i, 'Age'],
  [/\bgender\b|\bsex\b/i, 'Gender'],
  [/\brace\b|\bethnicit|\bracial\b/i, 'Race'],
  [/\bsexual orientation\b/i, 'SexualOrientation'],
  [/\bhighest level of (education|school)|\beducation(al)? (level|attainment)/i, 'Education'],
  [/\bhousehold income\b|\bannual income\b/i, 'Income'],
  [/\bemployment status\b/i, 'Employment'],
  [/\bhousing (situation|status)\b/i, 'Housing'],
  [/\bmarital status\b/i, 'MaritalStatus'],
  [/\bfirst and last name\b|\byour (full )?name\b/i, 'Name'],
  [/\bemail address\b|\byour email\b/i, 'Email'],
  [/\bphone number\b/i, 'Phone'],
  [/\bconsent\b|\bagree to participate\b/i, 'Consent'],
  [/\bcounty|counties\b/i, 'County'],
  [/^(is there )?anything else\b/i, 'AnythingElse'],
];

const ABBREV = {
  organization: 'Org', organizational: 'Org', information: 'Info', experience: 'Exp', experiences: 'Exp',
  satisfaction: 'Satisfaction', satisfied: 'Satisfied', professional: 'Prof', development: 'Dev',
  financial: 'Fin', education: 'Edu', educational: 'Edu', employment: 'Employ', employed: 'Employed',
  community: 'Comm', department: 'Dept', percentage: 'Pct', percent: 'Pct', number: 'Num',
  training: 'Training', representation: 'Rep', recommendation: 'Rec', additional: 'Add',
  behavioral: 'Beh', management: 'Mgmt', government: 'Govt', university: 'Univ', program: 'Program',
  programs: 'Programs', services: 'Services', service: 'Service', supervision: 'Supervision',
};

function cleanWords(text) {
  return String(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/\([^)]*\)/g, ' ') // parentheticals are usually examples
    .replace(/[^A-Za-z0-9'\- ]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[-']+|[-']+$/g, ''))
    .filter(Boolean);
}

// Words that carry little meaning on their own: verbs that frame a question
// ("complete", "provide", "prevent") score lowest, generic nouns next, and
// everything else (the topic: "telehealth", "salary", "caseload") highest.
const VAGUE = new Set(`be been being have has had do does did go goes going went get gets got make makes made take takes
took taken give gives given use uses using used feel feels felt think know want wants need needs provide provides
provided providing offer offers offered receive received complete completed completing require required requires
continue continuing continued prevent prevents prevented prepare prepared preparing appear appears allow allows allowed
describe describes described select answer share tell help helps helped try tried trying find found keep kept leave
left become include includes including consider considered affect affects affected participate participated
participating apply plan planned intend anticipate distribute distributed assign assigned serve serves served face
faces faced relate related regarding based like likely would could should can will may might must able better best
good well often ever really fully mostly also around behalf among across within without toward towards anything
something everything someone anyone everyone nothing thing things way ways kind kinds type types part parts sort
lot lots much many more most less least main primary general overall different various certain specific particular
current currently typical typically usually approximately average several each every same other another
while during before after since until whether answering answered involve involved include encounter experienced
regularly frequently sometimes always never rarely occasionally via else youd you'd send sent long
practiced share shared`.split(/\s+/));
const GENERIC = new Set(`agency agencies organization organizations org company people person
persons individual individuals staff member members client clients someone team office area areas number amount
level levels extent percentage percent rate rates time times year years month months week weeks day days work
job role reason reasons factor factors aspect aspects item items following issue issues question questions`.split(/\s+/));

function stemOf(w) {
  const lw = w.toLowerCase();
  return lw.replace(/(ing|ed|es|s)$/, '');
}

function score(w) {
  const lw = w.toLowerCase();
  if (VAGUE.has(lw) || VAGUE.has(stemOf(w)) || VAGUE.has(stemOf(w) + 'e')) return 1;
  if (GENERIC.has(lw) || GENERIC.has(stemOf(w))) return 2;
  return 3;
}

function cap(w) {
  const lw = w.toLowerCase();
  // Real acronyms (MSW, LMSW, SUD, IV-E) stay in capitals; words written in
  // capitals for emphasis (PURE, FRUIT, TYPE) get normal capitalisation.
  if (/^[A-Z0-9-]{2,}$/.test(w) && (w.replace(/-/g, '').length <= 4 && !VAGUE.has(lw) && !GENERIC.has(lw) && !/^(type|pure|kind|home|food|meal|meals|time|work|other)$/.test(lw))) return w.replace(/-/g, '');
  if (ABBREV[lw]) return ABBREV[lw];
  return lw.charAt(0).toUpperCase() + lw.slice(1).replace(/[-']/g, '');
}

// Lead-in phrases that frame a question but say nothing about its subject.
const LEADIN = [
  /^\s*(in|during|over|within|for)\s+the\s+(past|last|next)\s+(\d+|few|several|one|two|three|six|twelve)?\s*(days?|weeks?|months?|years?)\s*,?\s*/i,
  /^\s*(on average|in general|overall|in total|approximately|roughly|currently|at this point in time|at this time|right now|thinking about [^,]+|regardless of [^,]+|before [^,]+|after [^,]+|while [^,]+|when [^,]+),\s*/i,
  /^\s*(section|part)\s+[0-9ivxlc]+\s*[:.)\-–]\s*/i,
  /^\s*[A-Z0-9]{1,3}[.)]\s+/,
];

function stripLeadins(text) {
  let t = String(text || '');
  // "Please rate ... the following statement: I have access to ..." -> use the statement.
  const colon = /\b(following|this) (statement|item)s?\s*:\s*(.+)$/i.exec(t);
  if (colon) t = colon[3];
  for (let k = 0; k < 3; k++) for (const re of LEADIN) t = t.replace(re, '');
  return t;
}

/**
 * The most meaningful `max` words of a question, in their original order.
 * Words are ranked by `score` (topic words first), ties keep document order.
 */
export function keywords(text, max = 2) {
  const words = cleanWords(stripLeadins(text)).filter((w) => !STOP.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const seen = new Set();
  const uniq = words.filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const ranked = uniq.map((w, i) => ({ w, i, s: score(w) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max);
  return ranked.sort((a, b) => a.i - b.i).map((x) => cap(x.w)).join('');
}

// Short texts (answer choices) keep everyday words such as "time" or "work";
// only grammatical words are dropped.
const FUNCTION_WORDS = new Set(`a an the and or but nor of to in on at by for from with into onto about as is are was
were be been am do does did i me my we us our you your he she it its they them their this that these those
there here than then so very just also please e.g eg i.e ie etc not no`.split(/\s+/));

export function choiceKeywords(text, max = 2) {
  const words = cleanWords(text).filter((w) => !FUNCTION_WORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));
  const ranked = words.map((w, i) => ({ w, i, s: score(w) === 1 ? 1 : 2 })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max);
  return ranked.sort((a, b) => a.i - b.i).map((x) => cap(x.w)).join('');
}

/** A short CamelCase tag for a question. */
export function questionTag(text, opts = {}) {
  const t = String(text || '');
  for (const [re, tag] of KNOWN) if (re.test(t)) return tag;
  const k = keywords(t, opts.words || 2);
  return k || 'Q';
}

/** Short name for a choice (multi-select VariableNaming). */
export function choiceName(text) {
  const t = String(text || '').trim();
  if (/^none( of (the|these) above)?\b|^not applicable|^n\/?a\b/i.test(t)) return /^none/i.test(t) ? 'None' : 'NA';
  if (/prefer not|decline to|rather not/i.test(t)) return 'PNTA';
  if (/^(other|preferred response not listed|prefer to self-describe|self-describe|something else)/i.test(t)) return 'Other';
  if (/^(don'?t|do not) know|^unsure|^not sure/i.test(t)) return 'DK';
  const k = choiceKeywords(t, 2);
  return k || t.slice(0, 12).replace(/[^A-Za-z0-9]/g, '') || 'Choice';
}

/** Prefix for matrix-row tags, e.g. "Knowledge" -> "KNOW". */
export function matrixPrefix(tag) {
  const letters = String(tag || 'M').replace(/[^A-Za-z]/g, '');
  return (letters.slice(0, 4) || 'M').toUpperCase();
}

// Qualtrics limits variable names (question export tags) to 20 characters;
// every name the converter writes is kept within this limit.
export const MAX_NAME = 20;

function nameParts(name) {
  return String(name).match(/[A-Z]{2,}(?=[A-Z][a-z]|[0-9_.\-]|$)|[A-Z]?[a-z]+|[A-Z]+|[0-9]+|[_.\-]/g) || [String(name)];
}

/**
 * Shorten a CamelCase name to `max` characters by trimming its longest words a
 * letter at a time (each keeps at least 3 letters), so every word stays
 * recognisable: "BarriersAccessingInvestigative" -> "BarriAccesInvestiga".
 */
export function fitName(name, max = MAX_NAME) {
  const s = String(name || '');
  if (s.length <= max) return s;
  const parts = nameParts(s);
  const total = () => parts.reduce((n, p) => n + p.length, 0);
  while (total() > max) {
    let idx = -1;
    let len = 3;
    parts.forEach((p, i) => { if (/[A-Za-z]/.test(p) && p.length > len) { len = p.length; idx = i; } });
    if (idx < 0) break;
    let w = parts[idx].slice(0, -1);
    for (let k = 0; k < 2 && w.length > 3 && /[aeiouy]$/i.test(w); k++) w = w.slice(0, -1);
    parts[idx] = w;
  }
  let out = parts.join('');
  if (out.length > max) out = out.slice(0, max);
  return out.replace(/[_.\-]+$/, '');
}

export function sanitizeTag(tag) {
  // Qualtrics export tags: keep letters, numbers, _ . -
  let t = String(tag || '').replace(/\s+/g, '').replace(/[^A-Za-z0-9_.\-]/g, '');
  if (!t) t = 'Q';
  if (/^[0-9]/.test(t)) t = 'Q' + t;
  return fitName(t, MAX_NAME);
}

/** A name with a number appended, still within the limit: ("LongName", 2) -> "LongNam2". */
export function numbered(name, i, max = MAX_NAME) {
  const sfx = String(i);
  return fitName(name, max - sfx.length) + sfx;
}

/** Make every value unique (case-insensitive) by adding a number, staying within the limit. */
export function uniquify(names, max = MAX_NAME) {
  const counts = new Map();
  for (const n of names) counts.set(n.toLowerCase(), (counts.get(n.toLowerCase()) || 0) + 1);
  const used = new Set(names.filter((n) => counts.get(n.toLowerCase()) === 1).map((n) => n.toLowerCase()));
  const next = new Map();
  return names.map((n) => {
    const key = n.toLowerCase();
    if (counts.get(key) === 1) return n;
    let i = next.get(key) || 1;
    let cand = numbered(n, i, max);
    while (used.has(cand.toLowerCase())) cand = numbered(n, ++i, max);
    next.set(key, i + 1);
    used.add(cand.toLowerCase());
    return cand;
  });
}
