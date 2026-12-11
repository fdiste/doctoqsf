// Writes the survey model as a Qualtrics .qsf (JSON) document, mirroring the
// structure of real Qualtrics exports (SurveyEntry + SurveyElements: BL, FL,
// PROJ, QC, RS, SCO, SO, STAT and one SQ per question).

import { htmlToText, escapeHtml } from './text.js';

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function rid(prefix, rand) {
  let s = '';
  for (let i = 0; i < 15; i++) s += ALNUM[Math.floor(rand() * ALNUM.length)];
  return `${prefix}_${s}`;
}

// Small deterministic PRNG so the same document gives the same IDs (handy for diffs/tests).
function seededRandom(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuid(rand) {
  const h = () => Math.floor(rand() * 16).toString(16);
  const part = (n) => Array.from({ length: n }, h).join('');
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

function opts_brand(survey) {
  return (survey.settings && survey.settings.brandId) || '';
}

function pad(n) { return String(n).padStart(2, '0'); }
function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function shortDesc(text, n = 100) {
  const t = htmlToText(text).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 3)}...` : t;
}

function validation(q) {
  const force = q.required === 'on' ? { ForceResponse: 'ON', ForceResponseType: 'ON' }
    : q.required === 'request' ? { ForceResponse: 'RequestResponse', ForceResponseType: 'RequestResponse' }
      : { ForceResponse: 'OFF' };
  if (q.kind === 'db') return { Settings: { Type: 'None' } };
  // Only validation shapes seen in real Qualtrics exports are written; number and
  // email checks are left as notes to add in Qualtrics after import.
  if (q.kind === 'te' && q.content === 'zip') {
    return { Settings: { ForceResponse: force.ForceResponse, ForceResponseType: force.ForceResponseType || 'ON', Type: 'MinChar', MinChars: '5', TotalChars: '1' } };
  }
  if (q.kind === 'cs') {
    return { Settings: { ...force, Type: 'ChoicesTotal', ChoiceTotal: String(q.total || '100'), EnforceRange: 'OFF' } };
  }
  if (q.kind === 'mc' && q.multi && q.range && (q.range.min || q.range.max)) {
    return { Settings: { ...force, ForceResponseType: force.ForceResponseType || 'ON', Type: 'ChoiceRange', MinChoices: q.range.min || '', MaxChoices: q.range.max || '' } };
  }
  return { Settings: { ...force, Type: 'None' } };
}

export function writeQsf(survey, opts = {}) {
  const now = opts.now || new Date();
  const rand = seededRandom(opts.seed || `${survey.name}|${stamp(now)}`);
  const surveyId = rid('SV', rand);
  const ownerId = rid('UR', rand); // Qualtrics assigns the real owner on import
  const rsId = rid('RS', rand);

  // ---- assign QIDs in survey order
  const qid = {};
  const qByKey = {};
  let n = 0;
  for (const b of survey.blocks) {
    for (const el of b.elements) {
      if (el.kind !== 'q') continue;
      n += 1;
      qid[el.q.key] = `QID${n}`;
      qByKey[el.q.key] = el.q;
    }
  }

  function expr(item, first) {
    const q = qByKey[item.q];
    const id = qid[item.q];
    const c = q && q.choices.find((x) => x.id === item.choice);
    const loc = `q://${id}/SelectableChoice/${item.choice}`;
    const conj = first ? 'If' : item.conj || 'Or';
    const e = {
      LogicType: 'Question',
      QuestionID: id,
      QuestionIsInLoop: 'no',
      ChoiceLocator: loc,
      Operator: item.op,
      QuestionIDFromLocator: id,
      LeftOperand: loc,
      Type: 'Expression',
      Description: `<span class="ConjDesc">${conj}</span> <span class="QuestionDesc">${escapeHtml(shortDesc(q ? q.html || q.text : ''))}</span> <span class="LeftOpDesc">${escapeHtml(c ? c.text : '')}</span> <span class="OpDesc">${item.op === 'Selected' ? 'Is Selected' : 'Is Not Selected'}</span> `,
    };
    if (!first) e.Conjuction = item.conj || 'Or';
    return e;
  }

  function booleanExpression(logic, { inPage = true } = {}) {
    if (!logic || !logic.groups || !logic.groups.length) return null;
    const out = {};
    let gi = 0;
    for (const g of logic.groups) {
      const items = g.items.filter((it) => qid[it.q]);
      if (!items.length) continue;
      const set = {};
      items.forEach((it, i) => { set[String(i)] = expr(it, i === 0); });
      set.Type = gi === 0 ? 'If' : 'And';
      out[String(gi)] = set;
      gi++;
    }
    if (!gi) return null;
    out.Type = 'BooleanExpression';
    if (inPage) out.inPage = false;
    return out;
  }

  function choicesDict(q, { forMatrixRows = false } = {}) {
    const dict = {};
    for (const c of q.choices) {
      const d = { Display: c.html || escapeHtml(c.text) };
      if (c.textEntry && (q.kind === 'mc' || q.kind === 'matrix' || q.kind === 'cs')) d.TextEntry = 'true';
      if (c.exclusive && q.kind === 'mc' && q.multi) d.ExclusiveAnswer = true;
      const dl = booleanExpression(c.logic);
      if (dl) d.DisplayLogic = dl;
      dict[String(c.id)] = d;
    }
    return dict;
  }

  function sq(q) {
    const id = qid[q.key];
    const text = q.html || escapeHtml(q.text);
    const p = {
      QuestionText: text,
      DefaultChoices: false,
      DataExportTag: q.tag,
      QuestionID: id,
      QuestionType: null,
      Selector: null,
      DataVisibility: { Private: false, Hidden: false },
      Configuration: { QuestionDescriptionOption: 'UseText' },
      QuestionDescription: shortDesc(text, 1000),
      Validation: validation(q),
      GradingData: [],
      Language: [],
      NextChoiceId: 4,
      NextAnswerId: 1,
    };
    switch (q.kind) {
      case 'db':
        Object.assign(p, { QuestionType: 'DB', Selector: 'TB', ChoiceOrder: [] });
        break;
      case 'mc': {
        const sel = q.selector || (q.multi ? 'MAVR' : 'SAVR');
        Object.assign(p, { QuestionType: 'MC', Selector: sel });
        if (sel !== 'DL' && sel !== 'SB') p.SubSelector = 'TX';
        if (sel === 'MACOL' || sel === 'SACOL') Object.assign(p.Configuration, { TextPosition: 'inline', NumColumns: q.columns || 2 });
        p.Choices = choicesDict(q);
        p.ChoiceOrder = q.choices.map((c) => c.id);
        p.NextChoiceId = q.choices.length + 1;
        if (q.choices.some((c) => c.recode != null)) {
          p.RecodeValues = {};
          for (const c of q.choices) p.RecodeValues[String(c.id)] = String(c.recode != null ? c.recode : c.id);
        }
        if (q.choices.some((c) => c.name)) {
          p.VariableNaming = {};
          for (const c of q.choices) p.VariableNaming[String(c.id)] = c.name || c.text;
        }
        if (q.randomize) {
          const fixed = q.choices.filter((c) => c.exclusive || c.textEntry || /^none|prefer not|don'?t know/i.test(c.text));
          if (fixed.length) {
            p.Randomization = {
              Advanced: {
                FixedOrder: q.choices.map((c) => (fixed.includes(c) ? String(c.id) : '{~Randomized~}')),
                RandomizeAll: q.choices.filter((c) => !fixed.includes(c)).map((c) => String(c.id)),
                RandomSubSet: [],
                Undisplayed: [],
                TotalRandSubset: 0,
              },
              EvenPresentation: false,
              TotalRandSubset: '',
              Type: 'Advanced',
            };
          } else {
            p.Randomization = { Advanced: null, TotalRandSubset: '', Type: 'All' };
          }
        }
        break;
      }
      case 'matrix': {
        Object.assign(p, {
          QuestionType: 'Matrix',
          Selector: 'Likert',
          SubSelector: q.multi ? 'MultipleAnswer' : 'SingleAnswer',
        });
        Object.assign(p.Configuration, { TextPosition: 'inline', ChoiceColumnWidth: 25, RepeatHeaders: 'none', WhiteSpace: 'OFF', MobileFirst: true });
        p.Choices = choicesDict(q, { forMatrixRows: true });
        p.ChoiceOrder = q.choices.map((c) => c.id);
        p.Answers = {};
        for (const a of q.answers) p.Answers[String(a.id)] = { Display: a.html || escapeHtml(a.text) };
        p.AnswerOrder = q.answers.map((a) => a.id);
        p.NextChoiceId = q.choices.length + 1;
        p.NextAnswerId = q.answers.length + 1;
        p.ChoiceDataExportTags = q.choices.some((c) => c.name) ? Object.fromEntries(q.choices.map((c) => [String(c.id), c.name || `${q.tag}_${c.id}`])) : false;
        if (q.answers.some((a) => a.recode != null)) {
          p.RecodeValues = {};
          for (const a of q.answers) p.RecodeValues[String(a.id)] = String(a.recode != null ? a.recode : a.id);
        }
        break;
      }
      case 'te':
        Object.assign(p, { QuestionType: 'TE', Selector: q.size || 'ML', SearchSource: { AllowFreeResponse: 'false' } });
        break;
      case 'form':
        Object.assign(p, { QuestionType: 'TE', Selector: 'FORM', SearchSource: { AllowFreeResponse: 'false' } });
        p.Choices = {};
        for (const c of q.choices) {
          const d = { Display: c.html || escapeHtml(c.text) };
          p.Choices[String(c.id)] = d;
        }
        p.ChoiceOrder = q.choices.map((c) => c.id);
        p.NextChoiceId = q.choices.length + 1;
        break;
      case 'cs':
        Object.assign(p, { QuestionType: 'CS', Selector: 'VRTL', SubSelector: 'TX', Labels: [], ClarifyingSymbolType: 'After' });
        if (String(q.total || '') === '100' || /percent|%/i.test(q.text)) p.ClarifyingSymbol = '%';
        p.Choices = choicesDict(q);
        p.ChoiceOrder = q.choices.map((c) => c.id);
        p.NextChoiceId = q.choices.length + 1;
        if (q.choices.some((c) => c.name)) p.VariableNaming = Object.fromEntries(q.choices.map((c) => [String(c.id), c.name || c.text]));
        break;
      default:
        throw new Error(`Unknown question kind "${q.kind}" for ${q.tag}`);
    }
    const dl = booleanExpression(q.logic);
    if (dl) p.DisplayLogic = dl;
    return {
      SurveyID: surveyId,
      Element: 'SQ',
      PrimaryAttribute: id,
      SecondaryAttribute: shortDesc(text, 100),
      TertiaryAttribute: null,
      Payload: p,
    };
  }

  // ---- blocks
  const blockIds = survey.blocks.map(() => rid('BL', rand));
  const blocks = survey.blocks.map((b, i) => {
    const out = {
      Type: i === 0 ? 'Default' : 'Standard',
      SubType: '',
      Description: (b.name || `Block ${i + 1}`).slice(0, 200),
      ID: blockIds[i],
      BlockElements: b.elements.map((el) => (el.kind === 'pb' ? { Type: 'Page Break' } : { Type: 'Question', QuestionID: qid[el.q.key] })),
      Options: { BlockLocking: 'false', RandomizeQuestions: 'false', BlockVisibility: 'Expanded' },
    };
    if (i === 0) delete out.SubType;
    return out;
  });
  blocks.push({ Type: 'Trash', Description: 'Trash / Unused Questions', ID: rid('BL', rand), BlockElements: [] });

  // ---- flow
  let fl = 1;
  const flow = [];
  survey.blocks.forEach((b, i) => {
    flow.push({ Type: i === 0 ? 'Block' : 'Standard', ID: blockIds[i], FlowID: `FL_${++fl}`, Autofill: [] });
    for (const end of b.endAfter || []) {
      const logic = { groups: [{ items: end.choices.map((c) => ({ q: end.q, choice: c, op: 'Selected' })) }] };
      const be = booleanExpression(logic, { inPage: false });
      if (!be) continue;
      flow.push({ Type: 'Branch', FlowID: `FL_${++fl}`, Description: 'New Branch', BranchLogic: be, Flow: [{ Type: 'EndSurvey', FlowID: `FL_${++fl}` }] });
    }
  });

  const questions = [];
  for (const b of survey.blocks) for (const el of b.elements) if (el.kind === 'q') questions.push(sq(el.q));

  const learned = survey.options || null; // learned from the team's own exports
  const brandId = (learned && learned.brandId) || opts_brand(survey);
  const baseSo = {
    BackButton: 'false',
    SaveAndContinue: 'true',
    SurveyProtection: 'PublicSurvey',
    BallotBoxStuffingPrevention: 'false',
    NoIndex: 'Yes',
    SecureResponseFiles: 'true',
    SurveyExpiration: 'None',
    SurveyTermination: 'DefaultMessage',
    Header: '',
    Footer: '',
    ProgressBarDisplay: 'None',
    PartialData: '+1 week',
    ValidationMessage: null,
    PreviousButton: '',
    NextButton: '',
    SurveyTitle: survey.name,
    SurveyMetaDescription: survey.name,
    NewScoring: 1,
    EOSMessage: null,
    ShowExportTags: 'false',
    CollectGeoLocation: 'false',
    PasswordProtection: 'No',
    AnonymizeResponse: 'No',
    RefererCheck: 'No',
    RecaptchaV3: 'false',
    ConfirmStart: false,
    AutoConfirmStart: false,
    RelevantID: 'false',
    RelevantIDLockoutPeriod: '+30 days',
    ResponseSummary: 'No',
    EmailThankYou: 'false',
    ValidateMessage: 'false',
    InactiveSurvey: 'DefaultMessage',
    PartialDataCloseAfter: 'LastActivity',
    AvailableLanguages: { EN: [] },
    ProtectSelectionIds: true,
    BallotBoxStuffingPreventionBehavior: null,
    BallotBoxStuffingPreventionMessage: null,
    BallotBoxStuffingPreventionMessageLibrary: null,
    BallotBoxStuffingPreventionURL: null,
    UseCustomSurveyLinkCompletedMessage: null,
    SurveyLinkCompletedMessage: null,
    SurveyLinkCompletedMessageLibrary: null,
    EOSMessageLibrary: null,
    EOSRedirectURL: null,
    ThankYouEmailMessageLibrary: null,
    ThankYouEmailMessage: null,
    ValidationMessageLibrary: null,
    InactiveMessageLibrary: null,
    InactiveMessage: null,
    PartialDeletion: null,
    SkinLibrary: brandId || undefined,
    SkinType: 'templated',
    Skin: { brandingId: null, templateId: '*base', overrides: { contrast: 1 } },
  };
  // Theme, buttons and other options come from the most recent past survey when known.
  const so = { ...baseSo, ...((learned && learned.surveyOptions) || {}), SurveyTitle: survey.name, SurveyMetaDescription: survey.name };
  if (!so.SkinLibrary) delete so.SkinLibrary;

  const el = (Element, PrimaryAttribute, SecondaryAttribute, Payload, TertiaryAttribute = null) => ({
    SurveyID: surveyId, Element, PrimaryAttribute, SecondaryAttribute, TertiaryAttribute, Payload,
  });

  return {
    SurveyEntry: {
      SurveyID: surveyId,
      SurveyName: survey.name,
      SurveyDescription: null,
      SurveyOwnerID: ownerId,
      SurveyBrandID: brandId || '',
      DivisionID: null,
      SurveyLanguage: 'EN',
      SurveyActiveResponseSet: rsId,
      SurveyStatus: 'Inactive',
      SurveyStartDate: '0000-00-00 00:00:00',
      SurveyExpirationDate: '0000-00-00 00:00:00',
      SurveyCreationDate: stamp(now),
      CreatorID: ownerId,
      LastModified: stamp(now),
      LastAccessed: '0000-00-00 00:00:00',
      LastActivated: '0000-00-00 00:00:00',
      Deleted: null,
    },
    SurveyElements: [
      el('BL', 'Survey Blocks', null, blocks),
      el('FL', 'Survey Flow', null, { Type: 'Root', FlowID: 'FL_1', Flow: flow, Properties: { Count: fl } }),
      el('PL', 'Preview Link', null, { PreviewType: 'Brand', PreviewID: uuid(rand) }),
      el('PROJ', 'CORE', null, { ProjectCategory: 'CORE', SchemaVersion: '1.1.0' }, '1.1.0'),
      el('QC', 'Survey Question Count', String(questions.length), null),
      el('RS', rsId, 'Default Response Set', null),
      el('SCO', 'Scoring', null, {
        ScoringCategories: [], ScoringCategoryGroups: [], ScoringSummaryCategory: null,
        ScoringSummaryAfterQuestions: 0, ScoringSummaryAfterSurvey: 0, DefaultScoringCategory: null, AutoScoringCategory: null,
      }),
      el('SO', 'Survey Options', null, so),
      ...questions,
      el('STAT', 'Survey Statistics', null, { MobileCompatible: true, ID: 'Survey Statistics' }),
    ],
  };
}

