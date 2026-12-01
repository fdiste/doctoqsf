// Reads a .docx file into a flat list of paragraphs and tables, keeping the
// formatting the interpreter needs: list numbering (format + level),
// heading styles, bold / italic / underline / highlight runs and comments.
//
// Works in the browser (DOMParser + JSZip global) and in Node
// (@xmldom/xmldom + jszip), which are passed in by the caller.

const HEADING_RE = /^(heading|überschrift|titre|título)\s*(\d)$/i;

function attr(el, name) {
  if (!el) return null;
  const v = el.getAttribute(name);
  return v === null || v === undefined || v === '' ? null : v;
}

function children(el, name) {
  const out = [];
  if (!el) return out;
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (!name || n.nodeName === name)) out.push(n);
  }
  return out;
}

function child(el, name) {
  if (!el) return null;
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && n.nodeName === name) return n;
  }
  return null;
}

// A toggle property such as <w:b/>, <w:b w:val="0"/>.
function toggle(rPr, name) {
  const el = child(rPr, name);
  if (!el) return null;
  const v = attr(el, 'w:val');
  return !(v === '0' || v === 'false' || v === 'none');
}

function parseStyles(doc) {
  const styles = {};
  if (!doc) return styles;
  for (const s of Array.from(doc.getElementsByTagName('w:style'))) {
    const id = attr(s, 'w:styleId');
    const nameEl = child(s, 'w:name');
    const name = nameEl ? attr(nameEl, 'w:val') || '' : '';
    const basedOnEl = child(s, 'w:basedOn');
    const pPr = child(s, 'w:pPr');
    const rPr = child(s, 'w:rPr');
    let numPr = null;
    let outline = null;
    if (pPr) {
      const np = child(pPr, 'w:numPr');
      if (np) {
        numPr = {
          numId: attr(child(np, 'w:numId'), 'w:val'),
          ilvl: Number(attr(child(np, 'w:ilvl'), 'w:val') || 0),
        };
      }
      const ol = child(pPr, 'w:outlineLvl');
      if (ol) outline = Number(attr(ol, 'w:val'));
    }
    styles[id] = {
      id,
      name,
      basedOn: basedOnEl ? attr(basedOnEl, 'w:val') : null,
      numPr,
      outline,
      bold: rPr ? toggle(rPr, 'w:b') : null,
      italic: rPr ? toggle(rPr, 'w:i') : null,
    };
  }
  return styles;
}

function styleChain(styles, id) {
  const chain = [];
  const seen = new Set();
  while (id && styles[id] && !seen.has(id)) {
    seen.add(id);
    chain.push(styles[id]);
    id = styles[id].basedOn;
  }
  return chain;
}

function parseNumbering(doc) {
  const abstract = {};
  const nums = {};
  if (!doc) return { abstract, nums };
  for (const a of Array.from(doc.getElementsByTagName('w:abstractNum'))) {
    const id = attr(a, 'w:abstractNumId');
    const lvls = {};
    for (const l of children(a, 'w:lvl')) {
      const ilvl = Number(attr(l, 'w:ilvl'));
      lvls[ilvl] = {
        fmt: attr(child(l, 'w:numFmt'), 'w:val') || 'decimal',
        text: attr(child(l, 'w:lvlText'), 'w:val') || '',
        start: Number(attr(child(l, 'w:start'), 'w:val') || 1),
      };
    }
    abstract[id] = lvls;
  }
  for (const n of Array.from(doc.getElementsByTagName('w:num'))) {
    const id = attr(n, 'w:numId');
    const absId = attr(child(n, 'w:abstractNumId'), 'w:val');
    const overrides = {};
    for (const o of children(n, 'w:lvlOverride')) {
      const ilvl = Number(attr(o, 'w:ilvl'));
      const so = child(o, 'w:startOverride');
      const lvl = child(o, 'w:lvl');
      overrides[ilvl] = {
        start: so ? Number(attr(so, 'w:val')) : null,
        fmt: lvl ? attr(child(lvl, 'w:numFmt'), 'w:val') : null,
        text: lvl ? attr(child(lvl, 'w:lvlText'), 'w:val') : null,
      };
    }
    nums[id] = { absId, overrides };
  }
  return { abstract, nums };
}

