import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { parseEmbed, resolveVaultPath } from '../src/core/embed';
import { DiagramError, isColor } from '../src/core/types';
import { buildModel } from '../src/model';
import { renderSvg } from '../src/render/svg';
import { completeAt, definitionAt, docsAt, itemListAt, renameAt } from '../src/schema/complete';
import { formatSource } from '../src/schema/format';
import { lintSource, srcOf } from '../src/schema/validate';

// Diagram text is untrusted: it comes from shared vaults and pasted or generated content.
// FUZZ_RUNS=5000 npm test -- fuzz  digs deeper; the default keeps the suite quick.
const RUNS = Number(process.env.FUZZ_RUNS ?? 150);
const SEED = process.env.FUZZ_SEED === undefined ? 1 : Number(process.env.FUZZ_SEED);
const options = { numRuns: RUNS, seed: SEED };
const TIMEOUT = 600_000;

const examples = readdirSync(join(__dirname, '..', 'examples'))
  .filter((f) => /\.(ya?ml|flow|mmd|puml)$/.test(f))
  .map((f) => readFileSync(join(__dirname, '..', 'examples', f), 'utf8'));

const hostile = fc.constantFrom(
  '"><script>alert(1)</script>', '</style><img src=x onerror=alert(1)>', "' onload='alert(1)", 'javascript:alert(1)',
  '\u0000', '\u0001', '\u000b', '\u001f', '\ud800', '￾', '&#x0;', '__proto__', 'constructor', 'toString', 'hasOwnProperty',
  '..', '../..', '{', '}', '[', ']', '"', "'", '`', '\\', '<', '>', '&', ';', ':', '|', '#', '%%', '-->', '---', '*', '&a', '*a', '!!', '',
);
const word = fc.oneof(
  hostile,
  fc.string({ maxLength: 8, unit: 'binary' }),
  fc.constantFrom('a', 'b', 'c', 'A', 'B', '1', '-1', '0', '1e9', 'NaN', 'true', 'null', 'x y', 'end', 'subgraph', 'click', 'href', 'style', 'fill:red'),
);

/** A real example with lines dropped, repeated, spliced and injected into. */
const mutated = fc.record({
  base: fc.constantFrom(...examples),
  edits: fc.array(fc.record({ op: fc.integer({ min: 0, max: 3 }), at: fc.nat(), col: fc.nat(), text: word }), { maxLength: 6 }),
}).map(({ base, edits }) => {
  const lines = base.split('\n');
  for (const { op, at, col, text } of edits) {
    const i = at % Math.max(1, lines.length);
    const line = lines[i] ?? '';
    if (op === 0) lines.splice(i, 1);
    else if (op === 1) lines.splice(i, 0, lines[col % Math.max(1, lines.length)] ?? '');
    else if (op === 2) lines[i] = line.slice(0, col % (line.length + 1)) + text + line.slice(col % (line.length + 1));
    else lines[i] = line.replace(/[A-Za-z0-9_]+/, () => text);
  }
  return lines.join('\n');
});

const HEADERS = [
  'flowchart LR', 'graph TD', 'sequenceDiagram', 'stateDiagram-v2', 'classDiagram', 'erDiagram', 'mindmap', 'gantt',
  'C4Context', 'architecture-beta', '@startuml', '@startmindmap', '@startgantt',
];
const textDiagram = fc.record({
  header: fc.constantFrom(...HEADERS),
  lines: fc.array(fc.array(fc.oneof(word, fc.constantFrom(
    'participant', 'actor', 'as', 'class', 'state', 'note', 'classDef', 'linkStyle', 'default', 'section', 'title', 'dateFormat',
    'service', 'group', 'junction', 'Person', 'System', 'Rel', 'component', 'package', '(', ')', ',', '"', '[', ']', '{', '}', ':', '.',
    '-->', '->>', '-.->', '==>', '<|--', '*--', '||--o{', '-up->', '+', '-', '*', '  ', '    ', 'after', '2024-01-01', '3d', 'done', 'crit',
  )), { maxLength: 7 }).map((parts) => parts.join(' ')), { maxLength: 10 }),
}).map(({ header, lines }) => [header, ...lines].join('\n'));

