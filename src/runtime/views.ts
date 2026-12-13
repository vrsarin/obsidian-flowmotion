import type { Model } from '../render/model';
import { mountModel, type MountOptions, type Mounted, type PlayStatus } from './mount';
import { iconButton, iconSpan, keyHint, type ElementFactory, type IconFactory } from './dom';
import { popover, type MenuEntry, type MenuItem, type Popover } from './menu';
import { VIEW_LABEL, VIEW_MODES, type SwitcherStyle, type ViewMode } from './modes';

/** What the host's editor needs to start (the editor itself is CodeMirror 6 in Obsidian). */
export interface EditorInit {
  text: string;
  firstLine: number;
  errorLine?: number;
  /** Not YAML: skip YAML highlighting (Mermaid and PlantUML text). */
  plain?: boolean;
  cursor?: number;
  autofocus?: boolean;
  onChange: (text: string) => void;
  onBlur?: () => void;
}

export interface SourceEditor {
  focus(): void;
  cursor(): number;
  hasFocus(): boolean;
  destroy(): void;
}

export interface ViewOptions extends Omit<MountOptions, 'slots'> {
  /** The mode to start in (default View). */
  mode?: ViewMode;
  /** View switcher style in the card header (default: icons with names). */
  switcher?: SwitcherStyle;
  /** Called after the user or a command changes the mode; use it to remember the choice. */
  onMode?: (mode: ViewMode) => void;
  /** Header title. Defaults to the title written in the file, then the source label. */
  title?: string;
  /** File name shown as a link after the title (file embeds). Clicking it calls onRevealSource. */
  fileLabel?: string;
  /** Small mono badge after the title, e.g. the format of an inline block ("flowchart"). */
  badge?: string;
  /** Muted text after the title, e.g. "in this note · lines 9–16". */
  subtitle?: string;
  /** Name shown in the source header. */
  sourceLabel?: string;
  /** First line number shown in Source (inline blocks start partway down the note). Default 1. */
  firstLine?: number;
  /** Show the keys 1–4 and ? next to the switcher buttons. */
  keyHints?: boolean;
  /** 44 px targets instead of 32 px. */
  largerControls?: boolean;
  /** Show the "Right-click for views" chip when the switcher is off. Default true. */
  hint?: boolean;
  /** Called each time the menu opens, so the host can retire the hint after two uses. */
  onMenuUsed?: () => boolean | void;
  /** 1-based line inside the source to mark and scroll to (the line a validation error points at). */
  errorLine?: number;
  /** Shown in a .flow tab: the card fills the tab and the mode switch lives in Obsidian's view header. */
  inTab?: boolean;
  /**
   * Makes Source and Split editable. The host supplies the editor, saves the text, and (optionally)
   * rebuilds the model so the preview follows the edits. Without it the source is read-only.
   */
  createEditor?: (parent: HTMLElement, init: EditorInit) => SourceEditor;
  onSourceChange?: (text: string) => void | Promise<void>;
  rebuild?: (text: string) => Promise<Model>;
  /** Source is not YAML. */
  plainSource?: boolean;
  /** Where the editor cursor was before a redraw, and whether it had focus. */
  editState?: { cursor: number; focus: boolean };
  /** Called when the editor changes cursor or focus state at a save point, so the host can restore it after a redraw. */
  onEditState?: (s: { cursor: number; focus: boolean }) => void;
  /** Wait before saving and redrawing after typing stops (ms). Default 600. */
  editDelay?: number;
  /** Receives the text as it is now, including edits made in this card. */
  onCopySource?: (text: string) => void;
  onOpenEditor?: () => void;
  onRevealSource?: () => void;
  onCopyEmbed?: () => void;
  onCopyPath?: () => void;
  onReplaceFile?: () => void;
  /** Inline blocks: put the cursor in the block so it can be edited in the note. */
  onEditBlock?: () => void;
  /** Present mode changed (for hosts that track it). */
  onPresent?: (on: boolean) => void;
}

export interface ViewMounted {
  readonly mode: ViewMode;
  readonly currentTime: number;
  /** Switch mode and redraw. */
  show(mode: ViewMode): void;
  /** Full screen, one step at a time. */
  present(): void;
  /** The "Which view do I need?" dialog. */
  help(): void;
  /** Save anything still waiting for the typing pause. */
  flush(): void;
  destroy(): void;
}

