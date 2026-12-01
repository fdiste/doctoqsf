// Helpers for working with formatted runs ({text,bold,italic,underline,highlight}).

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function plain(runs) {
  return runs.map((r) => r.text).join('');
}

export function isAll(runs, prop) {
  const nonBlank = runs.filter((r) => r.text.trim());
  return nonBlank.length > 0 && nonBlank.every((r) => r[prop]);
}

/** Remove character ranges [[start,end],...] (in plain-text offsets) from runs. */
export function cutRanges(runs, ranges) {
  if (!ranges.length) return runs.map((r) => ({ ...r }));
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
  const out = [];
  let pos = 0;
  for (const r of runs) {
    const start = pos;
    const end = pos + r.text.length;
    let text = '';
    for (let i = start; i < end; i++) {
      if (!sorted.some(([a, b]) => i >= a && i < b)) text += r.text[i - start];
    }
    if (text) out.push({ ...r, text });
    pos = end;
  }
  return out;
}

/** Trim whitespace (and optional extra chars) from both ends of a run list. */
export function trimRuns(runs, extra = '') {
  const re1 = new RegExp(`^[\\s\\u00a0${extra}]+`);
  const re2 = new RegExp(`[\\s\\u00a0${extra}]+$`);
  const out = runs.map((r) => ({ ...r }));
  while (out.length) {
    out[0].text = out[0].text.replace(re1, '');
    if (out[0].text) break;
    out.shift();
  }
  while (out.length) {
    const l = out[out.length - 1];
    l.text = l.text.replace(re2, '');
    if (l.text) break;
    out.pop();
  }
  return out;
}

export function runsToHtml(runs, { keepBold = true } = {}) {
  let html = '';
  for (const r of runs) {
    let t = escapeHtml(r.text).replace(/\t/g, ' ').replace(/\n/g, '<br>');
    if (!t) continue;
    if (r.underline) t = `<u>${t}</u>`;
    if (r.italic) t = `<em>${t}</em>`;
    if (r.bold && keepBold) t = `<strong>${t}</strong>`;
    html += t;
  }
  // Merge adjacent identical tags produced by run splits.
  return html.replace(/<\/strong><strong>/g, '').replace(/<\/em><em>/g, '').replace(/<\/u><u>/g, '');
}

export function htmlToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wordCount(s) {
  return String(s || '').trim().split(/\s+/).filter(Boolean).length;
}