const style = fc.record({ fill: word, stroke: word, color: word, strokeWidth: fc.oneof(fc.integer(), word) }, { requiredKeys: [] });
const id = fc.oneof(fc.constantFrom('a', 'b', 'c', '__proto__', 'constructor', 'toString', '1', '.', '-'), word);
const yamlDiagram = fc.record({
  diagram: fc.record({ id: word, direction: word }, { requiredKeys: [] }),
  nodes: fc.array(fc.record({ id, label: word, shape: fc.oneof(word, fc.constantFrom('class', 'start', 'cylinder')), group: id, style, lines: fc.array(word, { maxLength: 3 }) }, { requiredKeys: ['id'] }), { maxLength: 4 }),
  groups: fc.array(fc.record({ id, label: word, parent: id }, { requiredKeys: ['id'] }), { maxLength: 3 }),
  flows: fc.array(fc.record({ id, from: id, to: id, payload: word, curve: fc.boolean(), line: word, head: word, tail: word, style, headLabel: word, tailLabel: word }, { requiredKeys: ['id', 'from', 'to'] }), { maxLength: 4 }),
  events: fc.array(fc.record({ id, type: fc.oneof(word, fc.constantFrom('transfer', 'process', 'branch', 'join', 'wait', 'emit')), flow: id, node: id, after: fc.array(id, { maxLength: 3 }), until: fc.array(id, { maxLength: 2 }), select: fc.array(id, { maxLength: 2 }), duration: fc.oneof(fc.integer(), word) }, { requiredKeys: ['id', 'type'] }), { maxLength: 4 }),
  animation: fc.record({ speed: fc.oneof(fc.double(), word), loop: word }, { requiredKeys: [] }),
  paper: word, height: word, width: word, mode: word,
}, { requiredKeys: ['nodes'] }).map((d) => stringify(d));

const elementId = fc.constantFrom('a', 'b', 'g', 'e', '__proto__', 'constructor', 'toString', 'a>b');
const look = fc.record({ visible: fc.boolean(), opacity: fc.oneof(fc.double(), word), fill: word, stroke: word, color: word, highlight: fc.boolean(), packet: fc.boolean(), arrowheads: word }, { requiredKeys: [] });
const looks = fc.dictionary(elementId, look, { maxKeys: 3, noNullPrototype: true });
const storyboard = fc.record({
  title: word,
  elements: fc.array(fc.record({
    id: elementId, type: fc.constantFrom('rectangle', 'cylinder', 'group', 'arrow'),
    content: fc.array(fc.record({ type: fc.constantFrom('title', 'subtitle'), text: word }), { maxLength: 2 }),
    children: fc.array(elementId, { maxLength: 3 }), label: fc.record({ title: word, text: word }),
    start: fc.record({ id: elementId }), end: fc.record({ id: elementId }), line: word,
  }, { requiredKeys: ['id', 'type', 'content'] }), { minLength: 1, maxLength: 5 }),
  scenes: fc.array(fc.record({
    label: word,
    presentation: fc.record({ nodes: looks, groups: looks, arrows: looks }, { requiredKeys: [] }),
    beats: fc.array(fc.record({
      say: word, edges: fc.array(elementId, { maxLength: 2 }), light: fc.array(elementId, { maxLength: 2 }),
      show: fc.dictionary(elementId, fc.array(fc.record({ type: fc.constantFrom('row', 'graph'), text: word, tag: word, meta: word, mark: word, tone: word, nodes: fc.array(word, { maxLength: 3 }) }), { maxLength: 2 }), { maxKeys: 2, noNullPrototype: true }),
    }, { requiredKeys: [] }), { maxLength: 3 }),
  }, { requiredKeys: ['beats'] }), { maxLength: 2 }),
}).map((d) => stringify(d));

