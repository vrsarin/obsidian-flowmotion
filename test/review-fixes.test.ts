// @vitest-environment happy-dom
// Regressions from the 2.0.0 release review: typed text must not be lost or overwritten, and what is shown,
// copied and exported must be current.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSystemAdapter, TFile } from 'obsidian';
import { EditorView } from '@codemirror/view';
import FlowMotionPlugin from '../src/obsidian/main';
import { buildModel } from '../src/model';
import * as svg from '../src/render/svg';
import { mountModel } from '../src/runtime/mount';
import { mountView, type EditorInit, type SourceEditor } from '../src/runtime/views';

const A = 'nodes: [{ id: a }]';
const B = 'nodes: [{ id: a }, { id: b }]';

const mkFile = (path: string) =>
  Object.assign(new TFile(), { path, name: path.split('/').pop()!, extension: path.split('.').pop()!, stat: { mtime: 1 } });

async function load(files: Record<string, string> = {}, adapter: object = {}) {
  const tfiles: Record<string, TFile> = {};
  for (const p of Object.keys(files)) tfiles[p] = mkFile(p);
  const app: any = {
    vault: {
      adapter: Object.assign(new FileSystemAdapter(), adapter),
      getAbstractFileByPath: (p: string) => tfiles[p] ?? null,
      cachedRead: async (f: TFile) => files[f.path],
      modify: vi.fn(async (f: TFile, v: string) => { files[f.path] = v; }),
      on: () => ({}),
    },
    workspace: { getActiveFile: () => null, getActiveViewOfType: () => null, on: () => ({}) },
  };
  const plugin: any = new FlowMotionPlugin(app, { id: 'flowmotion', version: '1', dir: 'p' } as never);
  plugin.saveData = vi.fn(async () => undefined);
  await plugin.onload();
  return { plugin, app, files };
}

async function flowView(data: string, path = 'f.flow') {
  const h = await load();
  const view: any = h.plugin.views['flowmotion-flow']({ detach() {} });
  view.file = mkFile(path);
  document.body.append(view.contentEl);
  view.setViewData(data, true);
  return { ...h, view, root: view.contentEl as HTMLElement };
}

async function embed(files: Record<string, string>) {
  const h = await load(files);
  const el = document.createElement('div');
  document.body.append(el);
  let child: any;
  await h.plugin.processors.flowmotion('src: a.flow', el, { sourcePath: 'n.md', getSectionInfo: () => null, addChild: (c: any) => { child = c; } });
  return { ...h, el, child };
}

