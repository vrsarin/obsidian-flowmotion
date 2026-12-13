import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEmbed } from '../src/core/embed';
import { parseDiagram } from '../src/core/parse';
import { completeAt, docsAt } from '../src/schema/complete';
import { formatSource } from '../src/schema/format';
import { lintSource } from '../src/schema/validate';
import { detectKind, parseStoryboard } from '../src/story/parse';

afterEach(() => vi.restoreAllMocks());

// A stray `!!` or a list used as a key is a YAML warning, not an error: it must not reach the reader's console.
describe('YAML warnings', () => {
  it('stays quiet in the parsers and the editor helpers', () => {
    const warned = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    const printed = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const source of ['nodes:\n  !!  - { id: a, label: A }\n', '? [ a, b ]\n: c\nnodes: []\n']) {
      for (const read of [
        detectKind, parseDiagram, parseStoryboard, parseEmbed, lintSource, formatSource,
        (text: string) => completeAt(text, text.length), (text: string) => docsAt(text, 0),
      ]) {
        try { read(source); } catch { /* only the warnings matter here */ }
      }
    }
    expect(warned).not.toHaveBeenCalled();
    expect(printed).not.toHaveBeenCalled();
  });
});