const anySource = fc.oneof(storyboard, mutated, textDiagram, yamlDiagram, fc.string({ unit: 'binary', maxLength: 200 }));

/** Characters XML 1.0 forbids: one of them makes the whole SVG unparsable. */
// eslint-disable-next-line no-control-regex -- the control characters are exactly what is matched
const XML_ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff￾￿]/u;

function checkSvg(svg: string): void {
  expect(svg).not.toMatch(XML_ILLEGAL);
  expect(svg).not.toMatch(/<(script|img|iframe|foreignObject|image|use)\b/i);
  // Every tag balances and carries no event handler or script URL.
  const open: string[] = [];
  const rest = svg.replace(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g, (_, close: string, name: string, attrs: string, self: string) => {
    expect(attrs).not.toMatch(/\son\w+="/i);
    expect(attrs).not.toMatch(/href="\s*(?!https?:\/\/|obsidian:\/\/|#)/i);
    if (close) expect(open.pop()).toBe(name);
    else if (!self) open.push(name);
    return '';
  });
  expect(rest).not.toContain('<');
  expect(open).toEqual([]);
}

async function build(source: string) {
  try { return await buildModel(source); }
  catch (error) {
    // Anything else (TypeError, stack overflow) is a crash, not a message for the reader.
    if (!(error instanceof DiagramError)) throw error;
    return undefined;
  }
}

describe('fuzz', () => {
  it('builds or rejects with a DiagramError, and renders well-formed, script-free SVG', async () => {
    await fc.assert(fc.asyncProperty(anySource, fc.nat(60_000), async (source, at) => {
      const model = await build(source);
      if (!model) return;
      checkSvg(renderSvg(model, { idPrefix: 'fz', theme: 'obsidian', transparent: true, at }));
      checkSvg(renderSvg(model, { idPrefix: 'fz', theme: 'light', smil: true }));
    }), options);
  }, TIMEOUT);

  it('keeps the editor helpers from throwing on half-typed text', () => {
    fc.assert(fc.property(anySource, fc.nat(), (source, at) => {
      const pos = at % (source.length + 1);
      lintSource(source);
      srcOf(source);
      formatSource(source);
      completeAt(source, pos);
      docsAt(source, pos);
      itemListAt(source, pos);
      definitionAt(source, pos);
      renameAt(source, pos);
    }), options);
  }, TIMEOUT);

  it('never resolves an embed path outside the vault', () => {
    const segment = fc.oneof(fc.constantFrom('..', '.', '', 'a', 'b.flow', '...', '%2e%2e', '\\'), word);
    const path = fc.array(segment, { maxLength: 8 }).map((s) => s.join('/'));
    fc.assert(fc.property(path, path, (dir, rel) => {
      const out = resolveVaultPath(dir.replace(/(^|\/)\.\.?(?=\/|$)/g, '$1x'), rel);
      if (out === undefined) return;
      expect(out.startsWith('/')).toBe(false);
      expect(out.split('/').some((s) => s === '..' || s === '.' || s === '')).toBe(false);
    }), { ...options, numRuns: RUNS * 10 });
  });

  it('parses embeds or rejects them with a DiagramError', () => {
    const block = fc.record({ src: word, height: word, width: word, mode: word, paper: word }, { requiredKeys: [] }).map((o) => stringify(o));
    fc.assert(fc.property(fc.oneof(block, anySource), (source) => {
      try { parseEmbed(source); } catch (error) { expect(error).toBeInstanceOf(DiagramError); }
    }), options);
  }, TIMEOUT);

  it('accepts no color that could break out of a style or attribute', () => {
    const color = fc.oneof(word, fc.tuple(fc.constantFrom('#', 'rgb(', 'hsl(', ''), word, fc.constantFrom(')', ''), word).map((p) => p.join('')));
    fc.assert(fc.property(color, (value) => {
      if (isColor(value)) expect(value).not.toMatch(/[<>"'{};\\]|url|\*\//i);
    }), { ...options, numRuns: RUNS * 10 });
  });
});
