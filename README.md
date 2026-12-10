# doctoqsf: Word survey drafts → Qualtrics .qsf

Converts a Word (.docx) survey into a Qualtrics survey file (.qsf). The .qsf
includes blocks, question types, variable names (DataExportTags, matrix row
tags, choice names), recode values, display logic, page breaks and
consent / screen-out branches. Before you download, the app shows a summary
that flags anything to double-check after import. You can rename question and
item variable names and change answer values (recodes) there; make any other
edits in Qualtrics.

## Using it

**In the browser (no install):** open the GitHub Pages site for this repository.
Its home page is `index.html`, which is the app. You can also download
`index.html` (or `dist/doctoqsf.html`, the same file) and double-click it.
Drop in a .docx, look over the summary, and click **Download .qsf**. The document never leaves your
computer. In Qualtrics, go to *Create project › Survey › How do you want to
start? › Import a QSF file*.

**Command line** (Node 18+):

```bash
npm install
node cli.js "My Survey.docx" --report          # writes My Survey.qsf next to it
node cli.js drafts/*.docx -o out/ --library old_survey.qsf --required request
```

Run `node cli.js --help` for all options.

## Writing the Word document

Any reasonably structured draft works. The converter understands:

* numbered questions with lettered, bulleted or plain-line choices
* Likert tables and "Survey Item | Response Options" tables
* notes like `[if yes]` or `[for staff attorneys ONLY]`
* "skip to question 28"
* "Other: ____" and italic "Prefer not to answer"
* indented follow-up questions

For new surveys, use the **recommended format** in
[`WORD_FORMAT.md`](WORD_FORMAT.md) and start from
[`templates/Survey_Template.docx`](templates/Survey_Template.docx). It adds a
few markers so nothing is left to guessing:

```
1. {DegreeProgram} Which degree program are you in? [Required]
   a. BSW
   b. MSW
2. {PostBSW} [If Q1 = BSW] Do you plan to pursue an MSW?
   a. Yes [=1]
   b. No [=0]
```

## Variable names and the naming library

Without a `{Name}` marker, names are generated in the house style of past
surveys: short CamelCase from the key words of the question (`DegreeProgram`,
`BarriersAccessingExpert`), prefixed matrix rows (`KNOWRisk`) and short
names for multi-select choices.

The converter also **learns from past .qsf files**. When a question, matrix
statement or answer scale matches one from a past survey, it reuses that
survey's variable name, choice names and recode values. The built-in library
(`src/library-data.js`) was learned from five past surveys. Those source files
live in a local `examples/` folder, which is not committed because the
documents contain real names. The tests that use them are skipped when the
folder is absent. You can add more in the app (*Settings › Learn
names and recodes from past surveys*), with `--library` on the command line,
or permanently:

```bash
cp new_export.qsf examples/qsf/
node scripts/build-library.js && npm run build
```

## Default coding rules

| Situation | Codes |
|---|---|
| Yes / No (/ Unsure, Don't know) | Yes = 1, No = 0, others 2, 3 … |
| Consent | agree = 1, do not agree = 0, and the survey ends if declined |
| "Most positive first" scales (Strongly agree … Strongly disagree, Excellent … Very poor) | most positive = highest (can be turned off) |
| Everything else | 1 … n in document order |
| N/A, Don't know, Prefer not to answer | keep their position, or set 0 / 99 / -99 / -1 in Settings |

Explicit `[=n]` or "(n)" values in the document always win.

## Project layout

```
src/docx.js        Word reader (numbering, headings, bold/italic/highlight, tables, comments)
src/interpret.js   layout → survey model (blocks, questions, choices, markers)
src/enrich.js      names, recodes, display logic, skips, page breaks, consent branch
src/library.js     learns names/recodes from past .qsf exports
src/qsf.js         survey model → .qsf, plus structural validation
web/               browser app (built into dist/ by `npm run build`)
cli.js             command-line converter
test/              tests against the real example documents (`npm test`)
```