/** Each view described by the task it helps with (Figma S13 and S14). */
interface Task { id: ViewMode | 'present' | 'editor'; icon: string; task: string; name: string; key: string; brief: string; detail: string }
const TASKS: Task[] = [
  { id: 'view', icon: 'eye', task: 'Watch how it works', name: 'View', key: '1', brief: 'Plays the steps one at a time', detail: 'Plays the steps one at a time. Arrow keys move between steps.' },
  { id: 'source', icon: 'code', task: 'Read or edit the text', name: 'Source', key: '2', brief: 'Edit the text', detail: 'The diagram file as text. Edit it here and the file saves as you type.' },
  { id: 'split', icon: 'columns', task: 'Match a box to its text', name: 'Split', key: '3', brief: 'Diagram and source side by side', detail: 'Edit the source and watch the diagram redraw, with the player under both.' },
  { id: 'present', icon: 'monitor', task: 'Show it to people', name: 'Present', key: '4', brief: 'Full screen, one step at a time', detail: 'Full screen. Esc brings you back to this step.' },
  { id: 'editor', icon: 'external-link', task: 'Use the full web editor…', name: 'Web editor', key: '5', brief: 'Opens your browser. When done, you download and replace this file.', detail: 'Optional. Source and Split already edit the text here. The web editor opens in your browser, and you download and replace the file after.' },
];
const MODE_ICON: Record<ViewMode, string> = { view: 'eye', source: 'code', split: 'columns' };
const taskFor = (m: ViewMode): Task => TASKS.find((t) => t.id === m)!;

/** Split starts with the source at 40% of the width. Dragging stays within these limits. */
const SPLIT_DEFAULT = 40, SPLIT_MIN = 20, SPLIT_MAX = 80, SPLIT_STEP = 5;

/** How an editable source pane reports back to its card. */
interface EditHooks { onChange(text: string): void; onBlur(): void; track(editor: SourceEditor): void; current(): string }

function sourcePane(create: ElementFactory, text: string, opts: ViewOptions, icon?: IconFactory, status?: string, hooks?: EditHooks): HTMLElement {
  const makeEditor = hooks && opts.onSourceChange ? opts.createEditor : undefined;
  const editable = !!makeEditor;
  const pane = create('section');
  pane.className = 'fm-source-pane';
  const header = create('div');
  header.className = 'fm-source-header';
  const name = create('span');
  name.className = 'fm-source-name';
  name.textContent = opts.sourceLabel ?? 'Source';
  const badge = create('span');
  badge.className = 'fm-source-badge';
  badge.append(iconSpan(create, editable ? 'pencil' : 'lock', icon));
  const badgeText = create('span');
  badgeText.textContent = editable ? 'Editable' : 'Read-only';
  badge.append(badgeText);
  badge.classList.toggle('is-editable', editable);
  badge.title = editable ? 'Changes save to the file as you type.' : 'This view is read-only.';
  const spacer = create('span');
  spacer.className = 'fm-spacer';
  header.append(name, badge);
  if (status) {
    const ok = create('span');
    ok.className = 'fm-source-status';
    ok.textContent = status;
    header.append(ok);
  }
  header.append(spacer);
  const copy = opts.onCopySource;
  if (copy) header.append(iconButton(create, 'Copy source', 'copy', () => copy(hooks?.current() ?? text), icon));
  if (opts.onOpenEditor) {
    const edit = create('button');
    edit.type = 'button';
    edit.className = 'fm-link-btn';
    edit.append(iconSpan(create, 'external-link', icon));
    const t = create('span');
    t.textContent = 'Edit in web editor';
    edit.append(t);
    edit.addEventListener('click', opts.onOpenEditor);
    header.append(edit);
  }
  pane.append(header);
  if (hooks && makeEditor) {
    const host = create('div');
    host.className = 'fm-source fm-source-editor';
    pane.append(host);
    hooks.track(makeEditor(host, {
      text: text.replace(/\n$/, ''),
      firstLine: opts.firstLine ?? 1,
      errorLine: opts.errorLine,
      plain: opts.plainSource,
      cursor: opts.editState?.cursor,
      autofocus: opts.editState?.focus,
      onChange: (t) => hooks.onChange(t),
      onBlur: () => hooks.onBlur(),
    }));
    return pane;
  }
  const pre = create('pre');
  pre.className = 'fm-source';
  pre.tabIndex = 0;
  pre.setAttribute('role', 'region');
  pre.setAttribute('aria-label', 'Source');
  // Line numbers come from a CSS counter, so copying the text never copies them.
  pre.style.setProperty('counter-reset', `fm-line ${Math.max(0, (opts.firstLine ?? 1) - 1)}`);
  const code = create('code');
  let n = 0;
  for (const line of text.replace(/\n$/, '').split('\n')) {
    const row = create('span');
    row.className = 'fm-line';
    if (++n === opts.errorLine) {
      row.classList.add('fm-line-error');
      row.setAttribute('aria-current', 'true');
    }
    row.textContent = `${line}\n`; // text only, never HTML
    code.append(row);
  }
  pre.append(code);
  pane.append(pre);
  return pane;
}