const click = (root: ParentNode, name: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => b.textContent === name || b.getAttribute('aria-label') === name)!.click();
const cm = (root: ParentNode) => EditorView.findFromDOM(root.querySelector<HTMLElement>('.cm-editor')!)!;
const type = (root: ParentNode, text: string) => {
  const editor = cm(root);
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
};
const clipboard = () => {
  const writeText = vi.fn(async (_value: string) => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  return writeText;
};

beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('error card for an embedded file', () => {
  it('reads the file again on Back, so Show source never brings back old text', async () => {
    const { el, files } = await embed({ 'a.flow': 'nodes: [' });
    click(el, 'Show source');
    type(el, 'nodes: [ # half fixed');
    click(el, 'Back to error'); // before the typing pause: Back has to save first
    await vi.waitFor(() => expect(el.querySelector('.fm-error')).not.toBeNull());
    expect(files['a.flow']).toBe('nodes: [ # half fixed');
    click(el, 'Show source');
    expect(cm(el).state.doc.toString()).toBe('nodes: [ # half fixed');
  });

  it('copies the text as typed', async () => {
    const { el } = await embed({ 'a.flow': 'nodes: [' });
    const writeText = clipboard();
    click(el, 'Show source');
    type(el, 'nodes: [ # newer');
    click(el, 'Copy source');
    expect(writeText).toHaveBeenCalledWith('nodes: [ # newer');
  });

  it('copies the edited text from a drawn embed', async () => {
    const { el } = await embed({ 'a.flow': A });
    const writeText = clipboard();
    click(el, 'Source');
    type(el, B);
    click(el, 'Copy source');
    expect(writeText).toHaveBeenCalledWith(B);
  });
});

describe('.flow tab without a diagram', () => {
  it('keeps the last keystrokes when the tab moves on from the error editor', async () => {
    const { view, root } = await flowView('nodes: [');
    await vi.waitFor(() => expect(root.querySelector('.fm-error')).not.toBeNull());
    click(root, 'Show source');
    type(root, 'nodes: [ # typed');
    await view.onUnloadFile(view.file);
    expect(view.getViewData()).toBe('nodes: [ # typed');
    view.clear();
    expect(root.querySelector('.cm-editor')).toBeNull();
  });

  it('goes back to the card from the editor', async () => {
    const { root } = await flowView('nodes: [');
    await vi.waitFor(() => expect(root.querySelector('.fm-error')).not.toBeNull());
    click(root, 'Show source');
    click(root, 'Back to error');
    await vi.waitFor(() => expect(root.querySelector('.fm-error')).not.toBeNull());
  });

  it('gives an empty file an editor, and keeps it open once the text draws', async () => {
    const { view, root } = await flowView('');
    await vi.waitFor(() => expect(root.querySelector('.cm-editor')).not.toBeNull());
    expect(root.querySelector('.fm-flow-empty')).not.toBeNull();
    cm(root).focus();
    type(root, A);
    await vi.waitFor(() => expect(root.querySelector('.fm-card[data-mode="source"] .cm-editor')).not.toBeNull(), { timeout: 3000 });
    expect(view.getViewData()).toBe(A);
    expect(cm(root).state.doc.toString()).toBe(A);
  });
});

describe('drawing', () => {
  /** A read-only stand-in editor, so the test can leave it before the typing pause ends. */
  it('redraws Split when the editor loses focus before the typing pause', async () => {
    let init!: EditorInit;
    const createEditor = (_parent: HTMLElement, i: EditorInit): SourceEditor => {
      init = i;
      return { focus: () => {}, cursor: () => 0, hasFocus: () => false, destroy: () => {} };
    };
    const host = document.createElement('div');
    document.body.append(host);
    const mounted = mountView(host, await buildModel(A), A, { autoplay: false, mode: 'split', createEditor, onSourceChange: vi.fn(), rebuild: (t) => buildModel(t) });
    init.onChange(B);
    init.onBlur!();
    await vi.waitFor(() => expect(host.querySelectorAll('.fm-split-diagram [data-node]').length).toBe(2), { timeout: 400 });
    mounted.destroy();
  });

  it('exports the PNG at the current playback time', async () => {
    const model = await buildModel('nodes: [{ id: a }, { id: b }]\nflows: [{ id: f, from: a, to: b }]\nevents: [{ id: t, type: transfer, flow: f }]');
    const host = document.createElement('div');
    document.body.append(host);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const mounted = mountModel(host, model, { autoplay: false, theme: 'light' });
    mounted.player.seek(mounted.player.total);
    const render = vi.spyOn(svg, 'renderSvg');
    mounted.exportPng();
    expect(mounted.player.total).toBeGreaterThan(0);
    expect(render).toHaveBeenLastCalledWith(model, expect.objectContaining({ at: mounted.player.total }));
    mounted.destroy();
  });
});

describe('plugin', () => {
  it('removes the add-on folders older versions downloaded, and nothing else', async () => {
    const present = new Set(['p/drawio', 'p/monaco']);
    const rmdir = vi.fn(async (_path: string, _recursive: boolean) => undefined);
    await load({}, { exists: async (path: string) => present.has(path), rmdir });
    await vi.waitFor(() => expect(rmdir).toHaveBeenCalledTimes(2));
    expect(rmdir.mock.calls).toEqual([['p/drawio', true], ['p/monaco', true]]);
  });

  it('keeps the web editor off, and local, until it is turned on', async () => {
    const { plugin, el, app } = await embed({ 'a.flow': A });
    expect(plugin.settings).toMatchObject({ webEditor: false, webEditorUrl: 'http://localhost:8080' });
    const command = plugin.commands.find((c: any) => c.id === 'open-web-editor');
    app.workspace.getActiveFile = () => app.vault.getAbstractFileByPath('a.flow');
    expect(command.checkCallback(true)).toBe(false);
    expect(el.querySelector('[aria-label="Open in web editor"]')).toBeNull();
    plugin.settings.webEditor = true;
    expect(command.checkCallback(true)).toBe(true);
  });

  it('offers the web editor in a .flow tab once it is turned on', async () => {
    const { plugin, view, root } = await flowView('nodes: [');
    await vi.waitFor(() => expect(root.querySelector('.fm-error')).not.toBeNull());
    expect(root.textContent).not.toContain('web editor');
    plugin.settings.webEditor = true;
    await view.redraw();
    expect(root.textContent).toContain('Open in web editor');
  });

  it('opens the web editor without claiming pop-ups are blocked', async () => {
    const { plugin } = await load({ 'f.flow': A });
    const { notices } = await import('./stubs/obsidian');
    notices.length = 0;
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    Object.assign(plugin.settings, { webEditor: true, askBeforeOpening: false });
    plugin.openEditor('f.flow');
    expect(open).toHaveBeenCalledWith('http://localhost:8080/', '_blank', 'noopener,noreferrer');
    expect(notices).toEqual([]);
  });
});