function toRoman(n) {
  const map = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  for (const [v, r] of map) while (n >= v) { s += r; n -= v; }
  return s;
}

function toLetter(n) {
  let s = '';
  while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); }
  return s;
}

function formatNumber(n, fmt) {
  switch (fmt) {
    case 'lowerLetter': return toLetter(n);
    case 'upperLetter': return toLetter(n).toUpperCase();
    case 'lowerRoman': return toRoman(n);
    case 'upperRoman': return toRoman(n).toUpperCase();
    case 'bullet': case 'none': return '';
    default: return String(n);
  }
}

class ListCounter {
  constructor(numbering) {
    this.numbering = numbering;
    this.counters = {}; // abstractId -> [counts per level]
  }

  levelInfo(numId, ilvl) {
    const num = this.numbering.nums[numId];
    if (!num) return null;
    const abs = this.numbering.abstract[num.absId] || {};
    const base = abs[ilvl] || { fmt: 'decimal', text: `%${ilvl + 1}.`, start: 1 };
    const ov = num.overrides[ilvl] || {};
    return {
      absId: num.absId,
      fmt: ov.fmt || base.fmt,
      text: ov.text || base.text,
      start: ov.start != null ? ov.start : base.start,
      abs,
    };
  }

  next(numId, ilvl) {
    const info = this.levelInfo(numId, ilvl);
    if (!info) return null;
    // Counters are kept per numId (Word restarts lists that use a new numId
    // with a start override; this is close enough for labelling).
    const key = numId;
    const c = this.counters[key] || (this.counters[key] = []);
    for (let l = 0; l < ilvl; l++) if (c[l] == null) c[l] = (this.levelInfo(numId, l) || { start: 1 }).start;
    c[ilvl] = c[ilvl] == null ? info.start : c[ilvl] + 1;
    c.length = ilvl + 1; // reset deeper levels
    let label = info.text.replace(/%(\d)/g, (_, d) => {
      const l = Number(d) - 1;
      const li = this.levelInfo(numId, l) || info;
      return formatNumber(c[l] != null ? c[l] : li.start, li.fmt);
    });
    if (info.fmt === 'bullet') label = '•';
    return { fmt: info.fmt, label, number: c[ilvl] };
  }
}

// Collect runs from a paragraph, descending through hyperlinks, insertions,
// content controls and smart tags, skipping deletions.
function collectRuns(el, out, styles, pStyleProps, comments) {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    const name = n.nodeName;
    if (name === 'w:pPr' || name === 'w:del' || name === 'w:moveFrom' || name === 'w:rPr') continue;
    if (name === 'w:commentRangeStart' || name === 'w:commentReference') {
      const id = attr(n, 'w:id');
      if (id != null && comments.ids.indexOf(id) < 0) comments.ids.push(id);
      continue;
    }
    if (name === 'w:r') {
      const rPr = child(n, 'w:rPr');
      let bold = rPr ? toggle(rPr, 'w:b') : null;
      let italic = rPr ? toggle(rPr, 'w:i') : null;
      if (rPr) {
        const rs = attr(child(rPr, 'w:rStyle'), 'w:val');
        if (rs) {
          for (const s of styleChain(styles, rs)) {
            if (bold == null && s.bold != null) bold = s.bold;
            if (italic == null && s.italic != null) italic = s.italic;
          }
        }
      }
      if (bold == null) bold = !!pStyleProps.bold;
      if (italic == null) italic = !!pStyleProps.italic;
      const uEl = rPr ? child(rPr, 'w:u') : null;
      const underline = !!uEl && attr(uEl, 'w:val') !== 'none';
      const hEl = rPr ? child(rPr, 'w:highlight') : null;
      const highlight = !!hEl && attr(hEl, 'w:val') !== 'none';
      const strikeEl = rPr ? (child(rPr, 'w:strike') || child(rPr, 'w:dstrike')) : null;
      const strike = !!strikeEl && attr(strikeEl, 'w:val') !== '0' && attr(strikeEl, 'w:val') !== 'false';
      let text = '';
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        switch (c.nodeName) {
          case 'w:t': text += c.textContent; break;
          case 'w:tab': case 'w:ptab': text += '\t'; break;
          case 'w:br': case 'w:cr':
            if (attr(c, 'w:type') === 'page') out.pageBreak = true;
            else text += '\n';
            break;
          case 'w:noBreakHyphen': text += '-'; break;
          case 'w:softHyphen': break;
          case 'w:sym': {
            const ch = attr(c, 'w:char');
            if (ch) {
              const code = parseInt(ch, 16);
              // Symbol-font check boxes / bullets typed as symbols.
              text += code >= 0xF000 ? '' : String.fromCharCode(code);
            }
            break;
          }
          default: break;
        }
      }
      if (text) out.runs.push({ text, bold: !!bold, italic: !!italic, underline, highlight, strike });
      continue;
    }
    // hyperlink, ins, sdt, sdtContent, smartTag, fldSimple, customXml, moveTo ...
    collectRuns(n, out, styles, pStyleProps, comments);
  }
}