export interface SourceMounted {
  readonly card: HTMLElement;
  /** Cursor position and focus now; undefined when the source is read-only. */
  editState(): { cursor: number; focus: boolean } | undefined;
  /** Save anything still waiting for the typing pause. */
  flush(): void;
  /** Save, then remove the editor and the card. */
  destroy(): void;
}

/** Source-only card for a file that cannot be drawn (Figma S07): the source with the error line marked and in view. */
export function mountSource(container: HTMLElement, text: string, opts: ViewOptions & { onBack?: () => void } = {}): SourceMounted {
  const create: ElementFactory = opts.createEl ?? ((tag) => container.createEl(tag));
  const card = create('div');
  card.className = 'fm-card fm-source-only';
  let current = text;
  let timer: number | undefined;
  const win = container.ownerDocument.defaultView ?? window;
  let editor: SourceEditor | undefined;
  const save = () => {
    if (timer === undefined) return;
    win.clearTimeout(timer);
    timer = undefined;
    if (editor) opts.onEditState?.({ cursor: editor.cursor(), focus: editor.hasFocus() });
    void opts.onSourceChange?.(current);
  };
  const pane = sourcePane(create, text, opts, opts.icon, undefined, {
    onChange: (t) => { current = t; if (timer !== undefined) win.clearTimeout(timer); timer = win.setTimeout(save, opts.editDelay ?? 600); },
    onBlur: save,
    track: (e) => { editor = e; },
    current: () => current,
  });
  if (opts.onBack) {
    const back = create('button');
    back.type = 'button';
    back.className = 'fm-link-btn';
    back.textContent = 'Back to error';
    back.addEventListener('click', opts.onBack);
    pane.querySelector('.fm-source-header')!.append(back);
  }
  card.append(pane);
  container.appendChild(card);
  const row = pane.querySelector<HTMLElement>('.fm-line-error');
  const pre = pane.querySelector<HTMLElement>('.fm-source');
  if (row && pre) pre.scrollTop = Math.max(0, row.offsetTop - pre.clientHeight / 2);
  return {
    card,
    editState: () => (editor ? { cursor: editor.cursor(), focus: editor.hasFocus() } : undefined),
    flush: save,
    destroy() {
      save();
      editor?.destroy();
      editor = undefined;
      card.remove();
    },
  };
}

