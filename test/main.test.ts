// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSystemAdapter, TFile, TFolder } from 'obsidian';
import FlowMotionPlugin from '../src/obsidian/main';
import { notices } from './stubs/obsidian';
import { FlowView } from '../src/obsidian/flowview';
import { EditorView } from '@codemirror/view';

vi.mock('../src/obsidian/file-dialog', () => ({ chooseDiagramFile: vi.fn() }));
import { chooseDiagramFile } from '../src/obsidian/file-dialog';

const mkFile = (path: string) => Object.assign(new TFile(), { path, name: path.split('/').pop()!, extension: path.split('.').pop()!, parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' } });

interface Files { [p: string]: string }
function makeApp(files: Files = {}) {
  const handlers: Record<string, ((...a: any[]) => void)[]> = {};
  const created: string[] = [];
  const tfiles: Record<string, TFile> = {};
  for (const p of Object.keys(files)) tfiles[p] = mkFile(p);
  const app: any = {
    vault: {
      adapter: Object.assign(new FileSystemAdapter(), { exists: vi.fn(async () => false) }), configDir: '.obsidian',
      getAbstractFileByPath: (p: string) => tfiles[p] ?? null,
      cachedRead: async (f: TFile) => files[f.path], read: async (f: TFile) => files[f.path],
      modify: vi.fn(async (f: TFile, v: string) => { files[f.path] = v; }),
      process: vi.fn(async (f: TFile, fn: (d: string) => string) => { files[f.path] = fn(files[f.path]!); }),
      create: vi.fn(async (p: string, d: string) => { created.push(p); files[p] = d; tfiles[p] = mkFile(p); return tfiles[p]; }),
      createFolder: vi.fn(async () => undefined),
      on: (n: string, cb: (...a: any[]) => void) => { (handlers[n] ??= []).push(cb); return {}; },
    },
    workspace: {
      getActiveFile: () => null, getActiveViewOfType: vi.fn(() => null), getLeaf: () => ({ openFile: vi.fn(async () => undefined) }),
      getLeavesOfType: () => [],
      on: (n: string, cb: (...a: any[]) => void) => { (handlers[n] ??= []).push(cb); return {}; },
    },
    fileManager: { renameFile: vi.fn(async () => undefined) },
  };
  return { app, handlers, created, files, tfiles };
}

async function load(files: Files = {}, data: any = null) {
  const h = makeApp(files);
  const plugin: any = new FlowMotionPlugin(h.app, { id: 'flowmotion', version: '1', dir: 'p' } as never);
  plugin.loadData = async () => data;
  plugin.saveData = vi.fn(async () => undefined);
  await plugin.onload();
  return { plugin, ...h };
}

const editor = (line = '', ch = 0) => ({ getCursor: () => ({ line: 0, ch }), getLine: () => line, replaceSelection: vi.fn() });
const cmd = (p: any, id: string) => p.commands.find((c: any) => c.id === id);

beforeEach(() => { notices.length = 0; });
afterEach(() => { vi.restoreAllMocks(); });

function ctxFor(path: string, info: any) {
  const children: any[] = [];
  return { sourcePath: path, getSectionInfo: () => info, addChild: (c: any) => children.push(c), children };
}

describe('diagram block processor', () => {
  it('renders inline diagrams and errors, with no edit button', async () => {
    const { plugin } = await load();
    const el = document.createElement('div'); document.body.append(el);
    const ctx = ctxFor('n.md', null);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctx);
    expect(el.querySelector('svg')).not.toBeNull();
    expect(el.querySelector('.fm-edit-btn')).toBeNull();
    const el2 = document.createElement('div');
    await plugin.processors.flowmotion('nodes: [{ id: a, shape: zzz }]', el2, ctxFor('n.md', null));
    expect(el2.querySelector('.fm-error')).not.toBeNull();
    ctx.children[0].onload(); ctx.children[0].onunload();
  });

  it('embeds files, reports missing ones and reloads on modify', async () => {
    const { plugin, handlers, files } = await load({ 'd/a.flow': 'nodes: [{ id: a }]', 'b.flow': 'nodes: [{ id: [' });
    const mk = async (src: string, path = 'd/n.md') => {
      const el = document.createElement('div'); const ctx = ctxFor(path, null);
      await plugin.processors.flowmotion(src, el, ctx); return { el, child: ctx.children[0] };
    };
    const ok = await mk('src: a.flow');
    expect(ok.el.querySelector('svg')).not.toBeNull();
    expect((await mk('src: nope.flow')).el.querySelector('.fm-error')!.textContent).toContain('not found');
    expect((await mk('src: ../../x.flow')).el.querySelector('.fm-error')!.textContent).toContain('outside');
    expect((await mk('src: b.flow', 'x.md')).el.querySelector('.fm-error')!.textContent).toContain('b.flow:');
    expect((await mk('src: d/a.flow', 'x.md')).el.querySelector('svg')).not.toBeNull();
    files['d/a.flow'] = 'nodes: [{ id: z }]';
    const f = plugin.app.vault.getAbstractFileByPath('d/a.flow');
    handlers.modify!.forEach((h) => h({}));
    handlers.modify!.forEach((h) => h(mkFile('other.flow')));
    handlers.modify!.forEach((h) => h(f)); handlers.modify!.forEach((h) => h(f));
    await new Promise((r) => setTimeout(r, 400));
    expect(ok.el.innerHTML).toContain('svg');
  });

  it('renders in slides without an edit button', async () => {
    const { plugin } = await load({ 'n.md': '```flowmotion\nnodes: [{ id: a }]\n```' });
    const slides = document.createElement('div'); slides.className = 'reveal';
    const el = document.createElement('div'); slides.append(el); document.body.append(slides);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', null));
    expect(el.querySelector('svg')).not.toBeNull();
    expect(el.querySelector('.fm-edit-btn')).toBeNull();
  });
});

describe('commands and menus', () => {
  it('registers no authoring commands', async () => {
    const { plugin } = await load();
    const ids = plugin.commands.map((c: any) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['insert-diagram', 'insert-diagram-file']));
    for (const removed of ['new-flow', 'new-drawio', 'format-block', 'format-diagram'])
      expect(ids).not.toContain(removed);
  });

  it('inserts inline blocks at the cursor', async () => {
    const { plugin } = await load();
    const ed = editor('text', 4);
    cmd(plugin, 'insert-diagram').editorCallback(ed);
    expect(ed.replaceSelection.mock.calls[0]![0]).toMatch(/^\n\n```flowmotion/);
    const ed2 = editor('', 0);
    plugin.insertDiagram(ed2);
    expect(ed2.replaceSelection.mock.calls[0]![0]).toMatch(/^```flowmotion/);
  });

  it('inserts file diagrams from the dialog', async () => {
    const { plugin, files, tfiles } = await load({ 'f/x.flow': 'a' });
    const dlg = vi.mocked(chooseDiagramFile);
    const note = Object.assign(mkFile('f/n.md'));
    const ed = editor();
    dlg.mockResolvedValueOnce(undefined);
    await plugin.insertDiagramFile(ed, note);
    expect(ed.replaceSelection).not.toHaveBeenCalled();
    dlg.mockResolvedValueOnce({ kind: 'existing', file: tfiles['f/x.flow']! });
    await plugin.insertDiagramFile(ed, note);
    expect(ed.replaceSelection.mock.calls[0]![0]).toContain('src: x.flow');
    dlg.mockResolvedValueOnce({ kind: 'new', path: 'newdir/my diagram.flow' });
    await plugin.insertDiagramFile(ed, null);
    expect(ed.replaceSelection.mock.calls[1]![0]).toContain('"newdir/my diagram.flow"');
    dlg.mockResolvedValueOnce({ kind: 'new', path: 'top.flow' });
    await plugin.insertDiagramFile(ed, mkFile('n.md'));
    expect(files['top.flow']).toBeDefined();
    cmd(plugin, 'insert-diagram-file').editorCallback(ed, { file: null });
  });

  it('adds the add-diagram menu item and the convert item only', async () => {
    const { handlers, app } = await load();
    const items: any[] = [];
    const mkItem = (sub = true) => {
      const i: any = { t: '', setTitle(t: string) { this.t = t; return this; }, setIcon() { return this; }, setSection() { return this; }, onClick(f: () => void) { this.click = f; return this; } };
      if (sub) i.setSubmenu = () => ({ addItem: (fn: (j: any) => void) => { const j = mkItem(false); fn(j); items.push(j); } });
      return i;
    };
    for (const sub of [true, false]) {
      items.length = 0;
      const menu = { addItem: (fn: (i: any) => void) => { const i = mkItem(sub); if (!sub) delete i.setSubmenu; fn(i); if (!sub) items.push(i); } };
      const ed = editor();
      (ed as any).getCursor = () => ({ line: 0, ch: 0 });
      handlers['editor-menu']![0]!(menu, ed, { file: null });
      items.forEach((i) => i.click?.());
    }
    expect(handlers['editor-menu']).toHaveLength(1);
    const fm: any[] = [];
    const fmenu = { addItem: (fn: any) => { const i = mkItem(false); fn(i); fm.push(i); } };
    handlers['file-menu']![0]!(fmenu, Object.assign(new TFolder(), { path: 'dir' }));
    handlers['file-menu']![0]!(fmenu, mkFile('c.yaml'));
    handlers['file-menu']![0]!(fmenu, mkFile('c.md'));
    expect(fm).toHaveLength(1);
    await fm[0].click();
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(expect.anything(), 'c.flow');
  });
});