function mergeRuns(runs) {
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && last.bold === r.bold && last.italic === r.italic && last.underline === r.underline
      && last.highlight === r.highlight && last.strike === r.strike) {
      last.text += r.text;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

function readParagraph(p, ctx) {
  const pPr = child(p, 'w:pPr');
  const styleId = pPr ? attr(child(pPr, 'w:pStyle'), 'w:val') : null;
  const chain = styleChain(ctx.styles, styleId || ctx.defaultParaStyle);
  const styleName = chain.length ? chain[0].name : '';
  const pStyleProps = { bold: null, italic: null };
  let heading = 0;
  let isTitle = false;
  let numPr = null;
  let outline = null;
  for (const s of chain) {
    if (pStyleProps.bold == null && s.bold != null) pStyleProps.bold = s.bold;
    if (pStyleProps.italic == null && s.italic != null) pStyleProps.italic = s.italic;
    const m = HEADING_RE.exec(s.name || '');
    if (!heading && m) heading = Number(m[2]);
    if (/^(title)$/i.test(s.name || '')) isTitle = true;
    if (!numPr && s.numPr) numPr = { ...s.numPr };
    if (outline == null && s.outline != null) outline = s.outline;
  }
  if (pPr) {
    const np = child(pPr, 'w:numPr');
    if (np) {
      const numIdEl = child(np, 'w:numId');
      const ilvlEl = child(np, 'w:ilvl');
      numPr = {
        numId: numIdEl ? attr(numIdEl, 'w:val') : (numPr && numPr.numId),
        ilvl: ilvlEl ? Number(attr(ilvlEl, 'w:val') || 0) : (numPr ? numPr.ilvl : 0),
      };
    }
    const ol = child(pPr, 'w:outlineLvl');
    if (ol) outline = Number(attr(ol, 'w:val'));
  }
  if (!heading && outline != null && outline < 9 && /heading/i.test(styleName)) heading = outline + 1;

  const out = { runs: [], pageBreak: false };
  const comments = { ids: [] };
  collectRuns(p, out, ctx.styles, pStyleProps, comments);
  const runs = mergeRuns(out.runs);
  const text = runs.map((r) => r.text).join('');

  let list = null;
  if (numPr && numPr.numId && numPr.numId !== '0') {
    const lbl = ctx.counter.next(numPr.numId, numPr.ilvl);
    if (lbl) list = { numId: numPr.numId, ilvl: numPr.ilvl, fmt: lbl.fmt, label: lbl.label, number: lbl.number };
  }

  // Indentation (used to guess nesting of un-numbered choices).
  let indent = 0;
  if (pPr) {
    const ind = child(pPr, 'w:ind');
    if (ind) indent = Number(attr(ind, 'w:left') || attr(ind, 'w:start') || 0);
  }

  return {
    type: 'p',
    text,
    runs,
    style: styleName,
    heading: isTitle ? 0 : heading,
    isTitle,
    list,
    indent,
    pageBreak: out.pageBreak,
    comments: comments.ids.map((id) => ctx.comments[id]).filter(Boolean),
  };
}

function readTable(tbl, ctx) {
  const rows = [];
  for (const tr of children(tbl, 'w:tr')) {
    const row = [];
    for (const tc of children(tr, 'w:tc')) {
      const tcPr = child(tc, 'w:tcPr');
      const span = tcPr ? Number(attr(child(tcPr, 'w:gridSpan'), 'w:val') || 1) : 1;
      const vMergeEl = tcPr ? child(tcPr, 'w:vMerge') : null;
      const vMerge = vMergeEl ? (attr(vMergeEl, 'w:val') === 'restart' ? 'restart' : 'continue') : null;
      const paras = [];
      readBlockContent(tc, ctx, paras, true);
      const cell = { paras: paras.filter((x) => x.type === 'p'), span, vMerge };
      cell.text = cell.paras.map((x) => x.text).join('\n').trim();
      row.push(cell);
    }
    rows.push(row);
  }
  return { type: 'table', rows };
}

function readBlockContent(el, ctx, out, inTable) {
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    switch (n.nodeName) {
      case 'w:p': out.push(readParagraph(n, ctx)); break;
      case 'w:tbl':
        if (inTable) {
          // Nested table: flatten to paragraphs.
          const t = readTable(n, ctx);
          for (const r of t.rows) for (const c of r) out.push(...c.paras);
        } else {
          out.push(readTable(n, ctx));
        }
        break;
      case 'w:sdt': {
        const content = child(n, 'w:sdtContent');
        if (content) readBlockContent(content, ctx, out, inTable);
        break;
      }
      case 'w:customXml': case 'w:ins': case 'w:moveTo':
        readBlockContent(n, ctx, out, inTable);
        break;
      default: break;
    }
  }
}

