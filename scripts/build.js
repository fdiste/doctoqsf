// Builds the browser app from src/ + web/:
//   dist/doctoqsf.html   — one self-contained file (library + JSZip inlined), works offline / from disk
//   index.html           — same file at the repo root, so GitHub Pages opens the app
//   dist/artifact/       — index.html + library.json, for hosting as a web page
import fs from 'node:fs';

const ORDER = ['text', 'naming', 'docx', 'interpret', 'enrich', 'library', 'qsf'];

function stripModule(src) {
  return src
    .replace(/^import[^;]+;\s*$/gm, '')
    .replace(/^export\s+(async\s+function|function|const|let|class)\s/gm, '$1 ')
    .replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
}

const core = ORDER.map((m) => `// ---- src/${m}.js\n${stripModule(fs.readFileSync(`src/${m}.js`, 'utf8'))}`).join('\n');
const app = fs.readFileSync('web/app.js', 'utf8');
const shell = fs.readFileSync('web/app.html', 'utf8');
const { BUILTIN_LIBRARY } = await import('../src/library-data.js');
const libJson = JSON.stringify(BUILTIN_LIBRARY);

const JSZIP = '<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>';
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');

const JSZIP_INLINE = `<script>${safe(fs.readFileSync('node_modules/jszip/dist/jszip.min.js', 'utf8'))}</script>`;

function page({ inlineLib }) {
  return `${shell}
${inlineLib ? JSZIP_INLINE : JSZIP}
${inlineLib ? `<script>window.__LIB__=${safe(libJson).replace(/</g, '\\u003c')};</script>` : ''}
<script>
{
${safe(core)}
${safe(app)}
}
</script>
`;
}

fs.mkdirSync('dist/artifact', { recursive: true });
const standalone = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>\n${page({ inlineLib: true })}</body></html>\n`;
fs.writeFileSync('dist/doctoqsf.html', standalone);
// GitHub Pages serves index.html at the site root; without it, Pages shows the README.
fs.writeFileSync('index.html', standalone);
fs.writeFileSync('.nojekyll', '');
fs.writeFileSync('dist/artifact/index.html', page({ inlineLib: false }));
fs.writeFileSync('dist/artifact/library.json', libJson);
console.log(`dist/doctoqsf.html ${(standalone.length / 1024).toFixed(0)} KB; dist/artifact/index.html ${(page({ inlineLib: false }).length / 1024).toFixed(0)} KB`);
