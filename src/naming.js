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

function cap(w) {
  if (/^[A-Z0-9-]{2,}$/.test(w)) return w.replace(/-/g, ''); // acronyms: MSW, IV-E -> IVE
  const lw = w.toLowerCase();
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

export function keywords(text, max = 2) {
  const words = cleanWords(stripLeadins(text)).filter((w) => !STOP.has(w.toLowerCase()) && !/^\d+$/.test(w));
  return words.slice(0, max).map(cap).join('');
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
  const k = keywords(t, 2);
  return k || t.slice(0, 12).replace(/[^A-Za-z0-9]/g, '') || 'Choice';
}

/** Prefix for matrix-row tags, e.g. "Knowledge" -> "KNOW". */
export function matrixPrefix(tag) {
  const letters = String(tag || 'M').replace(/[^A-Za-z]/g, '');
  return (letters.slice(0, 4) || 'M').toUpperCase();
}

export function sanitizeTag(tag) {
  // Qualtrics export tags: keep letters, numbers, _ . -
  let t = String(tag || '').replace(/\s+/g, '').replace(/[^A-Za-z0-9_.\-]/g, '');
  if (!t) t = 'Q';
  if (/^[0-9]/.test(t)) t = 'Q' + t;
  return t.slice(0, 40);
}

/** Make every value in `items` unique by adding a numeric suffix. */
export function uniquify(names) {
  const seen = new Map();
  const out = [];
  const counts = new Map();
  for (const n of names) counts.set(n.toLowerCase(), (counts.get(n.toLowerCase()) || 0) + 1);
  for (const n of names) {
    const key = n.toLowerCase();
    if (counts.get(key) === 1) { out.push(n); seen.set(key, 1); continue; }
    let i = (seen.get(key) || 0) + 1;
    let cand = `${n}${i}`;
    while (counts.has(cand.toLowerCase()) && cand.toLowerCase() !== key) { i++; cand = `${n}${i}`; }
    seen.set(key, i);
    out.push(cand);
  }
  // Second pass in case suffixes collided with existing names.
  const final = [];
  const used = new Set();
  for (let n of out) {
    let c = n;
    let i = 2;
    while (used.has(c.toLowerCase())) c = `${n}_${i++}`;
    used.add(c.toLowerCase());
    final.push(c);
  }
  return final;
}