function parseComments(doc) {
  const out = {};
  if (!doc) return out;
  for (const c of Array.from(doc.getElementsByTagName('w:comment'))) {
    const id = attr(c, 'w:id');
    const texts = [];
    for (const p of Array.from(c.getElementsByTagName('w:p'))) {
      let t = '';
      for (const tt of Array.from(p.getElementsByTagName('w:t'))) t += tt.textContent;
      if (t.trim()) texts.push(t.trim());
    }
    out[id] = { author: attr(c, 'w:author') || '', text: texts.join(' ') };
  }
  return out;
}

/**
 * @param {ArrayBuffer|Uint8Array|Buffer} data  the .docx bytes
 * @param {{JSZip: any, DOMParser: any}} deps
 * @returns {Promise<{items: Array, comments: Object}>}
 */
export async function readDocx(data, deps) {
  const { JSZip, DOMParser } = deps;
  const zip = await JSZip.loadAsync(data);
  const parser = new DOMParser();
  const load = async (path) => {
    const f = zip.file(path);
    if (!f) return null;
    const xml = await f.async('string');
    return parser.parseFromString(xml, 'application/xml');
  };
  const docXml = await load('word/document.xml');
  if (!docXml) throw new Error('This file does not look like a Word .docx document (word/document.xml is missing).');
  const styles = parseStyles(await load('word/styles.xml'));
  const numbering = parseNumbering(await load('word/numbering.xml'));
  const comments = parseComments(await load('word/comments.xml'));
  let defaultParaStyle = null;
  for (const id of Object.keys(styles)) if (/^normal$/i.test(styles[id].name)) defaultParaStyle = id;
  const ctx = { styles, numbering, comments, counter: new ListCounter(numbering), defaultParaStyle };
  const body = docXml.getElementsByTagName('w:body')[0];
  const items = [];
  readBlockContent(body, ctx, items, false);
  return { items, comments };
}