/**
 * Structural checks on a generated .qsf. Returns a list of problems (empty = OK).
 */
export function validateQsf(qsf) {
  const problems = [];
  const els = qsf.SurveyElements || [];
  const sqs = els.filter((e) => e.Element === 'SQ');
  const ids = new Set(sqs.map((e) => e.Payload.QuestionID));
  const bl = els.find((e) => e.Element === 'BL');
  const fl = els.find((e) => e.Element === 'FL');
  if (!bl) problems.push('Missing BL (blocks) element');
  if (!fl) problems.push('Missing FL (flow) element');
  const tags = new Map();
  const inBlocks = new Set();
  if (bl) {
    for (const b of bl.Payload) {
      for (const be of b.BlockElements) {
        if (be.Type === 'Question') {
          if (!ids.has(be.QuestionID)) problems.push(`Block "${b.Description}" references missing ${be.QuestionID}`);
          if (inBlocks.has(be.QuestionID)) problems.push(`${be.QuestionID} appears in more than one block`);
          inBlocks.add(be.QuestionID);
        }
      }
    }
  }
  for (const id of ids) if (!inBlocks.has(id)) problems.push(`${id} is not in any block`);
  const blockIds = new Set(bl ? bl.Payload.map((b) => b.ID) : []);
  const walk = (flow) => {
    for (const f of flow || []) {
      if ((f.Type === 'Block' || f.Type === 'Standard') && !blockIds.has(f.ID)) problems.push(`Flow references missing block ${f.ID}`);
      if (f.Flow) walk(f.Flow);
    }
  };
  if (fl) walk(fl.Payload.Flow);
  const checkLogic = (logic, where) => {
    if (!logic) return;
    for (const [k, set] of Object.entries(logic)) {
      if (!/^\d+$/.test(k)) continue;
      for (const [kk, ex] of Object.entries(set)) {
        if (!/^\d+$/.test(kk)) continue;
        if (!ids.has(ex.QuestionID)) problems.push(`${where}: logic references missing ${ex.QuestionID}`);
        const m = /^q:\/\/(QID\d+)\/SelectableChoice\/(\d+)$/.exec(ex.ChoiceLocator || '');
        if (!m) { problems.push(`${where}: bad choice locator ${ex.ChoiceLocator}`); continue; }
        const tq = sqs.find((e) => e.Payload.QuestionID === m[1]);
        if (tq && !(tq.Payload.Choices || {})[m[2]]) problems.push(`${where}: logic references missing choice ${m[2]} of ${m[1]}`);
      }
    }
  };
  const allTags = new Map();
  const MAX = 20; // Qualtrics variable-name limit
  for (const e of sqs) {
    const p = e.Payload;
    const names = [p.DataExportTag, ...Object.values(p.ChoiceDataExportTags || {}), ...Object.values(p.VariableNaming || {})];
    for (const n of names) if (typeof n === 'string' && n.length > MAX) problems.push(`Variable name "${n}" is longer than ${MAX} characters`);
    const t = (p.DataExportTag || '').toLowerCase();
    if (!t) problems.push(`${p.QuestionID} has no DataExportTag`);
    if (tags.has(t)) problems.push(`Duplicate DataExportTag "${p.DataExportTag}" (${tags.get(t)} and ${p.QuestionID})`);
    tags.set(t, p.QuestionID);
    allTags.set(t, p.QuestionID);
    if (p.QuestionType === 'MC') {
      const ch = Object.keys(p.Choices || {});
      if (!ch.length) problems.push(`${p.QuestionID} (${p.DataExportTag}) has no choices`);
      if ((p.ChoiceOrder || []).some((c) => !p.Choices[String(c)])) problems.push(`${p.QuestionID}: ChoiceOrder has unknown ids`);
      if (p.RecodeValues && Object.keys(p.RecodeValues).some((k) => !p.Choices[k])) problems.push(`${p.QuestionID}: RecodeValues for unknown choice`);
    }
    if (p.QuestionType === 'Matrix') {
      if (!Object.keys(p.Answers || {}).length) problems.push(`${p.QuestionID}: matrix without scale points`);
      if (!Object.keys(p.Choices || {}).length) problems.push(`${p.QuestionID}: matrix without statements`);
      if (p.ChoiceDataExportTags) {
        for (const v of Object.values(p.ChoiceDataExportTags)) {
          const k = String(v).toLowerCase();
          if (allTags.has(k) && allTags.get(k) !== p.QuestionID) problems.push(`Matrix row tag "${v}" duplicates another variable`);
          allTags.set(k, p.QuestionID);
        }
      }
    }
    checkLogic(p.DisplayLogic, `${p.QuestionID}`);
    for (const [cid, c] of Object.entries(p.Choices || {})) checkLogic(c.DisplayLogic, `${p.QuestionID} choice ${cid}`);
  }
  const qc = els.find((e) => e.Element === 'QC');
  if (qc && Number(qc.SecondaryAttribute) !== sqs.length) problems.push('Question count (QC) does not match');
  return problems;
}
