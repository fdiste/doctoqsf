// Public API: Word .docx -> survey model -> Qualtrics .qsf
import { readDocx } from './docx.js';
import { interpret } from './interpret.js';
import { enrich, DEFAULT_SETTINGS, logicText, insertLogicPageBreaks } from './enrich.js';
import { writeQsf, validateQsf } from './qsf.js';
import { buildLibrary, mergeLibraries } from './library.js';
import { BUILTIN_LIBRARY } from './library-data.js';

export { readDocx, interpret, enrich, writeQsf, validateQsf, buildLibrary, mergeLibraries, BUILTIN_LIBRARY, DEFAULT_SETTINGS, logicText, insertLogicPageBreaks };

/**
 * Convert .docx bytes into { survey, qsf, problems }.
 * @param {ArrayBuffer|Uint8Array} data
 * @param {{JSZip:any, DOMParser:any, fileName?:string, settings?:object, library?:object|null, extraQsfs?:Array}} opts
 */
export async function convertDocx(data, opts) {
  const doc = await readDocx(data, opts);
  const survey = interpret(doc, { fileName: opts.fileName });
  let library = opts.library === undefined ? BUILTIN_LIBRARY : opts.library;
  if (opts.extraQsfs && opts.extraQsfs.length) library = mergeLibraries(library, buildLibrary(opts.extraQsfs));
  enrich(survey, { settings: opts.settings, library });
  const qsf = writeQsf(survey, { now: opts.now, seed: opts.seed });
  return { survey, qsf, problems: validateQsf(qsf) };
}
