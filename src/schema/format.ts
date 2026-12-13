import { parseDocument } from 'yaml';
import { isTextSource } from '../text/parse';

/**
 * Canonical layout for a FlowMotion definition: 2-space indent, no line folding, `{ a: 1 }` padding.
 * Comments, blank lines between entries, quoting and flow-style items are kept.
 * JSON input stays JSON (2-space indent). Returns undefined when the text has syntax errors
 * (nothing is rewritten in that case) or is already formatted.
 */
export function formatSource(source: string): string | undefined {
  const text = source.trim();
  if (!text || isTextSource(source)) return undefined;
  let out: string;
  if (/^[{[]/.test(text)) {
    try { out = `${JSON.stringify(JSON.parse(text), null, 2)}\n`; }
    catch { out = formatYaml(source) ?? ''; } // YAML flow style at the root, or broken JSON
  } else out = formatYaml(source) ?? '';
  return out && out !== source ? out : undefined;
}

function formatYaml(source: string): string | undefined {
  const doc = parseDocument(source, { strict: false, prettyErrors: false, logLevel: 'error' });
  if (doc.errors.length) return undefined;
  let out: string;
  // An alias without its anchor is not reported in doc.errors, but cannot be written back.
  try { out = doc.toString({ indent: 2, lineWidth: 0, flowCollectionPadding: true, minContentWidth: 0 }); } catch { return undefined; }
  return out.endsWith('\n') ? out : `${out}\n`;
}