/** The "Which view do I need?" dialog (Figma S14): one tile per task, number keys choose, Esc closes. */
function helpDialog(create: ElementFactory, doc: Document, current: ViewMode, available: Set<Task['id']>, choose: (id: Task['id']) => void, icon?: IconFactory): () => void {
  const back = create('div');
  back.className = 'fm-dialog-backdrop';
  const dlg = create('div');
  dlg.className = 'fm-dialog';
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  dlg.setAttribute('aria-labelledby', 'fm-help-title');
  const head = create('div');
  head.className = 'fm-dialog-head';
  const titles = create('div');
  const h = create('h2');
  h.id = 'fm-help-title';
  h.textContent = 'Which view do I need?';
  const sub = create('p');
  sub.className = 'fm-muted';
  sub.textContent = `Pick what you want to do. Each choice opens it right away. You can edit the text in Source and Split${available.has('editor') ? '; the web editor is optional' : ''}.`;
  titles.append(h, sub);
  const returnTo = doc.activeElement as HTMLElement | null;
  const close = () => {
    back.remove();
    doc.removeEventListener('keydown', onKey, true);
    returnTo?.focus?.();
  };
  head.append(titles, iconButton(create, 'Close', 'x', close, icon));
  const list = create('div');
  list.className = 'fm-tiles';
  const tiles: HTMLButtonElement[] = [];
  for (const t of TASKS) {
    if (!available.has(t.id)) continue;
    const tile = create('button');
    tile.type = 'button';
    tile.className = 'fm-tile';
    if (t.id === current) tile.classList.add('is-current');
    const box = create('span');
    box.className = 'fm-tile-icon';
    box.append(iconSpan(create, t.icon, icon));
    const text = create('span');
    text.className = 'fm-tile-text';
    const line = create('span');
    line.className = 'fm-tile-task';
    line.textContent = t.task;
    const mode = create('span');
    mode.className = 'fm-tile-mode';
    mode.textContent = ` → ${t.name}`;
    line.append(mode);
    const detail = create('span');
    detail.className = 'fm-tile-detail';
    detail.textContent = t.detail;
    text.append(line, detail);
    tile.append(box, text);
    if (t.id === current) {
      const here = create('span');
      here.className = 'fm-here';
      here.textContent = 'You are here';
      tile.append(here);
    }
    tile.append(keyHint(create, t.key));
    tile.addEventListener('click', () => { close(); choose(t.id); });
    tile.dataset.key = t.key;
    tiles.push(tile);
    list.append(tile);
  }
  const foot = create('p');
  foot.className = 'fm-dialog-foot';
  foot.append(iconSpan(create, 'info', icon));
  const footText = create('span');
  footText.textContent = 'Find this again: right-click any diagram → Which one do I need?, or press ? on a diagram.';
  foot.append(footText);
  dlg.append(head, list, foot);
  back.append(dlg);
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const tile = tiles.find((t) => t.dataset.key === e.key);
    if (tile && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); tile.click(); return; }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = Array.from(dlg.querySelectorAll<HTMLElement>('button'));
      const i = f.indexOf(doc.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i + 1) % f.length;
      e.preventDefault();
      f[next]?.focus();
    }
  };
  doc.addEventListener('keydown', onKey, true);
  doc.body.append(back);
  (tiles.find((t) => t.classList.contains('is-current')) ?? tiles[0])?.focus();
  return close;
}

/**
 * A diagram card (Figma S01, S02, S11): a header with the title, the view switcher and actions; the stage;
 * the player bar; and at rest only a beat pill and a pin. View shows the diagram, Source the text, Split both.
 */