describe('plugin lifecycle', () => {
  it('registers a FlowView and saves settings', async () => {
    const { plugin } = await load({}, { speed: 2, drawioEnabled: true, codeEditor: true });
    expect(plugin.settings.speed).toBe(2);
    expect(plugin.views['flowmotion-flow']({ detach() {} })).toBeInstanceOf(FlowView);
    await plugin.save();
    expect(plugin.saveData).toHaveBeenCalled();
    plugin.onunload();
  });
});

describe('v2 Reading view', () => {
  it('turns autoplay off by default', async () => {
    const { plugin } = await load();
    expect(plugin.settings.autoplay).toBe(false);
  });

  it('shows a format badge and line range for inline blocks', async () => {
    const { plugin } = await load();
    const el = document.createElement('div');
    const ctx = { ...ctxFor('n.md', { lineStart: 4, lineEnd: 6 }) };
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctx);
    expect(el.querySelector('.fm-card-title')!.textContent).toBe('Inline diagram');
    expect(el.querySelector('.fm-card-badge')!.textContent).toBe('YAML');
    expect(el.querySelector('.fm-card-subtitle')!.textContent).toBe('in this note · lines 5–7');
  });

  it('shows a missing source as written and rewrites the src line on Choose file', async () => {
    const { plugin, files } = await load({ 'd/a.flow': 'nodes: [{ id: a }]', 'n.md': '```flowmotion\nsrc: nope.flow\n```' });
    const el = document.createElement('div');
    const ctx = ctxFor('n.md', { lineStart: 0, lineEnd: 2 });
    await plugin.processors.flowmotion('src: nope.flow', el, ctx);
    expect(el.querySelector('.fm-error-chip')!.textContent).toBe('src: nope.flow');
    const choose = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Choose file…') as HTMLButtonElement;
    vi.mocked(chooseDiagramFile).mockResolvedValueOnce({ kind: 'existing', file: plugin.app.vault.getAbstractFileByPath('d/a.flow') });
    choose.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(files['n.md']).toContain('src: d/a.flow');
  });
});

