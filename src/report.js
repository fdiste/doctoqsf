// Plain-text review report of an enriched survey (used by the CLI).
export function reportText(survey) {
  const lines = [`Survey: ${survey.name}`];
  for (const b of survey.blocks) {
    lines.push('', `Block: ${b.name}`);
    for (const el of b.elements) {
      if (el.kind === 'pb') { lines.push('    ---- page break ----'); continue; }
      const q = el.q;
      const type = { mc: q.multi ? 'Multiple choice (multi-select)' : (q.selector === 'DL' ? 'Dropdown' : 'Multiple choice'), matrix: 'Matrix', te: `Text entry${q.content ? ` (${q.content})` : ''}${q.size === 'ML' ? ' – essay' : ''}`, form: 'Form fields', db: 'Descriptive text', cs: 'Constant sum' }[q.kind];
      lines.push(`  ${q.tag.padEnd(24)} ${type}${q.required && q.required !== 'off' ? ` · ${q.required === 'on' ? 'required' : 'response requested'}` : ''}`);
      lines.push(`      ${q.text.replace(/\s+/g, ' ').slice(0, 110)}`);
      if (q.answers.length) lines.push(`      scale: ${q.answers.map((a) => `${a.text}=${a.recode}`).join(' | ')}`);
      for (const c of q.choices) {
        const bits = [];
        if (c.recode != null && q.kind === 'mc') bits.push(`=${c.recode}`);
        if (c.name) bits.push(`{${c.name}}`);
        if (c.textEntry) bits.push('[text box]');
        if (c.exclusive) bits.push('[exclusive]');
        if (c.logicText) bits.push(`[shown if ${c.logicText}]`);
        if (c.endSurvey) bits.push('[ends survey]');
        lines.push(`        - ${c.text.slice(0, 70)} ${bits.join(' ')}`);
      }
      if (q.logicText) lines.push(`      shown if: ${q.logicText}`);
      for (const w of q.warnings) lines.push(`      ⚠ ${w}`);
      for (const n of q.notes) lines.push(`      · ${n}`);
    }
  }
  for (const w of survey.warnings) lines.push(`⚠ ${w}`);
  return lines.join('\n');
}
