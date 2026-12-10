// Builds a "naming library" from previous Qualtrics .qsf exports so new
// surveys reuse the variable names, choice names and recode values that were
// used before for the same (or nearly the same) questions and answer scales.

import { htmlToText, normalize } from './text.js';

const PLACEHOLDER = /^click to write|^click to write the question text/i;

function kindOf(p) {
  switch (p.QuestionType) {
    case 'MC': return 'mc';
    case 'Matrix': return 'matrix';
    case 'TE': return p.Selector === 'FORM' ? 'form' : 'te';
    case 'DB': return 'db';
    case 'CS': return 'cs';
    default: return String(p.QuestionType || '').toLowerCase();
  }
}

function normText(s) {
  return normalize(htmlToText(s)).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function choiceKey(texts) {
  return texts.map((t) => normalize(t).replace(/[^a-z0-9]+/g, ' ').trim()).join('|');
}

function orderedChoices(p, which) {
  const dict = p[which === 'answers' ? 'Answers' : 'Choices'] || {};
  let order = p[which === 'answers' ? 'AnswerOrder' : 'ChoiceOrder'];
  if (!Array.isArray(order) || !order.length) order = Object.keys(dict);
  return order.map((id) => ({ id: String(id), text: htmlToText((dict[String(id)] || {}).Display || '') })).filter((c) => c.text);
}

/**
 * @param {Array<{name?: string, json: object}>} qsfs   parsed .qsf files
 */
export function buildLibrary(qsfs) {
  const questions = [];
  const choiceSets = {};
  const rows = {};
  const sources = [];
  let options = null;
  let optionsDate = '';
  for (const { name, json } of qsfs) {
    if (!json || !Array.isArray(json.SurveyElements)) continue;
    sources.push(name || (json.SurveyEntry && json.SurveyEntry.SurveyName) || 'survey');
    // Survey options (theme, buttons) and brand of the most recently modified survey,
    // reused so generated files look like and import like the team's own exports.
    const so = json.SurveyElements.find((e) => e.Element === 'SO');
    const modified = (json.SurveyEntry && json.SurveyEntry.LastModified) || '';
    if (so && so.Payload && modified >= optionsDate) {
      optionsDate = modified;
      const payload = { ...so.Payload };
      // drop references to message-library entries owned by a specific user
      for (const k of Object.keys(payload)) if (/Lid$|Mid$/.test(k)) delete payload[k];
      // project-specific look (logo, custom CSS, redirects) is not carried over
      delete payload.CustomStyles;
      delete payload.SurveyTitle; // replaced by the new survey's name on export
      delete payload.SurveyMetaDescription;
      delete payload.EOSRedirectURL;
      if (payload.SurveyTermination === 'Redirect') payload.SurveyTermination = 'DefaultMessage';
      if (payload.Skin && typeof payload.Skin === 'object' && payload.Skin.overrides) {
        const { logo, colors, ...rest } = payload.Skin.overrides;
        payload.Skin = { ...payload.Skin, overrides: rest };
      }
      options = { brandId: (json.SurveyEntry && json.SurveyEntry.SurveyBrandID) || '', surveyOptions: payload };
    }
    // Skip questions that are in the trash block.
    const trash = new Set();
    for (const e of json.SurveyElements) {
      if (e.Element !== 'BL') continue;
      const blocks = Array.isArray(e.Payload) ? e.Payload : Object.values(e.Payload || {});
      for (const b of blocks) if (b && b.Type === 'Trash') for (const be of b.BlockElements || []) if (be.QuestionID) trash.add(be.QuestionID);
    }
    for (const e of json.SurveyElements) {
      if (e.Element !== 'SQ') continue;
      const p = e.Payload || {};
      if (trash.has(p.QuestionID)) continue;
      const text = htmlToText(p.QuestionText || '');
      if (!text || PLACEHOLDER.test(text) || !p.DataExportTag) continue;
      if (/^Q\d+$/.test(p.DataExportTag)) continue; // default tags carry no naming knowledge
      const kind = kindOf(p);
      if (kind === 'db') continue;
      const norm = normText(p.QuestionText);
      const entry = {
        tag: p.DataExportTag,
        kind,
        norm,
        tokens: [...new Set(norm.split(' ').filter((w) => w.length > 2))],
        source: name,
      };
      const choices = orderedChoices(p, 'choices');
      if (kind === 'mc' && choices.length) {
        entry.choiceKey = choiceKey(choices.map((c) => c.text));
        if (p.RecodeValues) {
          entry.recodes = choices.map((c) => p.RecodeValues[c.id] != null ? p.RecodeValues[c.id] : c.id);
          choiceSets[entry.choiceKey] = entry.recodes;
        }
        if (p.VariableNaming && p.Selector && /^MA/.test(p.Selector)) {
          entry.choiceNames = {};
          for (const c of choices) {
            const v = p.VariableNaming[c.id];
            if (v && /^[A-Za-z][\w.-]*$/.test(v)) entry.choiceNames[normalize(c.text)] = v;
          }
        }
      }
      if (kind === 'matrix') {
        const answers = orderedChoices(p, 'answers');
        if (answers.length && p.RecodeValues) {
          choiceSets[choiceKey(answers.map((a) => a.text))] = answers.map((a) => p.RecodeValues[a.id] != null ? p.RecodeValues[a.id] : a.id);
        }
        if (p.ChoiceDataExportTags && typeof p.ChoiceDataExportTags === 'object') {
          entry.rows = {};
          for (const c of choices) {
            const tg = p.ChoiceDataExportTags[c.id];
            if (tg) { entry.rows[normalize(c.text)] = tg; rows[normalize(c.text)] = tg; }
          }
        }
      }
      questions.push(entry);
    }
  }
  return { questions, choiceSets, rows, sources, options };
}

/** Merge several libraries (later ones win). */
export function mergeLibraries(...libs) {
  const out = { questions: [], choiceSets: {}, rows: {}, sources: [], options: null };
  for (const l of libs) {
    if (!l) continue;
    out.questions.push(...(l.questions || []));
    Object.assign(out.choiceSets, l.choiceSets || {});
    Object.assign(out.rows, l.rows || {});
    out.sources.push(...(l.sources || []));
    if (l.options) out.options = l.options;
  }
  return out;
}