describe('phase 3 host behaviour', () => {
  const bad = 'nodes: [{ id: a, shape: zzz }]';

  it('swaps an error for its source on Show source, and back, announcing once', async () => {
    const { plugin } = await load();
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion(bad, el, ctxFor('n.md', { lineStart: 4, lineEnd: 6 }));
    const alert = el.querySelector('.fm-error')!;
    expect(alert.getAttribute('role')).toBe('alert');
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Show source') as HTMLButtonElement).click();
    expect(el.querySelector('.fm-error')).toBeNull();
    expect(el.querySelector('.fm-source-only')).not.toBeNull();
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Back to error') as HTMLButtonElement).click();
    expect(el.querySelector('.fm-source-only')).toBeNull();
    await vi.waitFor(() => expect(el.querySelector('.fm-error')).not.toBeNull()); // the file is read again first
    expect(el.querySelector('.fm-error')!.hasAttribute('role')).toBe(false);
  });

  it('retires the right-click hint after two menu uses and Settings brings it back', async () => {
    const { plugin } = await load({}, { switcher: 'off' });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', null));
    expect(el.querySelector('.fm-hint')).not.toBeNull();
    const more = el.querySelector<HTMLButtonElement>('[aria-label="More options"]')!;
    more.click(); more.click(); more.click(); more.click();
    expect(plugin.settings.viewHint).toBe(false);
    expect(plugin.settings.menuUses).toBe(2);
    expect(el.querySelector('.fm-hint')).toBeNull();
    more.click();
    expect(plugin.settings.menuUses).toBe(2);
    const { FlowMotionSettings } = await import('../src/obsidian/main');
    const tab = new FlowMotionSettings(plugin.app as never, plugin as never);
    await tab.setControlValue('viewHint', true);
    expect(plugin.settings).toMatchObject({ viewHint: true, menuUses: 0 });
    await tab.setControlValue('viewHint', false);
    expect(plugin.settings.viewHint).toBe(false);
  });

  it('presents and shows help for the diagram in the active note or .flow tab', async () => {
    const { plugin, app } = await load();
    const el = document.createElement('div'); document.body.append(el);
    const note = { file: { path: 'n.md' } };
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', null));
    const present = cmd(plugin, 'present-diagram'), help = cmd(plugin, 'which-view');
    expect(present.checkCallback(true)).toBe(false);
    app.workspace.getActiveViewOfType = vi.fn((cls: unknown) => (cls === FlowView ? null : note));
    el.querySelector('.fm-card')!.append(Object.assign(document.createElement('button'), { id: 'x' }));
    expect(present.checkCallback(true)).toBe(true);
    help.checkCallback(false);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    present.checkCallback(false);
    const flow = { present: vi.fn(), help: vi.fn() };
    app.workspace.getActiveViewOfType = vi.fn((cls: unknown) => (cls === FlowView ? flow : null));
    present.checkCallback(false); help.checkCallback(false);
    expect(flow.present).toHaveBeenCalledOnce();
    expect(flow.help).toHaveBeenCalledOnce();
    app.workspace.getActiveViewOfType = vi.fn((cls: unknown) => (cls === FlowView ? null : { file: { path: 'other.md' } }));
    expect(present.checkCallback(true)).toBe(false);
  });

  it('Edit block in note switches to Live Preview with the cursor in the block', async () => {
    const { plugin, app } = await load();
    const el = document.createElement('div'); document.body.append(el);
    const setState = vi.fn(async () => undefined);
    const ed = { setCursor: vi.fn(), focus: vi.fn() };
    app.workspace.getActiveViewOfType = vi.fn(() => ({ file: { path: 'n.md' }, getMode: () => 'preview', getState: () => ({ mode: 'preview' }), setState, editor: ed }));
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', { lineStart: 4, lineEnd: 6 }));
    el.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.click();
    const item = Array.from(el.querySelectorAll<HTMLButtonElement>('.fm-menu [role^="menuitem"]')).find((b) => b.textContent?.includes('Edit block in note'))!;
    item.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(setState).toHaveBeenCalledWith({ mode: 'source', source: false }, { history: false });
    expect(ed.setCursor).toHaveBeenCalledWith({ line: 5, ch: 0 });
  });
});

