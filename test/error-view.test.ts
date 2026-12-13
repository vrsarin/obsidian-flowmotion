// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { DiagramError } from '../src/core/types';
import { TextError } from '../src/text/parse';
import { LocatedError, MissingSourceError, describe as describeProblem, locate, renderError } from '../src/obsidian/error-view';

const host = () => document.createElement('div');

describe('error view', () => {
  it('locates problems from text, YAML, located and plain errors', () => {
    expect(locate(new TextError([{ line: 3, message: 'bad' }]))).toEqual([{ line: 3, message: 'bad' }]);
    expect(locate(new DiagramError(['yaml bad']))).toEqual([{ message: 'yaml bad' }]);
    expect(locate(new LocatedError([{ line: 2, message: 'x' }]))).toEqual([{ line: 2, message: 'x' }]);
    expect(locate(new Error('plain'))).toEqual([{ message: 'plain' }]);
    expect(locate('str')).toEqual([{ message: 'str' }]);
  });

  it('names the file and line when both are known', () => {
    expect(describeProblem({ line: 4, message: 'm' }, { file: 'a.flow' })).toBe('a.flow:4: m');
    expect(describeProblem({ line: 4, message: 'm' }, { file: 'a.flow', lineOffset: 10 })).toBe('a.flow:14: m');
    expect(describeProblem({ line: 4, message: 'm' }, {})).toBe('line 4: m');
    expect(describeProblem({ message: 'm' }, { file: 'a.flow' })).toBe('a.flow: m');
    expect(describeProblem({ message: 'm' }, {})).toBe('m');
  });

  it('shows status, three lines of context and a source toggle', () => {
    const el = host();
    const src = 'nodes:\n  - id: a\n  - id: [\n  - id: c\nflows: []';
    renderError(el, new TextError([{ line: 3, message: 'bad id' }]), { file: 'n.md', source: src, lineOffset: 5 });
    expect(el.querySelector('.fm-error-status')!.textContent).toBe('n.md:8: bad id');
    const ctx = Array.from(el.querySelectorAll('.fm-error-context div')).map((d) => d.textContent);
    expect(ctx).toEqual(['7  - id: a', '8  - id: [← here', '9  - id: c']);
    expect(el.querySelector('.fm-error-title')!.textContent).toBe("This diagram can't be shown");
    expect(el.querySelector('.fm-error-context .fm-error-line')!.textContent).toContain('[');
    const btn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Show source')!;
    const full = el.querySelector('.fm-error-source') as HTMLElement;
    expect(full.hidden).toBe(true);
    btn.click();
    expect(full.hidden).toBe(false);
    expect(btn.textContent).toBe('Hide source');
    expect(full.querySelectorAll('.fm-error-line')).toHaveLength(1);
    expect(el.querySelectorAll('button')).toHaveLength(1);
  });

  it('lists several problems and skips context when there is no line', () => {
    const el = host();
    renderError(el, new DiagramError(['one', 'two']), { file: 'x.flow' });
    // The first problem is the status line; the rest are listed.
    expect(Array.from(el.querySelectorAll('li')).map((l) => l.textContent)).toEqual(['x.flow: two']);
    expect(el.querySelector('.fm-error-context')).toBeNull();
    expect(el.querySelector('.fm-error-status')!.textContent).toBe('x.flow: one');
  });

  it('shows a missing source as written, with Choose file only when wired', () => {
    const el = host();
    const onChoose = vi.fn();
    renderError(el, new MissingSourceError('../d/a b.flow'), { onChoose });
    expect(el.querySelector('.fm-error-title')!.textContent).toBe('Diagram file not found');
    expect(el.querySelector('.fm-error-chip')!.textContent).toBe('src: ../d/a b.flow');
    expect(el.querySelector('.fm-error-context')).toBeNull();
    const choose = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Choose file…')!;
    choose.click();
    expect(onChoose).toHaveBeenCalledOnce();
    const bare = host();
    renderError(bare, new MissingSourceError('x.flow'));
    expect(Array.from(bare.querySelectorAll('button')).filter((b) => !b.disabled)).toEqual([]);
  });

  it('shows the resolved path and a disabled mode switch on a missing file', () => {
    const el = host();
    renderError(el, new MissingSourceError('a.flow', 'notes/a.flow'));
    expect(el.querySelector('.fm-error-resolved')!.textContent).toBe('Looked for: notes/a.flow');
    const modes = Array.from(el.querySelectorAll<HTMLButtonElement>('.fm-error-modes button'));
    expect(modes.map((b) => b.textContent)).toEqual(['View', 'Source', 'Split']);
    expect(modes.every((b) => b.disabled)).toBe(true);
  });

  it('hands Show source to the host with the error line, and announces only when asked', () => {
    const el = host();
    const onShowSource = vi.fn();
    renderError(el, new TextError([{ line: 3, message: 'bad' }]), { source: 'a\nb\nc', onShowSource });
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Show source')!.click();
    expect(onShowSource).toHaveBeenCalledWith(3);
    expect(el.querySelector('.fm-error')!.getAttribute('role')).toBe('alert');
    const quiet = host();
    renderError(quiet, new TextError([{ line: 1, message: 'bad' }]), { source: 'a', announce: false });
    expect(quiet.querySelector('.fm-error')!.hasAttribute('role')).toBe(false);
    const quietMissing = host();
    renderError(quietMissing, new MissingSourceError('x'), { announce: false });
    expect(quietMissing.querySelector('.fm-error')!.hasAttribute('role')).toBe(false);
  });
});
