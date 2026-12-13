import { describe, expect, it } from 'vitest';
import { replaceFence } from '../src/core/fence';

const block = (body: string, p = '') => [`${p}\`\`\`flowmotion`, ...body.split('\n').map((l) => p + l), `${p}\`\`\``].join('\n');

describe('replaceFence', () => {
  it('replaces the body of the block that reads as expected, keeping the rest', () => {
    expect(replaceFence(`a\n${block('x: 1')}\nb`, 'x: 1', 'x: 2\ny: 3', 1)).toBe(`a\n${block('x: 2\ny: 3')}\nb`);
  });

  it('keeps callout markers and indentation, whether or not the given body has them', () => {
    expect(replaceFence(block('a:\n  b', '> '), 'a:\n  b', 'c\n\nd')).toBe('> ```flowmotion\n> c\n>\n> d\n> ```');
    expect(replaceFence(block('a', '    '), 'a', 'c')).toBe(block('c', '    '));
    expect(replaceFence(block('a', '    '), '    a', '    c')).toBe(block('c', '    '));
    expect(replaceFence('> ```flowmotion\n> a\n>\n> b\n> ```', 'a\n\nb', 'z')).toBe('> ```flowmotion\n> z\n> ```');
  });

  it('prefers the remembered line between identical blocks, and otherwise refuses', () => {
    const two = `${block('same')}\n\n${block('same')}`;
    expect(replaceFence(two, 'same', 'new', 4)).toBe(`${block('same')}\n\n${block('new')}`);
    expect(replaceFence(two, 'same', 'new')).toBeUndefined();
  });

  it('refuses when the block changed, is not closed, or the new text would close it early', () => {
    expect(replaceFence(block('other'), 'x', 'y', 0)).toBeUndefined();
    expect(replaceFence('```flowmotion\nx', 'x', 'y', 0)).toBeUndefined();
    expect(replaceFence(block('x'), 'x', 'a\n```\nb', 0)).toBeUndefined();
  });

  it('keeps CRLF line endings and longer or tilde fences', () => {
    expect(replaceFence('```flowmotion\r\nx\r\n```\r\n', 'x', 'y')).toBe('```flowmotion\r\ny\r\n```\r\n');
    expect(replaceFence('~~~~flowmotion\n```\n~~~~', '```', 'y')).toBe('~~~~flowmotion\ny\n~~~~');
    expect(replaceFence('```flowmotion-x\nx\n```', 'x', 'y')).toBeUndefined();
  });
});