describe('editing in Source and Split', () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const cm = (root: ParentNode) => EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!)!;
  const type = (root: ParentNode, insert: string, at = 0) => cm(root).dispatch({ changes: { from: at, insert } });
  const blur = (root: ParentNode) => root.querySelector('.cm-content')!.dispatchEvent(new FocusEvent('blur'));
  const openSource = (el: HTMLElement) => (el.querySelector('[aria-label="Source"]') as HTMLButtonElement ?? Array.from(el.querySelectorAll<HTMLButtonElement>('.fm-seg')).find((b) => b.textContent?.includes('Source'))!).click();

  it('saves an embedded file as you type and keeps the editor open when the file changes', async () => {
    const { plugin, files, handlers } = await load({ 'a.flow': 'nodes: [{ id: a }]\n' });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('src: a.flow', el, ctxFor('n.md', { lineStart: 0, lineEnd: 2 }));
    openSource(el);
    expect(el.querySelector('.fm-source-badge')!.textContent).toContain('Editable');
    const editorEl = el.querySelector('.cm-editor');
    type(el, '# note\n');
    blur(el);
    await wait();
    expect(files['a.flow']).toBe('# note\nnodes: [{ id: a }]\n'); // the final newline is kept
    handlers.modify![0]!(plugin.app.vault.getAbstractFileByPath('a.flow'));
    await wait(450);
    expect(el.querySelector('.cm-editor')).toBe(editorEl); // not redrawn under the cursor
  });

  it('redraws other embeds of the same file, which did not write it', async () => {
    const { plugin, files, handlers } = await load({ 'a.flow': 'nodes: [{ id: a }]' });
    const first = document.createElement('div'), second = document.createElement('div');
    document.body.append(first, second);
    await plugin.processors.flowmotion('src: a.flow', first, ctxFor('n.md', null));
    await plugin.processors.flowmotion('src: a.flow', second, ctxFor('n.md', null));
    files['a.flow'] = 'nodes: [{ id: a }, { id: b }]';
    handlers.modify![0]!(plugin.app.vault.getAbstractFileByPath('a.flow'));
    await wait(450);
    expect(second.querySelectorAll('[data-node]').length).toBe(2);
  });

  it('writes an inline block back into its place in the note', async () => {
    const note = 'before\n```flowmotion\nnodes: [{ id: a }]\n```\nafter';
    const { plugin, files } = await load({ 'n.md': note });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', { lineStart: 1, lineEnd: 3 }));
    openSource(el);
    type(el, 'title: T\n');
    blur(el);
    await wait();
    expect(files['n.md']).toBe('before\n```flowmotion\ntitle: T\nnodes: [{ id: a }]\n```\nafter');
  });

  it('follows a block that moved, and refuses to overwrite one that changed elsewhere', async () => {
    const { plugin, files } = await load({ 'moved.md': 'new first line\n```flowmotion\nnodes: [{ id: a }]\n```' });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('moved.md', { lineStart: 0, lineEnd: 2 }));
    openSource(el);
    type(el, 'x: 1\n');
    blur(el);
    await wait();
    expect(files['moved.md']).toBe('new first line\n```flowmotion\nx: 1\nnodes: [{ id: a }]\n```');
    files['moved.md'] = '```flowmotion\nnodes: [{ id: changed }]\n```';
    type(el, 'y: 2\n');
    blur(el);
    await wait();
    expect(files['moved.md']).toBe('```flowmotion\nnodes: [{ id: changed }]\n```');
    expect(notices.join(' ')).toContain('Your edit was not saved');
  });

  it('saves what was still being typed when the reader leaves the note', async () => {
    const { plugin, files } = await load({ 'leave.md': '```flowmotion\nnodes: [{ id: a }]\n```' });
    const el = document.createElement('div'); document.body.append(el);
    const ctx = ctxFor('leave.md', { lineStart: 0, lineEnd: 2 });
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctx);
    openSource(el);
    type(el, '#typed\n');
    ctx.getSectionInfo = () => null as never; // Obsidian cannot place a block that has left the page
    ctx.children[0].onunload();
    await wait();
    expect(files['leave.md']).toBe('```flowmotion\n#typed\nnodes: [{ id: a }]\n```');
  });

  it('reports a failed save when the note or file is gone', async () => {
    const { plugin, tfiles } = await load({ 'a.flow': 'nodes: [{ id: a }]', 'gone.md': '```flowmotion\nnodes: [{ id: a }]\n```' });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('src: a.flow', el, ctxFor('gone.md', null));
    openSource(el);
    delete tfiles['a.flow'];
    type(el, '#\n'); blur(el); await wait();
    expect(notices.join(' ')).toContain('no longer in the vault');
    const inline = document.createElement('div'); document.body.append(inline);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', inline, ctxFor('gone.md', { lineStart: 0, lineEnd: 2 }));
    openSource(inline);
    delete tfiles['gone.md'];
    type(inline, '#\n'); blur(inline); await wait();
    expect(notices.join(' ')).toContain('The note is no longer in the vault');
  });

  it('writes typing into the file it was typed in before the tab moves to another', async () => {
    const { plugin } = await load();
    const view: any = plugin.views['flowmotion-flow']({ detach() {} });
    document.body.append(view.contentEl);
    const one = { path: 'one.flow', basename: 'one', name: 'one.flow' }, two = { path: 'two.flow', basename: 'two', name: 'two.flow' };
    view.file = one;
    view.setViewData('nodes: [{ id: a }]\n', true);
    await wait();
    view.setMode('source');
    type(view.contentEl, '#typed\n');
    let savedForOne = '';
    view.save = async () => { savedForOne = view.getViewData(); };
    await view.onUnloadFile(one);
    expect(savedForOne).toBe('#typed\nnodes: [{ id: a }]\n');
    view.clear();
    view.file = two;
    view.setViewData('nodes: [{ id: z }]\n', true);
    await wait();
    expect(view.getViewData()).toBe('nodes: [{ id: z }]\n');
  });

  it('keeps an inline block read-only when the note position is unknown', async () => {
    const { plugin } = await load();
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', null));
    openSource(el);
    expect(el.querySelector('.fm-source-badge')!.textContent).toContain('Read-only');
  });

  it('lets you fix a broken file from its error and redraws once it builds', async () => {
    const { plugin, files, handlers } = await load({ 'a.flow': 'nodes: [{ id: a, shape: zzz }]' });
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('src: a.flow', el, ctxFor('n.md', null));
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Show source') as HTMLButtonElement).click();
    expect(el.querySelector('.cm-editor')).not.toBeNull();
    const editorEl = el.querySelector('.cm-editor');
    cm(el).dispatch({ changes: { from: 0, to: cm(el).state.doc.length, insert: 'nodes: [{ id: a, shape: [' } });
    blur(el); await wait();
    handlers.modify![0]!(plugin.app.vault.getAbstractFileByPath('a.flow'));
    await wait(450);
    expect(el.querySelector('.cm-editor')).toBe(editorEl); // still broken: stay in the editor
    cm(el).dispatch({ changes: { from: 0, to: cm(el).state.doc.length, insert: 'nodes: [{ id: a }]' } });
    blur(el); await wait();
    handlers.modify![0]!(plugin.app.vault.getAbstractFileByPath('a.flow'));
    await wait(450);
    expect(files['a.flow']).toBe('nodes: [{ id: a }]');
    expect(el.querySelector('svg')).not.toBeNull();
  });

  it('reopens the editor after the redraw a note save causes', async () => {
    const note = '```flowmotion\nnodes: [{ id: a, shape: zzz }]\n```';
    const { plugin } = await load({ 'n.md': note });
    const info = { lineStart: 0, lineEnd: 2 };
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a, shape: zzz }]', el, ctxFor('n.md', info));
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Show source') as HTMLButtonElement).click();
    type(el, '# x\n'); blur(el); await wait();
    const again = document.createElement('div'); document.body.append(again);
    await plugin.processors.flowmotion('# x\nnodes: [{ id: a, shape: zzz }]', again, ctxFor('n.md', info));
    expect(again.querySelector('.cm-editor')).not.toBeNull();
  });

  it('restores the view of an inline block after its own save redraws it', async () => {
    const { plugin } = await load({ 'n.md': '```flowmotion\nnodes: [{ id: a }]\n```' });
    const info = { lineStart: 0, lineEnd: 2 };
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', info));
    openSource(el);
    type(el, '# x\n'); blur(el); await wait();
    const again = document.createElement('div'); document.body.append(again);
    await plugin.processors.flowmotion('# x\nnodes: [{ id: a }]', again, ctxFor('n.md', info));
    expect(again.querySelector('.cm-editor')).not.toBeNull();
  });

  it('edits a .flow tab and saves through Obsidian', async () => {
    const { plugin } = await load();
    const view: any = plugin.views['flowmotion-flow']({ detach() {} });
    view.file = mkFile('x.flow');
    view.setViewData('nodes: [{ id: a }]\n', true);
    await wait(60);
    view.setMode('source');
    expect(view.contentEl.querySelector('.fm-source-badge')!.textContent).toContain('Editable');
    type(view.contentEl, '# hi\n');
    blur(view.contentEl);
    expect(view.getViewData()).toBe('# hi\nnodes: [{ id: a }]\n');
    expect(view.saved).toBe(1);
    await view.onClose();
  });

  it('fixes a broken .flow tab from its error and redraws', async () => {
    const { plugin } = await load();
    const view: any = plugin.views['flowmotion-flow']({ detach() {} });
    view.file = mkFile('x.flow');
    view.setViewData('nodes: [{ id: a, shape: zzz }]', true);
    await wait(60);
    (Array.from(view.contentEl.querySelectorAll('button')).find((b: any) => b.textContent === 'Show source') as HTMLButtonElement).click();
    cm(view.contentEl).dispatch({ changes: { from: 0, to: cm(view.contentEl).state.doc.length, insert: 'nodes: [{ id: [' } });
    blur(view.contentEl); await wait(60);
    expect(view.contentEl.querySelector('.cm-editor')).not.toBeNull(); // still broken
    cm(view.contentEl).dispatch({ changes: { from: 0, to: cm(view.contentEl).state.doc.length, insert: 'nodes: [{ id: a }]' } });
    blur(view.contentEl); await wait(100);
    expect(view.contentEl.querySelector('svg')).not.toBeNull();
    expect(view.getViewData()).toBe('nodes: [{ id: a }]');
  });
});

