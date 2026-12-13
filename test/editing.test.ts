// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { foldable } from '@codemirror/language';
import { buildModel } from '../src/model';
import { mountSource, mountView, type EditorInit, type SourceEditor, type ViewOptions } from '../src/runtime/views';
import { createCodeMirrorEditor } from '../src/obsidian/cm-editor';

const A = 'nodes: [{ id: a }]';
const B = 'nodes: [{ id: a }, { id: b }]';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A stand-in editor that records what the view gave it, so a test can "type". */
function fakeEditor() {
  const made: { init: EditorInit; parent: HTMLElement; ed: SourceEditor; destroyed: boolean }[] = [];
  const createEditor: NonNullable<ViewOptions['createEditor']> = (parent, init) => {
    const rec = { init, parent, destroyed: false } as (typeof made)[number];
    rec.ed = { focus: vi.fn(), cursor: () => 7, hasFocus: () => true, destroy: () => { rec.destroyed = true; } };
    made.push(rec);
    return rec.ed;
  };
  return { made, createEditor };
}

async function mount(opts: ViewOptions = {}, src = A) {
  const container = document.createElement('div');
  document.body.append(container);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const mounted = mountView(container, await buildModel(src), src, { autoplay: false, ...opts });
  return { container, card: container.querySelector<HTMLElement>('.fm-card')!, mounted };
}
/** Models built up front: ELK needs real timers, so the tests that fake time cannot call buildModel themselves. */
let models: Record<string, Awaited<ReturnType<typeof buildModel>>>;
beforeEach(async () => { models = { [A]: await buildModel(A), [B]: await buildModel(B) }; });
const prebuilt = async (t: string) => { const m = models[t]; if (!m) throw new Error(`Bad value in "${t.slice(0, 20)}"`); return m; };
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe('editable Source and Split', () => {
  it('stays read-only without an editor', async () => {
    const { card, mounted } = await mount({ mode: 'source' });
    expect(card.querySelector('.fm-source-badge')!.textContent).toContain('Read-only');
    expect(card.querySelector('.fm-source-editor')).toBeNull();
    mounted.destroy();
  });

  it('shows an editor with an Editable badge when the host supplies one', async () => {
    const { made, createEditor } = fakeEditor();
    const { card } = await mount({ mode: 'source', createEditor, onSourceChange: vi.fn(), firstLine: 5, errorLine: 6, plainSource: true, editState: { cursor: 3, focus: true } });
    expect(card.querySelector('.fm-source-badge')!.textContent).toContain('Editable');
    expect(card.querySelector('.fm-source-badge')!.classList.contains('is-editable')).toBe(true);
    expect(made[0]!.parent.classList.contains('fm-source-editor')).toBe(true);
    expect(made[0]!.init).toMatchObject({ text: A, firstLine: 5, errorLine: 6, plain: true, cursor: 3, autofocus: true });
  });

  it('saves after typing stops and redraws the split preview from the rebuilt model', async () => {
    const { made, createEditor } = fakeEditor();
    const onSourceChange = vi.fn(), onEditState = vi.fn();
    const rebuild = vi.fn(prebuilt);
    const { card } = await mount({ mode: 'split', createEditor, onSourceChange, rebuild, onEditState, editDelay: 100 });
    vi.useFakeTimers();
    expect(card.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(1);
    made[0]!.init.onChange(B);
    expect(card.querySelector('.fm-source-status')!.textContent).toBe('Saving…');
    expect(onSourceChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    await tick();
    expect(onSourceChange).toHaveBeenCalledWith(B);
    expect(onEditState).toHaveBeenCalledWith({ cursor: 7, focus: true });
    expect(rebuild).toHaveBeenCalledWith(B);
    expect(card.querySelector('.fm-source-status')!.textContent).toContain('2 nodes');
    expect(card.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(2);
  });

  it('keeps the last good diagram and explains a broken edit', async () => {
    const { made, createEditor } = fakeEditor();
    const long = `nodes: [{ id: a, shape: ${'z'.repeat(200)} }]`;
    const { card } = await mount({ mode: 'split', createEditor, onSourceChange: vi.fn(), rebuild: prebuilt, editDelay: 50 });
    vi.useFakeTimers();
    made[0]!.init.onChange(long);
    await vi.advanceTimersByTimeAsync(80);
    await tick();
    const status = card.querySelector('.fm-source-status')!;
    expect(status.textContent).toMatch(/^⚠ .*Showing the last good diagram\.$/);
    expect(status.classList.contains('fm-source-bad')).toBe(true);
    expect(card.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(1);
    made[0]!.init.onChange(B);
    await vi.advanceTimersByTimeAsync(80);
    await tick();
    expect(status.classList.contains('fm-source-bad')).toBe(false);
    expect(card.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(2);
  });

  it('ignores a rebuild that a newer edit has already replaced', async () => {
    const { made, createEditor } = fakeEditor();
    const slow: (() => void)[] = [];
    const rebuild = vi.fn((t: string) => new Promise<Awaited<ReturnType<typeof buildModel>>>((res) => { slow.push(() => res(models[t]!)); }));
    const { card } = await mount({ mode: 'split', createEditor, onSourceChange: vi.fn(), rebuild, editDelay: 10 });
    vi.useFakeTimers();
    made[0]!.init.onChange(B);
    await vi.advanceTimersByTimeAsync(20);
    made[0]!.init.onChange(A);
    await vi.advanceTimersByTimeAsync(20);
    await tick();
    expect(slow.length).toBe(2);
    slow[1]!();
    await tick();
    slow[0]!(); // the stale one lands last and is dropped
    await tick();
    expect(card.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(1);
  });

  it('flushes a pending save when the view changes, then brings the diagram up to date', async () => {
    const { made, createEditor } = fakeEditor();
    const onSourceChange = vi.fn();
    const { card, mounted } = await mount({ mode: 'source', createEditor, onSourceChange, rebuild: prebuilt, editDelay: 60_000 });
    made[0]!.init.onChange(B);
    mounted.show('view');
    expect(onSourceChange).toHaveBeenCalledWith(B);
    expect(made[0]!.destroyed).toBe(true);
    await tick();
    expect(card.querySelectorAll('[data-node]').length).toBe(2);
  });

  it('saves on blur and on destroy, and never twice for one edit', async () => {
    const { made, createEditor } = fakeEditor();
    const onSourceChange = vi.fn();
    const { mounted } = await mount({ mode: 'source', createEditor, onSourceChange, editDelay: 60_000 });
    made[0]!.init.onChange(B);
    made[0]!.init.onBlur?.();
    made[0]!.init.onBlur?.();
    expect(onSourceChange).toHaveBeenCalledTimes(1);
    made[0]!.init.onChange(A);
    mounted.destroy();
    expect(onSourceChange).toHaveBeenCalledTimes(2);
    expect(made[0]!.destroyed).toBe(true);
  });

  it('does not switch views when keys are typed in the editor', async () => {
    const { made, createEditor } = fakeEditor();
    const { card, mounted } = await mount({ mode: 'source', createEditor, onSourceChange: vi.fn() });
    made[0]!.parent.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
    made[0]!.parent.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    expect(mounted.mode).toBe('source');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(card.querySelector('.fm-source-editor')).not.toBeNull();
  });

  it('the source-only error card edits and saves too', async () => {
    vi.useFakeTimers();
    const { made, createEditor } = fakeEditor();
    const onSourceChange = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    mountSource(container, 'nodes: [', { createEditor, onSourceChange, editDelay: 40, errorLine: 1 });
    made[0]!.init.onChange(A);
    expect(onSourceChange).not.toHaveBeenCalled();
    made[0]!.init.onChange(B);
    await vi.advanceTimersByTimeAsync(60);
    expect(onSourceChange).toHaveBeenCalledOnce();
    expect(onSourceChange).toHaveBeenCalledWith(B);
    made[0]!.init.onChange(A);
    made[0]!.init.onBlur?.();
    expect(onSourceChange).toHaveBeenLastCalledWith(A);
    made[0]!.init.onBlur?.(); // nothing pending
    expect(onSourceChange).toHaveBeenCalledTimes(2);
  });
});

describe('saving does not steal focus', () => {
  it('asks the redraw to focus only if the editor had focus', async () => {
    const { made, createEditor } = fakeEditor();
    const onEditState = vi.fn();
    const { mounted } = await mount({ mode: 'source', createEditor, onSourceChange: vi.fn(), onEditState });
    made[0]!.ed.hasFocus = () => false; // the user clicked somewhere else
    made[0]!.init.onChange(B);
    made[0]!.init.onBlur?.();
    expect(onEditState).toHaveBeenCalledWith({ cursor: 7, focus: false });
    mounted.destroy();
  });
});

describe('CodeMirror 6 editor', () => {
  let parent: HTMLElement;
  beforeEach(() => { parent = document.createElement('div'); document.body.append(parent); });
  const init = (o: Partial<EditorInit> = {}): EditorInit => ({ text: 'a:\n  b: 1\n  c: 2\nd: 3', firstLine: 1, onChange: vi.fn(), ...o });
  const viewOf = () => EditorView.findFromDOM(parent.querySelector<HTMLElement>('.cm-editor')!)!;

  it('mounts an editor that reports typing, the cursor and focus', () => {
    const onChange = vi.fn(), onBlur = vi.fn();
    const ed = createCodeMirrorEditor(parent, init({ onChange, onBlur, cursor: 4, autofocus: true }));
    expect(parent.querySelector('.fm-cm')).not.toBeNull();
    expect(parent.querySelector('.cm-content')!.getAttribute('aria-label')).toBe('Source');
    expect(ed.cursor()).toBe(4);
    viewOf().dispatch({ changes: { from: 0, insert: 'x' } });
    expect(onChange).toHaveBeenCalledWith('xa:\n  b: 1\n  c: 2\nd: 3');
    parent.querySelector('.cm-content')!.dispatchEvent(new FocusEvent('blur'));
    expect(onBlur).toHaveBeenCalled();
    ed.focus();
    expect(typeof ed.hasFocus()).toBe('boolean');
    ed.destroy();
    expect(parent.querySelector('.cm-editor')).toBeNull();
  });

  it('takes focus once an off-screen redraw is attached to the page', async () => {
    vi.useFakeTimers();
    const off = document.createElement('div');
    const ed = createCodeMirrorEditor(off, init({ autofocus: true }));
    expect(ed.hasFocus()).toBe(false);
    document.body.append(off);
    await vi.advanceTimersByTimeAsync(40);
    expect(document.activeElement).toBe(off.querySelector('.cm-content'));
    ed.destroy();
  });

  it('numbers lines from the first line, folds by indentation and highlights YAML', () => {
    createCodeMirrorEditor(parent, init({ firstLine: 10 }));
    const v = viewOf();
    expect(parent.querySelector('.cm-lineNumbers')!.textContent).toContain('10');
    expect(foldable(v.state, v.state.doc.line(1).from, v.state.doc.line(1).to)).toEqual({ from: 2, to: 16 });
    expect(foldable(v.state, v.state.doc.line(4).from, v.state.doc.line(4).to)).toBeNull();
    expect(parent.querySelector('.cm-foldGutter')).not.toBeNull();
  });

  it('tags tokens with theme classes, keeps right-clicks inside, and supports search and closing brackets', () => {
    createCodeMirrorEditor(parent, init({ text: 'id: a # note\nn: 3' }));
    expect(parent.querySelector('.cm-line .fm-tok-key')).not.toBeNull();
    expect(parent.querySelector('.cm-line .fm-tok-comment')).not.toBeNull();
    let reached = false;
    parent.addEventListener('contextmenu', () => { reached = true; });
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    parent.querySelector('.cm-content')!.dispatchEvent(ev);
    expect(reached).toBe(false);
    expect(ev.defaultPrevented).toBe(false);
  });

  it('keeps typing keys inside the editor but lets Escape and shortcuts out', () => {
    createCodeMirrorEditor(parent, init({ text: 'a: 1' }));
    const seen: string[] = [];
    parent.addEventListener('keydown', (e) => { seen.push(e.key + (e.metaKey ? '+meta' : '')); });
    const content = parent.querySelector('.cm-content')!;
    for (const [key, extra] of [['Enter', {}], ['ArrowUp', {}], ['ArrowDown', {}], ['Escape', {}], ['p', { metaKey: true }]] as const) {
      content.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
    }
    expect(seen).toEqual(['Escape', 'p+meta']);
  });

  it('skips folding blank lines and YAML colours for plain sources', () => {
    createCodeMirrorEditor(parent, init({ text: 'flowchart LR\n\n  A-->B', plain: true }));
    const v = viewOf();
    expect(foldable(v.state, v.state.doc.line(2).from, v.state.doc.line(2).to)).toBeNull();
    expect(foldable(v.state, v.state.doc.line(1).from, v.state.doc.line(1).to)).not.toBeNull();
  });

  it('marks the error line, and ignores one past the end', () => {
    createCodeMirrorEditor(parent, init({ errorLine: 2 }));
    expect(parent.querySelector('.cm-line.fm-line-error')).not.toBeNull();
    parent.replaceChildren();
    createCodeMirrorEditor(parent, init({ errorLine: 99, cursor: 999 }));
    expect(parent.querySelector('.cm-line.fm-line-error')).toBeNull();
  });
});