export function mountView(container: HTMLElement, startModel: Model, startSource: string, opts: ViewOptions = {}): ViewMounted {
  let model = startModel;
  let source = startSource;
  const create: ElementFactory = opts.createEl ?? ((tag) => container.createEl(tag));
  const icon = opts.icon;
  const doc = container.ownerDocument;
  const okStatus = () => `✓ ${opts.badge ?? 'diagram'} · ${model.layout.nodes.length} nodes · ${model.timeline.items.length} steps`;
  let status = okStatus();
  const card = create('div');
  card.className = 'fm-card';
  if (opts.inTab) card.classList.add('fm-in-tab');
  container.appendChild(card);

  // Header: title, switcher, actions.
  const header = create('div');
  header.className = 'fm-card-header';
  const heading = create('div');
  heading.className = 'fm-card-heading';
  heading.append(iconSpan(create, 'workflow', icon));
  const title = create('span');
  title.className = 'fm-card-title';
  title.textContent = opts.title ?? model.title ?? opts.sourceLabel ?? model.id;
  heading.append(title);
  if (opts.badge) {
    const b = create('span');
    b.className = 'fm-card-badge';
    b.textContent = opts.badge;
    heading.append(b);
  }
  if (opts.fileLabel) {
    const a = create('a');
    a.className = 'fm-card-file internal-link';
    a.textContent = opts.fileLabel;
    a.href = '#';
    a.title = opts.onRevealSource ? `Open ${opts.fileLabel}` : opts.fileLabel;
    a.addEventListener('click', (e) => { e.preventDefault(); opts.onRevealSource?.(); });
    heading.append(a);
  }
  if (opts.subtitle) {
    const s = create('span');
    s.className = 'fm-card-subtitle';
    s.append(iconSpan(create, 'file-text', icon));
    const t = create('span');
    t.textContent = opts.subtitle;
    s.append(t);
    heading.append(s);
  }
  const actions = create('div');
  actions.className = 'fm-card-actions';
  header.append(heading);

  const body = create('div');
  body.className = 'fm-card-body';
  const footer = create('div');
  footer.className = 'fm-card-footer';
  card.append(header, body, footer);

  let mode: ViewMode = opts.mode ?? 'view';
  let ratio = SPLIT_DEFAULT;
  let position = opts.initialTime ?? 0;
  let captions = opts.captions ?? true;
  let inner: Mounted | undefined;
  let closeHelp: (() => void) | undefined;
  let diagramHost: HTMLElement | undefined;

  // Editing (Source and Split): the host's editor, a debounced save, and a live redraw of the preview.
  const win = doc.defaultView ?? window;
  const editors = new Set<SourceEditor>();
  const editable = !!(opts.createEditor && opts.onSourceChange);
  let dirty = false;
  let editTimer: number | undefined;
  let rebuildId = 0;
  let destroyed = false;
  const setStatus = (text: string, bad = false) => {
    status = text;
    for (const el of Array.from(card.querySelectorAll('.fm-source-status'))) {
      el.textContent = text;
      el.classList.toggle('fm-source-bad', bad);
    }
  };
  const save = () => {
    if (editTimer !== undefined) { win.clearTimeout(editTimer); editTimer = undefined; }
    if (!dirty) return false;
    dirty = false;
    const ed = editors.values().next().value;
    if (ed) opts.onEditState?.({ cursor: ed.cursor(), focus: ed.hasFocus() });
    void opts.onSourceChange?.(source);
    return true;
  };
  const refresh = async () => {
    const mine = ++rebuildId;
    const text = source;
    if (!opts.rebuild) return;
    try {
      const next = await opts.rebuild(text);
      if (mine !== rebuildId || destroyed) return;
      model = next;
      setStatus(okStatus());
      if (diagramHost) {
        position = inner?.player.t ?? position;
        inner?.destroy();
        inner = undefined;
        diagramHost.replaceChildren();
        mountDiagram(diagramHost);
      }
    } catch (e) {
      if (mine !== rebuildId || destroyed) return;
      const first = ((e as Error).message ?? String(e)).split('\n')[0] ?? '';
      setStatus(`⚠ ${first.length > 90 ? `${first.slice(0, 89)}…` : first} Showing the last good diagram.`, true);
    }
  };
  const hooks: EditHooks | undefined = editable ? {
    onChange: (text) => {
      source = text;
      dirty = true;
      setStatus('Saving…');
      if (editTimer !== undefined) win.clearTimeout(editTimer);
      editTimer = win.setTimeout(() => { editTimer = undefined; save(); void refresh(); }, opts.editDelay ?? 600);
    },
    // Leaving the editor cancels the typing pause, so redraw here too.
    onBlur: () => { if (save()) void refresh(); },
    track: (e) => editors.add(e),
    current: () => source,
  } : undefined;

  // Present mode HUD (S10): title · scene · beat, and how to leave.
  const hud = create('div');
  hud.className = 'fm-hud';
  const hudText = create('span');
  const hudExit = create('span');
  hudExit.className = 'fm-hud-exit';
  hudExit.append(keyHint(create, 'Esc'));
  const exitText = create('span');
  exitText.textContent = ' to exit';
  hudExit.append(exitText);
  hud.append(hudText, hudExit);
  card.append(hud);
  const onStatus = (s: PlayStatus) => {
    hudText.textContent = [title.textContent, s.scene, `${opts.stepWord ?? 'Beat'} ${s.beat} of ${s.beats}`].filter(Boolean).join(' · ');
    opts.onStatus?.(s);
  };

  const mountDiagram = (into: HTMLElement) => {
    inner = mountModel(into, model, {
      ...opts, initialTime: position, captions, slots: { card, footer },
      onCaptions: (on) => { captions = on; opts.onCaptions?.(on); },
      onStatus,
    });
  };

  const buildSplit = () => {
    const split = create('div');
    split.className = 'fm-split';
    const right = create('div');
    right.className = 'fm-split-diagram';
    const divider = create('div');
    divider.className = 'fm-split-divider';
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    divider.setAttribute('aria-label', 'Resize source and diagram');
    divider.setAttribute('aria-valuemin', String(SPLIT_MIN));
    divider.setAttribute('aria-valuemax', String(SPLIT_MAX));
    split.append(sourcePane(create, source, opts, icon, status, hooks), divider, right);
    const setRatio = (next: number) => {
      ratio = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(next)));
      split.style.setProperty('--fm-split-left', `${ratio}%`);
      divider.setAttribute('aria-valuenow', String(ratio));
    };
    setRatio(ratio);
    let dragging = false;
    divider.addEventListener('pointerdown', (e) => {
      dragging = true;
      e.preventDefault();
      divider.setPointerCapture?.(e.pointerId);
    });
    divider.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const r = split.getBoundingClientRect();
      if (r.width) setRatio(((e.clientX - r.left) / r.width) * 100);
    });
    const stop = () => { dragging = false; };
    divider.addEventListener('pointerup', stop);
    divider.addEventListener('pointercancel', stop);
    divider.addEventListener('dblclick', () => setRatio(SPLIT_DEFAULT));
    divider.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') setRatio(ratio - SPLIT_STEP);
      else if (e.key === 'ArrowRight') setRatio(ratio + SPLIT_STEP);
      else if (e.key === 'Home') setRatio(SPLIT_MIN);
      else if (e.key === 'End') setRatio(SPLIT_MAX);
      else return;
      e.preventDefault();
    });
    return { split, right };
  };

  const render = () => {
    position = inner?.player.t ?? position;
    inner?.destroy();
    inner = undefined;
    const saved = save();
    for (const e of editors) e.destroy();
    editors.clear();
    diagramHost = undefined;
    body.replaceChildren();
    footer.replaceChildren();
    card.dataset.mode = mode;
    if (mode === 'source') {
      body.append(sourcePane(create, source, opts, icon, status, hooks));
      card.classList.remove('fm-has-player', 'fm-has-pin');
    } else if (mode === 'split') {
      const { split, right } = buildSplit();
      body.append(split);
      diagramHost = right;
      mountDiagram(right);
    } else {
      diagramHost = body;
      mountDiagram(body);
    }
    if (saved) void refresh(); // leaving Source right after typing: bring the diagram up to date
    // Auto-hide only applies to View: Source and Split keep the header and player visible.
    card.classList.toggle('fm-auto', (opts.controls ?? 'auto') === 'auto' && mode === 'view' && !opts.inTab);
    fitBtn.hidden = mode === 'source';
    syncSwitcher();
  };

  const show = (next: ViewMode) => {
    if (next === mode) return;
    mode = next;
    render();
    opts.onMode?.(next);
  };

  const present = () => {
    if (doc.fullscreenElement === card) { void doc.exitFullscreen(); return; }
    if (mode === 'source') show('view');
    if (!card.requestFullscreen) return;
    card.requestFullscreen().catch(() => undefined);
  };
  const onFullscreen = () => {
    const on = doc.fullscreenElement === card;
    card.classList.toggle('fm-present', on);
    presentBtn.setAttribute('aria-pressed', String(on));
    opts.onPresent?.(on);
    if (!on && inner) card.querySelector<HTMLElement>('.fm-wrap')?.focus();
  };
  doc.addEventListener('fullscreenchange', onFullscreen);

  const available = new Set<Task['id']>(['view', 'source', 'split', 'present']);
  if (opts.onOpenEditor) available.add('editor');
  const run = (id: Task['id']) => {
    if (id === 'present') present();
    else if (id === 'editor') opts.onOpenEditor?.();
    else show(id);
  };
  const help = () => {
    closeHelp?.();
    closeHelp = helpDialog(create, doc, mode, available, run, icon);
  };

  // Header switcher (S01 segmented control; S15 styles).
  const style: SwitcherStyle = opts.inTab ? 'off' : opts.switcher ?? 'names';
  const buttons = new Map<ViewMode, HTMLButtonElement>();
  let compactBtn: HTMLButtonElement | undefined;
  let compactMenu: Popover | undefined;
  let toolbar: HTMLElement | undefined;
  if (style === 'names' || style === 'icons') {
    const sw = create('div');
    toolbar = sw;
    sw.className = `fm-switcher fm-switch-${style}`;
    sw.setAttribute('role', 'toolbar');
    sw.setAttribute('aria-label', 'View');
    for (const m of VIEW_MODES) {
      const t = taskFor(m);
      const b = create('button');
      b.type = 'button';
      b.className = 'fm-seg';
      b.setAttribute('aria-label', VIEW_LABEL[m]);
      b.title = `${t.task}  ${t.key}`;
      b.append(iconSpan(create, MODE_ICON[m], icon));
      if (style === 'names') {
        const l = create('span');
        l.textContent = VIEW_LABEL[m];
        b.append(l);
      }
      if (opts.keyHints) b.append(keyHint(create, t.key));
      b.addEventListener('click', () => show(m));
      buttons.set(m, b);
      sw.append(b);
    }
    header.append(sw);
  } else if (style === 'compact') {
    const sw = create('div');
    sw.className = 'fm-switcher fm-switch-compact';
    compactBtn = create('button');
    compactBtn.type = 'button';
    compactBtn.className = 'fm-seg is-active';
    compactBtn.setAttribute('aria-haspopup', 'menu');
    compactBtn.addEventListener('click', () => {
      const r = card.getBoundingClientRect(), a = compactBtn!.getBoundingClientRect();
      compactMenu!.open(a.left - r.left, a.bottom - r.top + 4);
    });
    sw.append(compactBtn);
    header.append(sw);
    compactMenu = popover(create, card, () => VIEW_MODES.map((m) => ({ label: VIEW_LABEL[m], icon: MODE_ICON[m], key: taskFor(m).key, checked: m === mode, run: () => show(m) })), (open) => card.classList.toggle('fm-menu-open', open), icon);
  }
  const syncSwitcher = () => {
    for (const [m, b] of buttons) {
      b.setAttribute('aria-pressed', String(m === mode));
      b.classList.toggle('is-active', m === mode);
      b.tabIndex = toolbar ? (m === mode ? 0 : -1) : 0; // roving focus: one tab stop in the toolbar
    }
    if (compactBtn) {
      compactBtn.replaceChildren(iconSpan(create, MODE_ICON[mode], icon));
      const l = create('span');
      l.textContent = VIEW_LABEL[mode];
      compactBtn.append(l, iconSpan(create, 'chevron-down', icon));
      compactBtn.setAttribute('aria-label', `View: ${VIEW_LABEL[mode]}`);
    }
  };

  // Menu (S13): task first, then file actions.
  const entries = (): MenuEntry[] => {
    const list: MenuEntry[] = [{ heading: 'What do you want to do?' }];
    for (const t of TASKS) {
      if (!available.has(t.id)) continue;
      list.push({ label: t.task, hint: t.name, detail: t.brief, icon: t.icon, current: t.id === mode, key: t.id === 'present' ? t.key : undefined, run: () => run(t.id) });
    }
    list.push({ label: 'Which one do I need?', hint: 'Help', detail: 'Short guide, then do it', icon: 'help-circle', key: '?', run: help });
    list.push('separator');
    const more: MenuItem[] = [];
    if (opts.onEditBlock) more.push({ label: 'Edit block in note', icon: 'pencil', run: opts.onEditBlock });
    if (opts.onCopyPath) more.push({ label: 'Copy path of diagram file', icon: 'copy', run: opts.onCopyPath });
    const copy = opts.onCopySource;
    if (copy) more.push({ label: 'Copy source', icon: 'copy', run: () => copy(source) });
    if (opts.onCopyEmbed) more.push({ label: 'Copy embed', icon: 'link', run: opts.onCopyEmbed });
    if (opts.onRevealSource) more.push({ label: 'Reveal file', icon: 'folder-open', run: opts.onRevealSource });
    if (inner) {
      const m = inner;
      more.push({ label: 'Export animated SVG', icon: 'download', run: () => m.exportSvg() });
      more.push({ label: 'Export PNG', icon: 'image', run: () => m.exportPng() });
    }
    if (opts.onReplaceFile) more.push({ label: 'Replace with downloaded file…', icon: 'file-plus', run: opts.onReplaceFile });
    list.push(...more);
    return list;
  };
  let hintEl: HTMLElement | undefined;
  const menu = popover(create, card, entries, (open) => { card.classList.toggle('fm-menu-open', open); if (open && opts.onMenuUsed?.() === false) hintEl?.remove(); }, icon);
  const openMenuAt = (x: number, y: number) => menu.open(x, y);

  // Header actions: fit, present, web editor, more.
  const fitBtn = iconButton(create, 'Fit to card', 'scan', () => inner?.toggleFit(), icon);
  fitBtn.title = 'Fit to card / actual size';
  const presentBtn = iconButton(create, 'Present', 'maximize-2', present, icon);
  presentBtn.title = 'Present (4)';
  presentBtn.setAttribute('aria-pressed', 'false');
  actions.append(fitBtn);
  if (toolbar) {
    // S15: Present, then a divider, Web editor and Help sit in the switcher toolbar.
    presentBtn.classList.add('fm-seg', 'fm-seg-tool');
    if (opts.keyHints) presentBtn.append(keyHint(create, '4'));
    presentBtn.tabIndex = -1;
    toolbar.append(presentBtn);
    const div = create('span');
    div.className = 'fm-switcher-divider';
    div.setAttribute('role', 'separator');
    toolbar.append(div);
    if (opts.onOpenEditor) {
      const ed = iconButton(create, 'Open in web editor', 'external-link', opts.onOpenEditor, icon);
      ed.classList.add('fm-seg', 'fm-seg-tool');
      ed.title = 'Open in web editor';
      ed.tabIndex = -1;
      toolbar.append(ed);
    }
    const helpBtn = iconButton(create, 'Which view do I need?', 'help-circle', help, icon);
    helpBtn.classList.add('fm-seg', 'fm-seg-tool');
    helpBtn.title = 'Which view do I need?  ?';
    if (opts.keyHints) helpBtn.append(keyHint(create, '?'));
    helpBtn.tabIndex = -1;
    toolbar.append(helpBtn);
    const items = () => Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button'));
    toolbar.addEventListener('keydown', (e) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
      const list = items();
      const at = list.indexOf(doc.activeElement as HTMLButtonElement);
      if (at < 0) return;
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
      for (const b of list) b.tabIndex = b === list[to] ? 0 : -1;
      list[to]?.focus();
      e.preventDefault();
      e.stopPropagation();
    });
  } else {
    actions.append(presentBtn);
    if (opts.onOpenEditor && opts.fileLabel) {
      const ed = iconButton(create, 'Open in web editor', 'external-link', opts.onOpenEditor, icon);
      actions.append(ed);
    }
  }
  if (opts.largerControls) card.classList.add('fm-larger');
  const moreBtn = iconButton(create, 'More options', 'more-horizontal', () => {
    const r = card.getBoundingClientRect(), a = moreBtn.getBoundingClientRect();
    openMenuAt(a.right - r.left - 300, a.bottom - r.top + 4);
  }, icon);
  moreBtn.setAttribute('aria-haspopup', 'menu');
  actions.append(moreBtn);
  header.append(actions);

  // With the switcher off, a quiet hint says where the views went (S13).
  if (style === 'off' && !opts.inTab && opts.hint !== false) {
    const hint = create('button');
    hintEl = hint;
    hint.type = 'button';
    hint.className = 'fm-hint';
    hint.append(iconSpan(create, 'list-tree', icon));
    const t = create('span');
    t.textContent = 'Right-click for views';
    hint.append(t, keyHint(create, '?'));
    hint.addEventListener('click', help);
    card.append(hint);
  }

  // Keys on the card: 1–3 views, 4 or P present, ? help. Playback keys are handled by the diagram.
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (t?.closest?.('.fm-source')) return; // typing in the source editor never switches views
    if (t && menu.owns(t)) return;
    const pick = TASKS.find((x) => x.key === e.key && x.id !== 'editor');
    if (pick) run(pick.id);
    else if (e.key === 'p' || e.key === 'P') present();
    else if (e.key === '?') help();
    else return;
    e.preventDefault();
  };
  card.addEventListener('keydown', onKey);
  // Right-click, long-press, Shift+F10 and the Menu key all send a contextmenu event. Source text keeps the native menu.
  const onContext = (e: MouseEvent) => {
    if (menu.owns(e.target) || compactMenu?.owns(e.target)) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('.fm-source')) return;
    e.preventDefault();
    const r = card.getBoundingClientRect();
    if (e.clientX || e.clientY) openMenuAt(e.clientX - r.left, e.clientY - r.top);
    else openMenuAt(16, 16); // keyboard: open near the top-left corner
  };
  card.addEventListener('contextmenu', onContext);

  render();
  return {
    get mode() { return mode; },
    get currentTime() { return inner?.player.t ?? position; },
    show,
    present,
    help,
    flush: () => { save(); },
    destroy() {
      save();
      destroyed = true;
      for (const e of editors) e.destroy();
      editors.clear();
      closeHelp?.();
      doc.removeEventListener('fullscreenchange', onFullscreen);
      inner?.destroy();
      inner = undefined;
      menu.destroy();
      compactMenu?.destroy();
      card.remove();
    },
  };
}