describe('replace with downloaded file', () => {
  const OLD = 'nodes: [{ id: a }]';
  const NEW = 'nodes: [{ id: a }, { id: b }]';
  /** Pick `NEW` in the file chooser and return the dialog's confirm action. */
  async function open() {
    const h = await load({ 'd/x.flow': OLD });
    const target = h.tfiles['d/x.flow']!;
    Object.assign(target, { stat: { mtime: 1 } });
    const written: Record<string, string> = {};
    Object.assign(h.app.vault.adapter, { mkdir: vi.fn(async () => undefined), write: vi.fn(async (p: string, d: string) => { written[p] = d; }) });
    let confirm!: () => Promise<void>;
    const { Modal } = await import('obsidian');
    vi.spyOn(Modal.prototype, 'open').mockImplementation(function (this: any) { confirm = this.replace; });
    await h.plugin.prepareReplacement(target, { name: 'x.flow', lastModified: 0, text: async () => NEW });
    return { ...h, target: target as any, written, confirm };
  }

  it('keeps a copy of the old text in .trash and overwrites the same file', async () => {
    const { confirm, files, written, app, target } = await open();
    await confirm();
    expect(files['d/x.flow']).toBe(NEW);
    expect(app.vault.adapter.mkdir).toHaveBeenCalledWith('.trash');
    const [path, text] = Object.entries(written)[0]!;
    expect(path).toMatch(/^\.trash\/x \d+\.flow$/);
    expect(text).toBe(OLD);
    expect(app.vault.getAbstractFileByPath('d/x.flow')).toBe(target);
  });

  it('opens a file picker for .flow files', async () => {
    const { plugin } = await load({ 'x.flow': OLD });
    plugin.replaceDownloadedFile('x.flow');
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    expect(input.accept).toBe('.flow');
    input.dispatchEvent(new Event('cancel'));
    expect(input.isConnected).toBe(false);
  });

  it('refuses when the vault copy changed while the dialog was open', async () => {
    const { confirm, files, written, target } = await open();
    target.stat.mtime = 2; // Obsidian updates the same object in place
    await expect(confirm()).rejects.toThrow(/changed while the confirmation was open/);
    expect(files['d/x.flow']).toBe(OLD);
    expect(written).toEqual({});
  });
});

describe('a changed setting shows at once', () => {
  it('redraws open note blocks and .flow tabs', async () => {
    const { plugin, app } = await load();
    const el = document.createElement('div'); document.body.append(el);
    await plugin.processors.flowmotion('nodes: [{ id: a }]', el, ctxFor('n.md', null));
    const view: any = plugin.views['flowmotion-flow']({ detach() {} });
    view.file = mkFile('x.flow');
    view.setViewData('nodes: [{ id: a }]', true);
    await new Promise((r) => setTimeout(r, 60));
    document.body.append(view.contentEl);
    app.workspace.getLeavesOfType = () => [{ view }];
    expect(el.querySelector('.fm-larger')).toBeNull();
    plugin.settings.largerControls = true;
    await plugin.saveAndRedraw();
    await new Promise((r) => setTimeout(r, 60));
    expect(el.querySelector('.fm-larger')).not.toBeNull();
    expect(view.contentEl.querySelector('.fm-larger')).not.toBeNull();
    await view.onClose();
  });
});
