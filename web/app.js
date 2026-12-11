// Browser UI: read-only review + download. Bundled after the src/ modules by
// scripts/build.js, so readDocx, interpret, enrich, writeQsf, validateQsf,
// buildLibrary, mergeLibraries, DEFAULT_SETTINGS, logicText, stemmedName, escapeHtml are in scope.

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => escapeHtml(s == null ? '' : String(s)).replace(/'/g, '&#39;');

const state = {
  survey: null,
  bytes: null,
  fileName: '',
  settings: { ...DEFAULT_SETTINGS },
  baseLibrary: null,
  extraQsfs: [],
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
  return (q.warnings && q.warnings.length) || (q.logic && q.logic.fuzzy) || q.choices.some((c) => c.logic && c.logic.fuzzy);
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
  await convert();
  toast(`Read ${file.name}`);
}

// ------------------------------------------------------------------ rendering (read-only)

const TYPE_LABEL = (q) => ({
  mc: q.selector === 'DL' ? 'Dropdown' : q.multi ? 'Multi-select' : 'Multiple choice',
  matrix: 'Matrix',
  te: q.content === 'number' ? 'Number entry' : q.content === 'zip' ? 'Zip code' : q.content === 'email' ? 'Email' : q.size === 'ML' ? 'Text (essay)' : 'Text (one line)',
  form: 'Form fields',
  cs: 'Constant sum',
  db: 'Descriptive text',
}[q.kind] || q.kind);

const REQ_LABEL = { on: 'Required', request: 'Response requested' };

function choiceTable(q) {
  const showCode = q.kind === 'mc';
  // Item names are written to the .qsf for matrix statements, multi-select choices and constant-sum fields.
  const showName = q.kind === 'matrix' || (q.kind === 'mc' && q.multi) || q.kind === 'cs';
  const label = q.kind === 'matrix' ? 'Statement' : q.kind === 'form' || q.kind === 'cs' ? 'Field' : 'Choice';
  const rows = q.choices.map((c) => {
    const flags = [c.textEntry ? 'text box' : '', c.exclusive ? 'exclusive' : '', c.endSurvey ? 'ends survey' : ''].filter(Boolean);
    return `<tr><td>${esc(c.text)}${flags.length ? ` <span class="flags">${flags.map(esc).join(' · ')}</span>` : ''}${c.logicText ? `<span class="rowlogic">Shown if ${esc(c.logicText)}</span>` : ''}</td>${showCode ? `<td class="num">${codeInput(q, 'c', c)}</td>` : ''}${showName ? `<td class="vn"><input id="vn_${q.key}_${c.id}" data-q="${q.key}" data-c="${c.id}" value="${esc(c.name ?? '')}" maxlength="20" placeholder="${esc(q.tag)}_${c.id}" spellcheck="false" autocomplete="off" aria-label="Variable name for ${esc(c.text)}"></td>` : ''}</tr>`;
  }).join('');
  return `<div class="tbl"><table><tr><th>${label}</th>${showCode ? '<th class="num">Code</th>' : ''}${showName ? '<th>Variable</th>' : ''}</tr>${rows}</table></div>`;
}

function scaleTable(q) {
  return `<div class="tbl"><table><tr><th>Scale point</th><th class="num">Code</th></tr>${q.answers.map((a) => `<tr><td>${esc(a.text)}</td><td class="num">${codeInput(q, 'a', a)}</td></tr>`).join('')}</table></div>`;
}

// Editable recode value for a choice ('c') or a matrix scale point ('a').
function codeInput(q, kind, item) {
  return `<input class="codein" id="code_${q.key}_${kind}${item.id}" data-q="${q.key}" data-kind="${kind}" data-id="${item.id}" value="${esc(item.recode ?? '')}" inputmode="numeric" autocomplete="off" aria-label="Value for ${esc(item.text)}">`;
}

function messages(q) {
  const out = [];
  if (q.logic && q.logic.fuzzy) {
    const raw = q.rawLogic && q.rawLogic.length ? `“[${q.rawLogic.join('] [')}]”` : 'the document';
    out.push(`<div class="msg w">Logic was interpreted from ${esc(raw)}. Check it in Qualtrics.</div>`);
  }
  for (const c of q.choices) if (c.logic && c.logic.fuzzy) out.push(`<div class="msg w">“${esc(c.text)}” display logic was interpreted from “[${esc(c.logicRaw.join('; '))}]”. Check it in Qualtrics.</div>`);
  for (const w of q.warnings || []) out.push(`<div class="msg w">${esc(w)}</div>`);
  for (const n of (q.notes || []).filter((x) => !/please verify/.test(x))) out.push(`<div class="msg">${esc(n)}</div>`);
  return out.length ? `<div class="msgs">${out.join('')}</div>` : '';
}

function chips(q) {
  const c = [TYPE_LABEL(q)];
  if (REQ_LABEL[q.required]) c.push(REQ_LABEL[q.required]);
  if (q.tagSource === 'library') c.push('name from past survey');
  if (q.recodeSource === 'library') c.push('codes from past survey');
  if (q.recodeSource === 'reversed') c.push('most positive = highest code');
  if (q.consent) c.push('consent');
  return `<div class="chips">${c.map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div>`;
}

function questionCard(q) {
  return `<article class="q${needsCheck(q) ? ' flag' : ''}" id="q_${q.key}">
    <div class="margin">
      <div class="qnum">${q.docNumber ? `Question ${esc(q.docNumber)}` : q.kind === 'db' ? 'Text' : 'Question'}</div>
      <input class="tagin" id="tag_${q.key}" data-q="${q.key}" value="${esc(q.tag)}" maxlength="20" spellcheck="false" autocomplete="off" aria-label="Variable name for this question">
      ${nameIssue(q)}
    </div>
    <div class="body">
      <div class="qt">${esc(q.text)}</div>
      ${chips(q)}
      ${q.kind === 'matrix' ? scaleTable(q) : ''}
      ${['mc', 'matrix', 'form', 'cs'].includes(q.kind) && q.choices.length ? choiceTable(q) : ''}
      ${q.logicText ? `<div class="logic"><b>Shown if</b> ${esc(q.logicText)}</div>` : ''}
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
      <div class="bhead"><span class="lbl">Block ${bi + 1}</span><h2>${esc(b.name)}</h2></div>
      ${b.elements.map((el) => (el.kind === 'pb' ? '<div class="pb">Page break</div>' : questionCard(el.q))).join('')}
      ${(b.endAfter || []).length ? '<div class="pb">Survey flow: branch to End of Survey after this block</div>' : ''}
    </section>`).join('');
  const outline = s.blocks.map((b) => `<div class="bn" data-jump="blk_${b.key}">${esc(b.name)}</div>${b.elements.filter((e) => e.kind === 'q').map((e) => `<a data-jump="q_${e.q.key}"><span class="tag">${esc(e.q.tag)}</span>${needsCheck(e.q) ? '<span class="dot" title="Check in Qualtrics"></span>' : ''}</a>`).join('')}`).join('');
  $('#app').innerHTML = `
    <div class="summary">
      <div><h1>${esc(s.name)}</h1><div class="src">From ${esc(state.fileName)}</div></div>
      <div class="stats">
        <div class="stat"><b>${s.blocks.length}</b><span>blocks</span></div>
        <div class="stat"><b>${nQ}</b><span>questions</span></div>
        <div class="stat"><b>${nLogic}</b><span>logic rules</span></div>
        <div class="stat ${nCheck ? 'warn' : ''}"><b>${nCheck}</b><span>to check</span></div>
      </div>
    </div>
    ${problems.length ? `<div class="problems"><b>This file has problems Qualtrics may reject:</b><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
    ${s.warnings.length ? `<div class="msgs" style="margin-bottom:14px">${s.warnings.map((w) => `<div class="msg">${esc(w)}</div>`).join('')}</div>` : ''}
    <div class="layout"><nav class="outline" aria-label="Outline">${outline}</nav><div>${blocks}</div></div>`;
}

// ------------------------------------------------------------------ editing variable names

function cleanName(v) {
  // Qualtrics export tags: letters, numbers, _ . - ; no spaces.
  return String(v || '').trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_.\-]/g, '');
}

function nameIssue(q) {
  const all = new Map();
  for (const x of allQs()) {
    all.set(x.tag.toLowerCase(), (all.get(x.tag.toLowerCase()) || 0) + 1);
    if (x.kind === 'matrix') for (const c of x.choices) if (c.name) all.set(c.name.toLowerCase(), (all.get(c.name.toLowerCase()) || 0) + 1);
  }
  const msgs = [];
  if ((all.get(q.tag.toLowerCase()) || 0) > 1) msgs.push('Used more than once');
  const seen = new Set();
  for (const c of q.choices) {
    if (!c.name) continue;
    const k = c.name.toLowerCase();
    if (seen.has(k) || (q.kind === 'matrix' && (all.get(k) || 0) > 1)) { msgs.push(`Item name “${c.name}” is used more than once`); break; }
    seen.add(k);
  }
  return msgs.length ? `<div class="nameerr">${msgs.map(esc).join('<br>')}</div>` : '';
}

document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t.matches || !t.matches('input.tagin, td.vn input')) return;
  const cleaned = t.value.replace(/\s/g, '_').replace(/[^A-Za-z0-9_.\-]/g, '');
  if (cleaned !== t.value) {
    const pos = t.selectionStart - (t.value.length - cleaned.length);
    t.value = cleaned;
    try { t.setSelectionRange(pos, pos); } catch { /* ignore */ }
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (!state.survey || !t.dataset || !t.dataset.q) return;
  const q = allQs().find((x) => x.key === t.dataset.q);
  if (!q) return;
  if (t.classList.contains('codein')) {
    const list = t.dataset.kind === 'a' ? q.answers : q.choices;
    const item = list.find((x) => String(x.id) === t.dataset.id);
    if (!item) return;
    const raw = t.value.trim();
    // Qualtrics recode values are numbers (whole, negative or decimal).
    if (!/^-?\d+(\.\d+)?$/.test(raw)) { t.value = item.recode ?? ''; toast('A value must be a number, e.g. 1, 0, 99 or -99.'); return; }
    item.recode = raw;
    q.recodeSource = 'user';
    return;
  }
  const v = cleanName(t.value);
  if (t.classList.contains('tagin')) {
    if (!v || /^[0-9]/.test(v)) { t.value = q.tag; toast('A variable name needs at least one character and must start with a letter.'); return; }
    q.tag = v;
    q.tagSource = 'user';
    // Multi-select choices follow the new stem unless they were renamed by hand.
    for (const c of q.choices) if (c.nameAuto && c.nameSuffix) c.name = stemmedName(v, c.nameSuffix);
  } else if (t.dataset.c) {
    const c = q.choices.find((x) => String(x.id) === t.dataset.c);
    if (!c) return;
    c.name = v || null;
    c.nameAuto = false;
  }
  const y = window.scrollY;
  const next = document.activeElement && document.activeElement.id;
  render();
  window.scrollTo(0, y);
  if (next) { const n = document.getElementById(next); if (n) n.focus(); }
});

document.addEventListener('click', (e) => {
  const jump = e.target.closest('[data-jump]');
  if (jump) { const el = document.getElementById(jump.dataset.jump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
});

// ------------------------------------------------------------------ download

function fileBase() {
  return (state.survey.name || 'survey').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 80) || 'survey';
}

async function download() {
  if (!state.survey) return;
  const qsf = writeQsf(state.survey);
  const problems = validateQsf(qsf);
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
    if (added.length) { toast(`Learned from ${added.length} survey${added.length > 1 ? 's' : ''}.`); convert(); }
  });
}


{
  wire();
  const boot = async () => {
    if (window.__LIB__) state.baseLibrary = window.__LIB__;
    else {
      try { state.baseLibrary = await (await fetch('library.json')).json(); } catch { state.baseLibrary = null; }
    }
  };
  boot();
}
