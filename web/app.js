// Browser UI. Bundled after the src/ modules by scripts/build.js, so readDocx,
// interpret, enrich, writeQsf, validateQsf, buildLibrary, mergeLibraries,
// DEFAULT_SETTINGS, logicText, insertLogicPageBreaks, escapeHtml, htmlToText
// are in scope.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => escapeHtml(s == null ? '' : String(s)).replace(/'/g, '&#39;');

const state = {
  survey: null,
  bytes: null,
  fileName: '',
  settings: { ...DEFAULT_SETTINGS },
  baseLibrary: null,
  extraQsfs: [],
  editing: null, // question key whose logic editor is open
  isSample: false,
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

function allQs() {
  return state.survey ? state.survey.blocks.flatMap((b) => b.elements.filter((e) => e.kind === 'q').map((e) => e.q)) : [];
}
function byKey() {
  const m = {};
  for (const q of allQs()) m[q.key] = q;
  return m;
}
function needsCheck(q) {
  return (q.warnings && q.warnings.length) || (q.logic && q.logic.fuzzy && !q.logicVerified) || q.choices.some((c) => c.logic && c.logic.fuzzy && !c.logicVerified);
}
function refreshLogicText() {
  const m = byKey();
  for (const q of allQs()) {
    q.logicText = logicText(q.logic, m);
    for (const c of q.choices) c.logicText = logicText(c.logic, m);
  }
}

// ------------------------------------------------------------------ loading

function library() {
  let lib = state.baseLibrary;
  if (state.extraQsfs.length) lib = mergeLibraries(lib, buildLibrary(state.extraQsfs));
  return lib;
}

async function convert() {
  if (!state.bytes) return;
  try {
    const doc = await readDocx(state.bytes, { JSZip: window.JSZip, DOMParser: window.DOMParser });
    const s = interpret(doc, { fileName: state.fileName });
    enrich(s, { settings: state.settings, library: library() });
    state.survey = s;
    state.editing = null;
    render();
    $('#dl').disabled = false;
  } catch (err) {
    console.error(err);
    $('#app').innerHTML = `<div class="problems">Could not read <b>${esc(state.fileName)}</b>: ${esc(err.message || err)}. Is it a Word .docx file (not .doc or PDF)?</div>`;
    $('#dl').disabled = true;
  }
}

async function openFile(file) {
  if (!file) return;
  if (!/\.docx$/i.test(file.name)) { toast('Please choose a Word .docx file.'); return; }
  state.bytes = await file.arrayBuffer();
  state.fileName = file.name;
  state.isSample = false;
  await convert();
  toast(`Read ${file.name}`);
}

async function loadSample() {
  const b64 = window.__SAMPLE__;
  if (!b64) return;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  state.bytes = bytes.buffer;
  state.fileName = 'Survey_Template.docx';
  state.isSample = true;
  await convert();
}

// ------------------------------------------------------------------ rendering

const TYPES = [
  ['mc-single', 'Multiple choice'],
  ['mc-multi', 'Multi-select'],
  ['mc-dl', 'Dropdown'],
  ['matrix', 'Matrix'],
  ['te-SL', 'Text (one line)'],
  ['te-ML', 'Text (essay)'],
  ['te-number', 'Number'],
  ['te-zip', 'Zip code'],
  ['te-email', 'Email'],
  ['form', 'Form fields'],
  ['cs', 'Constant sum'],
  ['db', 'Descriptive text'],
];

function typeKey(q) {
  if (q.kind === 'mc') return q.selector === 'DL' ? 'mc-dl' : q.multi ? 'mc-multi' : 'mc-single';
  if (q.kind === 'te') return q.content ? `te-${q.content}` : `te-${q.size === 'SL' ? 'SL' : 'ML'}`;
  return q.kind;
}

function setType(q, key) {
  const [k, v] = key.split('-');
  q.kind = k;
  if (k === 'mc') {
    q.multi = v === 'multi';
    q.selector = v === 'dl' ? 'DL' : v === 'multi' ? 'MAVR' : 'SAVR';
    if (!q.choices.length) q.choices = [mkChoice('Choice 1', 1), mkChoice('Choice 2', 2)];
  }
  if (k === 'te') {
    q.content = ['number', 'zip', 'email'].includes(v) ? v : null;
    q.size = v === 'ML' ? 'ML' : 'SL';
  }
  if (k === 'matrix') {
    if (!q.answers.length) q.answers = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'].map((t, i) => ({ ...mkChoice(t, i + 1), recode: String(i + 1) }));
    if (!q.choices.length) q.choices = [mkChoice('Statement 1', 1)];
  }
  if ((k === 'form' || k === 'cs') && !q.choices.length) q.choices = [mkChoice('Field 1', 1)];
}

function mkChoice(text, id) {
  return { id, text, html: escapeHtml(text), recode: String(id), name: null, textEntry: false, exclusive: false, logic: null, logicRaw: [], notes: [] };
}

function renumber(list) {
  // Keep ids stable for logic: only new choices get new ids.
  let max = 0;
  for (const c of list) if (c.id > max) max = c.id;
  for (const c of list) if (!c.id) c.id = ++max;
}

function choiceRows(q) {
  const showRecode = q.kind === 'mc';
  const showName = q.kind === 'matrix' || (q.kind === 'mc' && q.multi) || q.kind === 'form' || q.kind === 'cs';
  const showTE = q.kind === 'mc' || q.kind === 'matrix' || q.kind === 'cs';
  const showEx = q.kind === 'mc' && q.multi;
  const label = q.kind === 'matrix' ? 'Statement' : q.kind === 'form' || q.kind === 'cs' ? 'Field' : 'Choice';
  const head = `<tr><th>${label}</th>${showRecode ? '<th>Code</th>' : ''}${showName ? '<th>Variable</th>' : ''}${showTE ? '<th title="Adds a text box">Text box</th>' : ''}${showEx ? '<th title="Cannot be combined with other answers">Exclusive</th>' : ''}<th></th></tr>`;
  const rows = q.choices.map((c, i) => `
    <tr>
      <td><input type="text" data-q="${q.key}" data-c="${i}" data-f="text" value="${esc(c.text)}" aria-label="${label} text">${c.logicText ? `<span class="rowlogic">Shown if ${esc(c.logicText)}</span>` : ''}</td>
      ${showRecode ? `<td class="code"><input type="text" data-q="${q.key}" data-c="${i}" data-f="recode" value="${esc(c.recode ?? '')}" aria-label="Recode value"></td>` : ''}
      ${showName ? `<td class="vn"><input type="text" data-q="${q.key}" data-c="${i}" data-f="name" value="${esc(c.name ?? '')}" placeholder="${esc(q.tag)}_${i + 1}" aria-label="Variable name"></td>` : ''}
      ${showTE ? `<td class="ck"><input type="checkbox" data-q="${q.key}" data-c="${i}" data-f="textEntry" ${c.textEntry ? 'checked' : ''} aria-label="Text box"></td>` : ''}
      ${showEx ? `<td class="ck"><input type="checkbox" data-q="${q.key}" data-c="${i}" data-f="exclusive" ${c.exclusive ? 'checked' : ''} aria-label="Exclusive"></td>` : ''}
      <td class="x"><button type="button" data-act="delChoice" data-q="${q.key}" data-c="${i}" aria-label="Remove">×</button></td>
    </tr>`).join('');
  return `<div class="tbl"><table>${head}${rows}</table></div><button class="btn small ghost add" type="button" data-act="addChoice" data-q="${q.key}">+ Add ${label.toLowerCase()}</button>`;
}

function scaleRows(q) {
  const rows = q.answers.map((a, i) => `
    <tr>
      <td><input type="text" data-q="${q.key}" data-a="${i}" data-f="text" value="${esc(a.text)}" aria-label="Scale point"></td>
      <td class="code"><input type="text" data-q="${q.key}" data-a="${i}" data-f="recode" value="${esc(a.recode ?? '')}" aria-label="Recode value"></td>
      <td class="x"><button type="button" data-act="delAnswer" data-q="${q.key}" data-c="${i}" aria-label="Remove">×</button></td>
    </tr>`).join('');
  return `<div class="tbl"><table><tr><th>Scale point</th><th>Code</th><th></th></tr>${rows}</table></div><button class="btn small ghost add" type="button" data-act="addAnswer" data-q="${q.key}">+ Add scale point</button>`;
}

function logicSection(q) {
  if (state.editing === q.key) return logicEditor(q);
  if (!q.logic || !q.logic.groups.length) {
    return q.kind === 'db' && !q.logic ? '' : `<div><button class="btn small ghost" type="button" data-act="editLogic" data-q="${q.key}">+ Display logic</button></div>`;
  }
  return `<div class="logic"><span class="lt"><b>Shown if</b> ${esc(q.logicText)}</span>
    <button class="btn small" type="button" data-act="editLogic" data-q="${q.key}">Edit</button>
    <button class="btn small ghost" type="button" data-act="clearLogic" data-q="${q.key}">Remove</button></div>`;
}

function logicEditor(q) {
  const qs = allQs();
  const idx = qs.indexOf(q);
  const sources = qs.slice(0, idx).filter((x) => x.kind === 'mc' && x.choices.length);
  if (!sources.length) return `<div class="msg">There is no earlier multiple-choice question to base logic on. <button class="btn small ghost" data-act="closeLogic" data-q="${q.key}" type="button">Close</button></div>`;
  const cur = q.logic && q.logic.groups[0] && q.logic.groups[0].items[0];
  const srcKey = state.editSrc || (cur ? cur.q : sources[sources.length - 1].key);
  const src = sources.find((s) => s.key === srcKey) || sources[sources.length - 1];
  const neg = state.editNeg != null ? state.editNeg : !!(cur && cur.op === 'NotSelected');
  const selected = new Set((q.logic ? q.logic.groups.flatMap((g) => g.items) : []).filter((it) => it.q === src.key).map((it) => it.choice));
  return `<div class="editor" data-editor="${q.key}">
    <div class="row">Show this question if
      <select data-act="editSrc" data-q="${q.key}" aria-label="Question">${sources.map((s) => `<option value="${s.key}" ${s === src ? 'selected' : ''}>${esc(s.tag)}: ${esc(s.text.slice(0, 60))}</option>`).join('')}</select>
      <select data-act="editNeg" data-q="${q.key}" aria-label="Condition"><option value="0" ${neg ? '' : 'selected'}>is any of</option><option value="1" ${neg ? 'selected' : ''}>is none of</option></select>
    </div>
    <div class="opts">${src.choices.map((c) => `<label><input type="checkbox" name="lg_${q.key}" value="${c.id}" ${selected.has(c.id) ? 'checked' : ''}> ${esc(c.text)}</label>`).join('')}</div>
    <div class="row"><button class="btn small primary" type="button" data-act="saveLogic" data-q="${q.key}" data-src="${src.key}">Save logic</button><button class="btn small ghost" type="button" data-act="closeLogic" data-q="${q.key}">Cancel</button></div>
  </div>`;
}

function messages(q) {
  const out = [];
  if (q.logic && q.logic.fuzzy && !q.logicVerified) {
    const raw = q.rawLogic && q.rawLogic.length ? `“[${q.rawLogic.join('] [')}]”` : 'the document';
    out.push(`<div class="msg v">Logic was interpreted from ${esc(raw)}. Check it. <button class="btn small" type="button" data-act="verify" data-q="${q.key}">Looks right</button></div>`);
  }
  q.choices.forEach((c, i) => {
    if (c.logic && c.logic.fuzzy && !c.logicVerified) out.push(`<div class="msg v">“${esc(c.text)}” is shown only if ${esc(c.logicText)} (from “[${esc(c.logicRaw.join('; '))}]”). <button class="btn small" type="button" data-act="verifyChoice" data-q="${q.key}" data-c="${i}">Looks right</button></div>`);
  });
  for (const w of q.warnings || []) out.push(`<div class="msg w">${esc(w)}</div>`);
  const notes = (q.notes || []).filter((n) => !/please verify/.test(n));
  for (const n of notes) out.push(`<div class="msg">${esc(n)}</div>`);
  return out.length ? `<div class="msgs">${out.join('')}</div>` : '';
}

function chips(q) {
  const c = [];
  if (q.recodeSource === 'library' || q.tagSource === 'library') c.push('from past survey');
  if (q.recodeSource === 'reversed') c.push('codes reversed: most positive = highest');
  if (q.consent) c.push('consent');
  if (q.choices.some((x) => x.endSurvey)) c.push(`ends survey if “${q.choices.filter((x) => x.endSurvey).map((x) => x.text).join('” or “')}”`);
  return c.length ? `<div class="chips">${c.map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div>` : '';
}

function questionCard(q) {
  const tk = typeKey(q);
  return `<article class="q${needsCheck(q) ? ' flag' : ''}" id="q_${q.key}">
    <div class="margin">
      <div class="qnum">${q.docNumber ? `Question ${esc(q.docNumber)} in document` : q.kind === 'db' ? 'Text' : 'Question'}</div>
      <div><label for="tag_${q.key}">Variable name</label><input class="tag" id="tag_${q.key}" data-q="${q.key}" data-f="tag" value="${esc(q.tag)}" spellcheck="false"></div>
      <div><label for="type_${q.key}">Type</label><select id="type_${q.key}" data-act="type" data-q="${q.key}">${TYPES.map(([k, l]) => `<option value="${k}" ${k === tk ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${q.kind === 'db' ? '' : `<div><label for="req_${q.key}">Response</label><select id="req_${q.key}" data-act="req" data-q="${q.key}"><option value="off" ${q.required === 'off' ? 'selected' : ''}>Optional</option><option value="request" ${q.required === 'request' ? 'selected' : ''}>Request</option><option value="on" ${q.required === 'on' ? 'selected' : ''}>Required</option></select></div>`}
      <div><button class="btn small ghost" type="button" data-act="delQ" data-q="${q.key}">Delete question</button></div>
    </div>
    <div class="body">
      <textarea class="qt" rows="${Math.min(8, Math.max(1, Math.ceil(q.text.length / 80)))}" data-q="${q.key}" data-f="qtext" aria-label="Question text">${esc(q.text)}</textarea>
      ${chips(q)}
      ${q.kind === 'matrix' ? scaleRows(q) : ''}
      ${['mc', 'matrix', 'form', 'cs'].includes(q.kind) ? choiceRows(q) : ''}
      ${logicSection(q)}
      ${messages(q)}
    </div>
  </article>`;
}

function render() {
  const s = state.survey;
  if (!s) return;
  refreshLogicText();
  const qs = allQs();
  const nQ = qs.filter((q) => q.kind !== 'db').length;
  const nLogic = qs.filter((q) => q.logic && q.logic.groups.length).length + qs.reduce((n, q) => n + q.choices.filter((c) => c.logic).length, 0);
  const nCheck = qs.filter(needsCheck).length;
  let problems = [];
  try { problems = validateQsf(writeQsf(s, { seed: 'preview' })); } catch (e) { problems = [String(e.message || e)]; }
  const blocks = s.blocks.map((b, bi) => `
    <section class="block" id="blk_${b.key}">
      <div class="bhead"><span class="lbl">Block ${bi + 1}</span><input data-b="${bi}" data-f="bname" value="${esc(b.name)}" aria-label="Block name"></div>
      ${b.elements.map((el, ei) => (el.kind === 'pb'
    ? `<div class="pb">Page break<button type="button" data-act="delPb" data-b="${bi}" data-e="${ei}">remove</button></div>`
    : questionCard(el.q))).join('')}
      ${(b.endAfter || []).length ? '<div class="pb">Survey flow: branch to End of Survey after this block</div>' : ''}
    </section>`).join('');
  const outline = s.blocks.map((b) => `<div class="bn" data-jump="blk_${b.key}">${esc(b.name)}</div>${b.elements.filter((e) => e.kind === 'q').map((e) => `<a data-jump="q_${e.q.key}"><span class="tag">${esc(e.q.tag)}</span>${needsCheck(e.q) ? '<span class="dot" title="Check this"></span>' : ''}</a>`).join('')}`).join('');
  $('#app').innerHTML = `
    <div class="summary">
      <div><h1><input id="sname" value="${esc(s.name)}" aria-label="Survey name"></h1>
      <div class="src">${state.isSample ? 'Sample: the recommended-format template. Open your own .docx to replace it.' : `From ${esc(state.fileName)}`}</div></div>
      <div class="stats">
        <div class="stat"><b>${s.blocks.length}</b><span>blocks</span></div>
        <div class="stat"><b>${nQ}</b><span>questions</span></div>
        <div class="stat"><b>${nLogic}</b><span>logic rules</span></div>
        <div class="stat ${nCheck ? 'warn' : ''}"><b>${nCheck}</b><span>to check</span></div>
      </div>
    </div>
    ${problems.length ? `<div class="problems"><b>Fix before downloading:</b><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    ${s.warnings.length ? `<div class="msgs" style="margin-bottom:14px">${s.warnings.map((w) => `<div class="msg">${esc(w)}</div>`).join('')}</div>` : ''}
    <div class="layout"><nav class="outline" aria-label="Outline">${outline}</nav><div>${blocks}</div></div>`;
}

// light refresh of the counters/problems without rebuilding inputs
function softRefresh() {
  const y = window.scrollY;
  const active = document.activeElement && document.activeElement.id;
  render();
  window.scrollTo(0, y);
  if (active) { const el = document.getElementById(active); if (el) el.focus(); }
}

// ------------------------------------------------------------------ events

function findQ(key) { return allQs().find((q) => q.key === key); }

document.addEventListener('change', (e) => {
  const t = e.target;
  if (!state.survey) return;
  const q = t.dataset.q ? findQ(t.dataset.q) : null;
  const f = t.dataset.f;
  if (t.id === 'sname') { state.survey.name = t.value.trim() || 'Imported Survey'; return; }
  if (f === 'bname') { state.survey.blocks[Number(t.dataset.b)].name = t.value.trim() || 'Block'; softRefresh(); return; }
  if (q && f === 'tag') { q.tag = t.value.trim().replace(/\s+/g, '_'); q.tagSource = 'user'; softRefresh(); return; }
  if (q && f === 'qtext') { q.text = t.value; q.html = escapeHtml(t.value).replace(/\n/g, '<br>'); return; }
  if (q && t.dataset.c != null && f) {
    const c = q.choices[Number(t.dataset.c)];
    if (f === 'text') { c.text = t.value; c.html = escapeHtml(t.value); }
    else if (f === 'recode') c.recode = t.value.trim();
    else if (f === 'name') c.name = t.value.trim() || null;
    else if (f === 'textEntry' || f === 'exclusive') c[f] = t.checked;
    softRefresh();
    return;
  }
  if (q && t.dataset.a != null && f) {
    const a = q.answers[Number(t.dataset.a)];
    if (f === 'text') { a.text = t.value; a.html = escapeHtml(t.value); } else a.recode = t.value.trim();
    return;
  }
  const act = t.dataset.act;
  if (q && act === 'type') { setType(q, t.value); render(); return; }
  if (q && act === 'req') { q.required = t.value; return; }
  if (q && act === 'editSrc') { state.editSrc = t.value; render(); return; }
  if (q && act === 'editNeg') { state.editNeg = t.value === '1'; render(); return; }
});

document.addEventListener('click', (e) => {
  const jump = e.target.closest('[data-jump]');
  if (jump) { const el = document.getElementById(jump.dataset.jump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  const btn = e.target.closest('button[data-act]');
  if (!btn || !state.survey) return;
  const q = btn.dataset.q ? findQ(btn.dataset.q) : null;
  const i = btn.dataset.c != null ? Number(btn.dataset.c) : null;
  switch (btn.dataset.act) {
    case 'addChoice': q.choices.push({ ...mkChoice('', 0), recode: String(q.choices.length + 1) }); renumber(q.choices); break;
    case 'delChoice': q.choices.splice(i, 1); dropDanglingLogic(); break;
    case 'addAnswer': q.answers.push({ ...mkChoice('', 0), recode: String(q.answers.length + 1) }); renumber(q.answers); break;
    case 'delAnswer': q.answers.splice(i, 1); break;
    case 'delQ':
      for (const b of state.survey.blocks) b.elements = b.elements.filter((el) => el.q !== q);
      state.survey.blocks = state.survey.blocks.filter((b) => b.elements.some((el) => el.kind === 'q'));
      dropDanglingLogic();
      break;
    case 'delPb': state.survey.blocks[Number(btn.dataset.b)].elements.splice(Number(btn.dataset.e), 1); break;
    case 'verify': q.logicVerified = true; break;
    case 'verifyChoice': q.choices[i].logicVerified = true; break;
    case 'editLogic': state.editing = q.key; state.editSrc = null; state.editNeg = null; break;
    case 'closeLogic': state.editing = null; break;
    case 'clearLogic': q.logic = null; break;
    case 'saveLogic': {
      const src = findQ(btn.dataset.src);
      const ids = [...document.querySelectorAll(`input[name="lg_${q.key}"]:checked`)].map((x) => Number(x.value));
      if (!ids.length) { toast('Tick at least one answer.'); return; }
      const neg = state.editNeg != null ? state.editNeg : false;
      q.logic = neg
        ? (src.multi
          ? { groups: ids.map((id) => ({ items: [{ q: src.key, choice: id, op: 'NotSelected' }] })), fuzzy: false }
          : { groups: [{ items: src.choices.filter((c) => !ids.includes(c.id)).map((c) => ({ q: src.key, choice: c.id, op: 'Selected' })) }], fuzzy: false })
        : { groups: [{ items: ids.map((id) => ({ q: src.key, choice: id, op: 'Selected' })) }], fuzzy: false };
      q.logicVerified = true;
      state.editing = null;
      insertLogicPageBreaks(state.survey);
      break;
    }
    default: return;
  }
  softRefresh();
});

function dropDanglingLogic() {
  const m = byKey();
  const ok = (lg) => lg && lg.groups.every((g) => g.items.every((it) => m[it.q] && m[it.q].choices.some((c) => c.id === it.choice)));
  for (const q of allQs()) {
    if (q.logic && !ok(q.logic)) { q.logic = null; q.warnings.push('Display logic was removed because the question or answer it used was deleted.'); }
    for (const c of q.choices) if (c.logic && !ok(c.logic)) c.logic = null;
  }
}

// ------------------------------------------------------------------ download

function fileBase() {
  return (state.survey.name || 'survey').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 80) || 'survey';
}

async function download() {
  if (!state.survey) return;
  const qsf = writeQsf(state.survey);
  const problems = validateQsf(qsf);
  if (problems.length) { toast('Fix the problems listed at the top first.'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const json = JSON.stringify(qsf);
  const name = `${fileBase()}.qsf`;
  const host = window.claude && typeof window.claude.use === 'function' ? await window.claude.use('downloads').catch(() => null) : null;
  if (host) {
    // Hosted page: .qsf is not an allowed download type, so it travels inside a .zip.
    const zip = new window.JSZip();
    zip.file(name, json);
    const data = await zip.generateAsync({ type: 'uint8array' });
    try {
      await host.save({ filename: `${fileBase()}_qsf.zip`, data });
      toast(`Saved. Unzip it and import ${name} in Qualtrics.`);
    } catch (err) {
      if (err && err.code === 'declined') return;
      toast(`Could not save the file (${(err && err.code) || 'error'}).`);
    }
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast(`Downloaded ${name}`);
}

// ------------------------------------------------------------------ wiring

function wire() {
  $('#file').addEventListener('change', (e) => openFile(e.target.files[0]));
  $('#file2').addEventListener('change', (e) => openFile(e.target.files[0]));
  $('#sampleBtn').addEventListener('click', loadSample);
  $('#dl').addEventListener('click', download);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) drop.classList.remove('over'); }));
  document.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) openFile(f); });

  const sb = $('#settingsBtn');
  sb.addEventListener('click', () => { const p = $('#settings'); p.hidden = !p.hidden; sb.setAttribute('aria-expanded', String(!p.hidden)); });
  const s = state.settings;
  $('#s_naming').value = s.naming;
  $('#s_required').value = s.required;
  $('#s_na').value = s.naRecode;
  $('#s_pos').checked = s.positiveHigh;
  $('#s_consent').checked = s.consentBranch;
  $('#s_cnames').checked = s.choiceNames;
  const upd = () => {
    Object.assign(state.settings, {
      naming: $('#s_naming').value,
      required: $('#s_required').value,
      naRecode: $('#s_na').value,
      positiveHigh: $('#s_pos').checked,
      consentBranch: $('#s_consent').checked,
      choiceNames: $('#s_cnames').checked,
    });
    convert();
  };
  ['#s_naming', '#s_required', '#s_na', '#s_pos', '#s_consent', '#s_cnames'].forEach((id) => $(id).addEventListener('change', upd));
  $('#s_lib').addEventListener('change', async (e) => {
    const added = [];
    for (const f of e.target.files) {
      try { state.extraQsfs.push({ name: f.name.replace(/\.(qsf|json)$/i, ''), json: JSON.parse(await f.text()) }); added.push(f.name); } catch { toast(`${f.name} is not a valid .qsf file.`); }
    }
    libNote();
    if (added.length) { toast(`Learned from ${added.length} survey${added.length > 1 ? 's' : ''}.`); convert(); }
  });
}

function libNote() {
  const lib = library();
  const n = lib ? lib.sources.length : 0;
  $('#libnote').textContent = `Naming library: ${n} past survey${n === 1 ? '' : 's'}${lib && lib.sources.length ? ` (${lib.sources.join(', ')})` : ''}, ${lib ? lib.questions.length : 0} questions. Files you add here stay in this browser tab.`;
}

{
  wire();
  const boot = async () => {
    if (window.__LIB__) state.baseLibrary = window.__LIB__;
    else {
      try { state.baseLibrary = await (await fetch('library.json')).json(); } catch { state.baseLibrary = null; }
    }
    libNote();
    await loadSample();
  };
  boot();
}
