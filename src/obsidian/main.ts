import {
  Editor,
  MarkdownRenderChild,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  type SettingDefinitionItem,
  setIcon,
  TFile,
  type App,
  type MarkdownPostProcessorContext,
} from "obsidian";
import { parseEmbed, relativePath, resolveVaultPath } from "../core/embed";
import { DiagramError } from "../core/types";
import { replaceFence } from "../core/fence";
import { FLOW_TEMPLATE as STARTER } from "../core/template";
import { buildModel, type Model } from "../model";
import { chooseDiagramFile } from "./file-dialog";
import { FLOW_EXT, FLOW_TEMPLATE, FLOW_VIEW, FlowView, type FlowViewOptions } from "./flowview";
import { mountSource, mountView, type SourceMounted, type ViewMounted } from "../runtime/views";
import {
  isViewMode,
  resolveControls,
  VIEW_MODES,
  type ControlsSetting,
  type SwitcherStyle,
  type ViewMode,
} from "../runtime/modes";
import { MissingSourceError, renderError } from "./error-view";
import { isTextSource } from "../text/parse";
import { createCodeMirrorEditor } from "./cm-editor";

interface Settings {
  autoplay: boolean;
  speed: number;
  playbackControls: ControlsSetting;
  switcher: SwitcherStyle;
  /** Show the keys 1–4 and ? next to the switcher buttons. */
  keyHints: boolean;
  /** 44 px targets in the diagram header and player. */
  largerControls: boolean;
  /** The "Right-click for views" chip when the switcher is off. It retires itself after the menu has been used twice. */
  viewHint: boolean;
  /** Times the diagram menu has been opened (counts toward retiring the hint). */
  menuUses: number;
  /** Offer the separate web editor. Off until the user turns it on. */
  webEditor: boolean;
  /** Address of the web editor; opening it never sends diagram data. */
  webEditorUrl: string;
  askBeforeOpening: boolean;
  /** The view each `.flow` file was last shown in, by vault path. */
  viewByFile: Record<string, ViewMode>;
}
const CACHE_LIMIT = 50;
const DEFAULTS: Settings = {
  autoplay: false,
  speed: 1,
  playbackControls: "auto",
  switcher: "names",
  keyHints: false,
  largerControls: false,
  viewHint: true,
  menuUses: 0,
  webEditor: false,
  webEditorUrl: "http://localhost:8080",
  askBeforeOpening: true,
  viewByFile: {},
};

type DisplayKey = "autoplay" | "speed" | "playbackControls" | "switcher" | "keyHints" | "largerControls" | "webEditor";

/** Name of the source format, for the badge in the card header: the diagram keyword for text formats ("flowchart"). */
function formatName(text: string): string {
  if (isTextSource(text)) {
    const first = text.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("%%") && !l.startsWith("'") && !l.startsWith("@start"));
    return first?.split(/[\s:;{]/)[0] || "Text";
  }
  return text.trimStart().startsWith("{") ? "JSON" : "YAML";
}

/**
 * What an inline block was showing when Obsidian redrew it. Saving an edit rewrites the note, and Obsidian redraws the block,
 * so the new block picks up the view and cursor from here and typing carries on.
 */
const inlineState = new Map<string, { mode: ViewMode; edit?: { cursor: number; focus: boolean } }>();

/** Owns one diagram's runtime; Obsidian calls onunload when the note view is destroyed. */
class DiagramChild extends MarkdownRenderChild {
  private mounted?: ViewMounted;
  /** The editor opened from the error card. */
  private sourceOnly?: SourceMounted;
  /** The latest save, so a redraw reads what was just typed. */
  private saving: Promise<void> = Promise.resolve();
  private currentTime = 0;
  private timelineKey?: string;
  /** The view this block is in. Kept across redraws so an edit does not switch the view back. */
  private mode: ViewMode = "view";
  /** Vault path of the embedded file, when the block uses `src:`. */
  filePath?: string;
  /** The text this block last wrote to its file, so the file-change redraw can skip its own save. */
  private lastWritten?: string;
  private trailingNewline = false;
  /** An inline block's body as last read from or written to the note, and the line it starts on. Obsidian can no
   *  longer report the line once the reader has left the note, which is when the last keystrokes are saved. */
  private body: string;
  private lineStart?: number;
  /** Counts renders, so a slower one does not mount over a newer one (or after unload). */
  private seq = 0;
  constructor(
    el: HTMLElement,
    readonly source: string,
    readonly sourcePath: string,
    readonly blockEl: HTMLElement,
    readonly ctx: MarkdownPostProcessorContext,
    private readonly app: App,
    private readonly settings: Settings,
    private readonly cache: Map<string, Model>,
    private readonly registry: Set<DiagramChild>,
    private readonly openEditor: (path: string) => void,
    private readonly replaceFile: (path: string) => void,
    private readonly save: () => Promise<void> = async () => undefined,
  ) {
    super(el);
    this.body = source;
  }

  private started = false;
  /** Idempotent. Called by the processor directly because Obsidian's Slides view never fires onload. */
  async start() {
    if (this.started) return;
    this.started = true;
    this.registry.add(this);
    const restore = inlineState.get(this.stateKey() ?? "");
    if (restore) this.mode = restore.mode;
    await this.render();
  }

  /** Key for remembering an inline block across the redraw its own save causes. */
  private stateKey(): string | undefined {
    if (parseEmbed(this.source)) return undefined;
    const info = this.ctx.getSectionInfo(this.blockEl);
    return info ? `${this.sourcePath}\n${info.lineStart}` : undefined;
  }

  /** Save text typed in Source or Split: into the embedded file, or into this block of the note. */
  private async saveText(text: string) {
    try {
      if (this.filePath) {
        const file = this.app.vault.getAbstractFileByPath(this.filePath);
        if (!(file instanceof TFile)) throw new Error("The file is no longer in the vault.");
        const out = this.trailingNewline ? `${text}\n` : text;
        this.lastWritten = out;
        await this.app.vault.modify(file, out);
        return;
      }
      const note = this.app.vault.getAbstractFileByPath(this.sourcePath);
      if (!(note instanceof TFile)) throw new Error("The note is no longer in the vault. Your edit was not saved.");
      const hint = this.ctx.getSectionInfo(this.blockEl)?.lineStart ?? this.lineStart;
      await this.app.vault.process(note, (data) => {
        const next = replaceFence(data, this.body, text, hint);
        if (next === undefined) throw new Error("The note changed since this block was drawn. Your edit was not saved.");
        this.body = text;
        return next;
      });
    } catch (e) {
      new Notice(`FlowMotion: ${(e as Error).message}`);
    }
  }

  /** The block's options and the file's, merged. */
  private withView(model: Model, view?: import("../core/view").View) {
    const merged = { ...model.view, ...view }; // options in the block win over the file's
    return { model: { ...model, view: merged }, merged };
  }

  /** Re-read the embedded file and redraw (called when the file changes). */
  async reload() {
    if (this.lastWritten !== undefined && this.filePath) {
      const file = this.app.vault.getAbstractFileByPath(this.filePath);
      if (file instanceof TFile && (await this.app.vault.cachedRead(file)) === this.lastWritten) {
        // This block wrote the change itself, and the editor and preview already show it.
        if (!this.lastError) return;
        try { await buildModel(this.lastWritten); } catch { return; } // still broken: keep editing
      }
    }
    await this.redraw();
  }

  /** Draw again at the same position, for a changed file or setting. */
  async redraw() {
    this.currentTime = this.mounted?.currentTime ?? this.currentTime;
    this.closeViews();
    const mine = this.seq;
    await this.saving;
    if (mine !== this.seq) return; // unloaded, or a newer redraw took over
    await this.render();
  }

  /** Remove whatever is mounted. Each saves anything still being typed first. */
  private closeViews() {
    this.mounted?.destroy();
    this.mounted = undefined;
    this.sourceOnly?.destroy();
    this.sourceOnly = undefined;
  }

  private write(text: string): Promise<void> {
    this.saving = this.saveText(text);
    return this.saving;
  }

  private async readSource(): Promise<{
    text: string;
    view?: import("../core/view").View;
    from?: string;
  }> {
    this.filePath = undefined;
    const embed = parseEmbed(this.source);
    if (!embed) return { text: this.body };
    const dir = this.sourcePath.includes("/")
      ? this.sourcePath.slice(0, this.sourcePath.lastIndexOf("/"))
      : "";
    const path = resolveVaultPath(dir, embed.src);
    if (!path)
      throw new DiagramError([`src: "${embed.src}" points outside the vault`]);
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile))
      file =
        this.app.vault.getAbstractFileByPath(
          resolveVaultPath("", embed.src) ?? "",
        ) ?? null; // vault-root fallback
    if (!(file instanceof TFile)) throw new MissingSourceError(embed.src, path); // shown as written, with the path that was tried
    this.filePath = file.path;
    const text = await this.app.vault.cachedRead(file);
    this.trailingNewline = text.endsWith("\n");
    return {
      text,
      view: embed.view,
      from: file.path,
    };
  }

  private embedSnippet(): string {
    if (!this.filePath) return `\`\`\`flowmotion\n${this.body}\n\`\`\``;
    const noteDir = this.sourcePath.includes("/") ? this.sourcePath.slice(0, this.sourcePath.lastIndexOf("/")) : "";
    const rel = relativePath(noteDir, this.filePath);
    const value = /[\s:#"']/.test(rel) ? JSON.stringify(rel) : rel;
    return `\`\`\`flowmotion\nsrc: ${value}\n\`\`\``;
  }

  /** Rewrite this block's `src:` line to point at the file the user picks. Runs only on request. */
  private async chooseFile() {
    const info = this.ctx.getSectionInfo(this.blockEl),
      note = this.app.vault.getAbstractFileByPath(this.sourcePath);
    if (!info || !(note instanceof TFile)) {
      new Notice("FlowMotion: open the note in the editor to change the source.");
      return;
    }
    const dir = note.path.includes("/")
      ? note.path.slice(0, note.path.lastIndexOf("/"))
      : "";
    const choice = await chooseDiagramFile(this.app, dir);
    if (!choice || choice.kind !== "existing") return;
    const rel = relativePath(dir, choice.file.path);
    const value = /[\s:#"']/.test(rel) ? JSON.stringify(rel) : rel;
    try {
      await this.app.vault.process(note, (data) => {
        const lines = data.split("\n");
        if (!/^\s*(`{3,}|~{3,})flowmotion/.test(lines[info.lineStart] ?? ""))
          throw new Error("The note changed since this block was drawn.");
        const i = lines.findIndex(
          (l, n) => n > info.lineStart && n < info.lineEnd && /^\s*src\s*:/.test(l),
        );
        if (i < 0) throw new Error("This block has no src: line to change.");
        lines[i] = `src: ${value}`;
        return lines.join("\n");
      });
    } catch (e) {
      new Notice(`FlowMotion: ${(e as Error).message}`);
    }
  }

  /** Opens the web editor for this diagram; undefined (no button) while it is turned off. */
  private editorAction(from?: string): (() => void) | undefined {
    return this.settings.webEditor ? () => this.openEditor(from ?? this.sourcePath) : undefined;
  }

  /** Line offset for this block: embedded files are numbered from 1, inline blocks from their place in the note. */
  private lineOffset(): number {
    if (parseEmbed(this.source)) return 0;
    const info = this.ctx.getSectionInfo(this.blockEl);
    return info ? info.lineStart + 1 : 0;
  }

  private async render() {
    const mine = ++this.seq;
    let text = this.body;
    let from: string | undefined;
    try {
      let view: import("../core/view").View | undefined;
      ({ text, view, from } = await this.readSource());
      const model = await this.modelFor(text);
      if (mine !== this.seq) return;
      this.currentTime = this.mounted?.currentTime ?? this.currentTime;
      const nextTimelineKey = JSON.stringify({
        scenes: model.timeline.scenes?.length ?? 1,
        beats: model.timeline.items.map((item) => [item.id, item.type]),
      });
      if (this.timelineKey && this.timelineKey !== nextTimelineKey && this.currentTime > 0)
        new Notice("FlowMotion: the scene or beat list changed; playback restarted at beat 1.");
      if (this.timelineKey !== nextTimelineKey) this.currentTime = 0;
      this.timelineKey = nextTimelineKey;
      this.containerEl.empty();
      this.lastError = undefined;
      const info = this.ctx.getSectionInfo(this.blockEl);
      this.lineStart = info?.lineStart ?? this.lineStart;
      const inline = !parseEmbed(this.source);
      const { model: shown, merged } = this.withView(model, view);
      const a = model.animation;
      const key = this.stateKey();
      const editState = key ? inlineState.get(key)?.edit : undefined;
      if (key) inlineState.delete(key);
      const canEdit = this.filePath ? true : inline && !!info;
      this.mounted = mountView(
        this.containerEl,
        shown,
        text,
        {
          // block options (controlsPosition, mode, width, ...) override the file's
          createEl,
          theme: "obsidian",
          controls: resolveControls(merged.controls, this.settings.playbackControls),
          height: merged.height,
          autoplay: this.settings.autoplay && a.autoplay,
          speed: a.speed !== 1 ? a.speed : this.settings.speed,
          initialTime: this.currentTime,
          mode: this.mode,
          switcher: this.settings.switcher,
          onMode: (mode) => {
            this.mode = mode;
            const k = this.stateKey();
            if (k) inlineState.set(k, { mode });
          },
          createEditor: canEdit ? createCodeMirrorEditor : undefined,
          onSourceChange: canEdit ? (t) => this.write(t) : undefined,
          rebuild: canEdit ? async (t) => this.withView(await buildModel(t), view).model : undefined,
          plainSource: isTextSource(text),
          editState,
          onEditState: (s) => {
            const k = this.stateKey();
            if (k) inlineState.set(k, { mode: this.mode, edit: s });
          },
          onCopySource: (t) => void copyText(t),
          onOpenEditor: this.editorAction(from),
          onRevealSource: from ? () => void this.app.workspace.openLinkText(from!, this.sourcePath) : undefined,
          onReplaceFile: this.filePath ? () => this.replaceFile(this.filePath!) : undefined,
          onCopyEmbed: () => void copyText(this.embedSnippet()),
          sourceLabel: from ? from.split("/").pop() : "Inline block",
          icon: setIcon,
          title: inline ? "Inline diagram" : model.title ?? from?.split("/").pop()?.replace(/\.flow$/, ""),
          badge: inline ? formatName(text) : undefined,
          subtitle: inline && info ? `in this note · lines ${info.lineStart + 1}–${info.lineEnd + 1}` : undefined,
          fileLabel: from ? from.split("/").pop() : undefined,
          firstLine: inline && info ? info.lineStart + 2 : 1,
          onEditBlock: inline && info ? () => void this.editBlock(info.lineStart + 1) : undefined,
          stepWord: inline ? "Step" : "Beat",
          keyHints: this.settings.keyHints,
          largerControls: this.settings.largerControls,
          hint: this.settings.viewHint,
          onMenuUsed: () => this.menuUsed(),
          pinKey: `${this.sourcePath}\n${from ?? this.source}`,
          onCopyPath: this.filePath ? () => void copyText(this.filePath!) : undefined,
        },
      );
    } catch (e) {
      if (mine !== this.seq) return;
      this.showError(e, text, from);
    }
  }
  /** Count a menu use. After two, the right-click hint retires (Settings can bring it back). Returns whether to keep showing it. */
  private menuUsed(): boolean {
    if (!this.settings.viewHint) return false;
    this.settings.menuUses += 1;
    if (this.settings.menuUses >= 2) this.settings.viewHint = false;
    void this.save();
    return this.settings.viewHint;
  }
  present() { this.mounted?.present(); }
  help() { this.mounted?.help(); }
  /** True when this diagram holds focus or is on screen, so a palette command knows which one to act on. */
  isNearFocus(): boolean {
    const doc = this.containerEl.ownerDocument;
    if (this.containerEl.contains(doc.activeElement)) return true;
    const r = this.containerEl.getBoundingClientRect();
    return r.bottom > 0 && r.top < (doc.defaultView?.innerHeight ?? 0);
  }
  private lastError?: string;
  /** Draw the error card. "Show source" swaps the card for the source with the error line marked; "Back to error" returns. */
  private showError(e: unknown, text: string, from?: string) {
    this.lineStart = this.ctx.getSectionInfo(this.blockEl)?.lineStart ?? this.lineStart;
    this.containerEl.empty();
    const key = String((e as Error)?.message ?? e);
    const announce = key !== this.lastError; // a re-render of the same error is not announced again
    this.lastError = key;
    const missing = e instanceof MissingSourceError;
    const editable = !missing && (!!this.filePath || !parseEmbed(this.source));
    const showSource = (line?: number, editState?: { cursor: number; focus: boolean }) => {
      this.containerEl.empty();
      this.sourceOnly = mountSource(this.containerEl, text, {
        createEl,
        icon: setIcon,
        sourceLabel: from ? from.split("/").pop() : "Inline block",
        firstLine: this.lineOffset() + 1,
        errorLine: line,
        plainSource: isTextSource(text),
        createEditor: editable ? createCodeMirrorEditor : undefined,
        onSourceChange: editable ? (t) => this.write(t) : undefined,
        editState,
        onEditState: (s) => {
          const k = this.stateKey();
          if (k) inlineState.set(k, { mode: this.mode, edit: s });
        },
        onCopySource: (t) => void copyText(t),
        onOpenEditor: this.editorAction(from),
        // The text and the problem may both have changed since the card was drawn: read them again.
        onBack: () => {
          this.closeViews();
          const k = this.stateKey();
          if (k) inlineState.delete(k);
          void this.redraw();
        },
      });
    };
    const stateK = this.stateKey();
    const resume = stateK ? inlineState.get(stateK)?.edit : undefined;
    if (stateK && resume) inlineState.delete(stateK);
    if (resume && editable) return showSource(undefined, resume); // the redraw after a save: keep the editor open
    renderError(this.containerEl, e, {
      file: from,
      source: missing ? undefined : text,
      lineOffset: this.lineOffset(),
      announce,
      onChoose: missing ? () => void this.chooseFile() : undefined,
      onOpenEditor: this.editorAction(from),
      onShowSource: (line) => showSource(line),
      icon: setIcon,
    });
  }
  /** Put the cursor on the block's first line in the editor, switching Reading view to editing first. */
  private async editBlock(line: number) {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || view.file?.path !== this.sourcePath) return;
    if (view.getMode() === "preview") await view.setState({ ...view.getState(), mode: "source", source: false }, { history: false }); // Live Preview, not plain source
    view.editor.setCursor({ line, ch: 0 });
    view.editor.focus();
  }
  private async modelFor(text: string): Promise<Model> {
    const cached = this.cache.get(text);
    if (cached) return cached;
    const model = await buildModel(text);
    // Every saved edit is a new entry, so drop the oldest instead of growing for the whole session.
    if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(text, model);
    return model;
  }
  onload() {
    void this.start();
  }
  onunload() {
    this.seq++;
    this.registry.delete(this);
    this.closeViews();
  }
}

function openWebEditor(address: string) {
  let url: URL;
  try {
    url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an http or https address.');
  } catch (e) {
    new Notice(`FlowMotion: invalid web editor address. ${(e as Error).message}`);
    return;
  }
  // Deliberately pass only the address. Flow content stays in the vault until the user opens it in the editor.
  // Obsidian hands this to the system browser and returns nothing, so the result says nothing about success.
  window.open(url.href, '_blank', 'noopener,noreferrer');
}

class EditorHandoffModal extends Modal {
  constructor(
    app: App,
    private readonly filePath: string,
    private readonly address: string,
    private readonly shouldAsk: boolean,
    private readonly askAgain: (ask: boolean) => void,
    private readonly launched: () => void,
  ) { super(app); }

  onOpen() {
    this.titleEl.setText("Edit in the web editor");
    const c = this.contentEl;
    c.empty();
    c.createEl("p", { text: "Your diagram stays in the vault. The editor opens without diagram content; choose the file there, edit it, download it, then use Replace with downloaded file… here." });
    c.createEl("code", { text: this.filePath });
    new Setting(c).setName("Copy path").addButton((b) => b.setButtonText("Copy").onClick(() => void copyText(this.filePath)));
    new Setting(c).setName("Open file in Obsidian").setDesc("Keep the vault copy easy to find while you work in the browser.").addButton((b) => b.setButtonText("Open file").onClick(() => {
      void this.app.workspace.openLinkText(this.filePath, this.filePath);
    }));
    new Setting(c).setName("Ask before opening").addToggle((t) => t.setValue(this.shouldAsk).onChange((v) => this.askAgain(v)));
    let launchButton: HTMLButtonElement | undefined;
    new Setting(c).addButton((b) => {
      launchButton = b.buttonEl;
      b.setButtonText("Open editor").setCta().onClick(() => {
      this.close();
      this.launched();
      openWebEditor(this.address);
      });
    }).addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
    window.requestAnimationFrame(() => launchButton?.focus());
  }

  onClose() { this.contentEl.empty(); }
}

class ReplaceDownloadedModal extends Modal {
  constructor(
    app: App,
    private readonly target: TFile,
    private readonly downloaded: File,
    private readonly content: string,
    private readonly summary: string,
    private readonly vaultChanged: boolean,
    private readonly replace: () => Promise<void>,
  ) { super(app); }

  onOpen() {
    this.titleEl.setText(`Replace ${this.target.name}?`);
    const c = this.contentEl;
    c.empty();
    c.createEl("p", { text: "The downloaded file will overwrite the copy in your vault. A copy of the previous version is kept in the vault's .trash folder." });
    const grid = c.createDiv({ cls: "fm-replace-summary" });
    grid.createDiv({ text: `VAULT COPY · ${this.target.path}` });
    grid.createDiv({ text: `Vault copy modified · ${new Date(this.target.stat.mtime).toLocaleString()}` });
    grid.createDiv({ text: `DOWNLOADED · ${this.downloaded.name}` });
    grid.createDiv({ text: `Downloaded modified · ${new Date(this.downloaded.lastModified).toLocaleString()}` });
    grid.createDiv({ text: `Valid FlowMotion file · ${this.summary}` });
    if (this.vaultChanged)
      c.createDiv({ cls: "fm-replace-warning", text: "The vault copy changed after the editor was opened. Review the latest version before replacing it." });
    const preview = c.createEl("details");
    preview.createEl("summary", { text: "Preview downloaded file" });
    preview.createEl("pre", { text: this.content });
    let cancelButton: HTMLButtonElement | undefined;
    const actions = new Setting(c);
    actions.addButton((b) => {
      cancelButton = b.buttonEl;
      b.setButtonText("Cancel").onClick(() => this.close());
    });
    actions.addButton((b) => {
      b.buttonEl.classList.add("mod-warning");
      b.setButtonText("Replace vault copy").onClick(async () => {
      b.setDisabled(true);
      try { await this.replace(); this.close(); }
      catch (e) { b.setDisabled(false); new Notice(`FlowMotion: replacement failed. ${(e as Error).message}`); }
      });
    });
    window.requestAnimationFrame(() => cancelButton?.focus());
  }

  onClose() { this.contentEl.empty(); }
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    new Notice('FlowMotion: copied to clipboard.');
  } catch {
    new Notice('FlowMotion: clipboard access is unavailable.');
  }
}

export default class FlowMotionPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS };
  private readonly cache = new Map<string, Model>();
  private readonly children = new Set<DiagramChild>();
  private readonly editorOpenedAt = new Map<string, number>();

  async onload() {
    const saved = (await this.loadData()) as Partial<Settings> | null;
    // Copy the nested map so changes never reach DEFAULTS.
    this.settings = { ...DEFAULTS, ...saved, viewByFile: { ...saved?.viewByFile } };
    void this.removeOldAddons();
    this.registerMarkdownCodeBlockProcessor("flowmotion", (source, el, ctx) => {
      const host = el.createDiv({ cls: "fm-host" });
      const child = new DiagramChild(
        host,
        source,
        ctx.sourcePath,
        el,
        ctx,
        this.app,
        this.settings,
        this.cache,
        this.children,
        (path) => this.openEditor(path),
        (path) => this.replaceDownloadedFile(path),
        () => this.save(),
      );
      ctx.addChild(child);
      return child.start(); // Slides (Reveal) never loads its children, so mount now
    });
    // Redraw every embed of a file when that file is edited (debounced; saves often fire in bursts).
    const timers = new Map<string, number>();
    const refreshEmbeds = (f: unknown) => {
        if (
          !(f instanceof TFile) ||
          ![...this.children].some((c) => c.filePath === f.path)
        )
          return;
        window.clearTimeout(timers.get(f.path));
        timers.set(
          f.path,
          window.setTimeout(() => {
            for (const c of this.children)
              if (c.filePath === f.path) void c.reload();
          }, 300),
        );
    };
    this.registerEvent(this.app.vault.on("modify", refreshEmbeds));
    this.registerEvent(this.app.vault.on("create", refreshEmbeds));
    this.registerView(
      FLOW_VIEW,
      (leaf) =>
        new FlowView(leaf, this.flowViewOptions({
          viewFor: (path) => {
            const saved = this.settings.viewByFile[path];
            return isViewMode(saved) ? saved : "view";
          },
          rememberView: (path, mode) => {
            this.settings.viewByFile = { ...this.settings.viewByFile, [path]: mode };
            void this.save();
          },
          copySource: (text) => void copyText(text),
          openEditor: (path) => this.openEditor(path),
          revealFile: (path) => void this.app.workspace.openLinkText(path, path),
          sourceLabel: (path) => path.split("/").at(-1) ?? path,
          replaceFile: (path) => void this.replaceDownloadedFile(path),
        })),
    );
    this.registerExtensions([FLOW_EXT], FLOW_VIEW);
    // One palette command per view; they act on the .flow file in front.
    const viewNames: Record<ViewMode, string> = {
      view: "Show diagram",
      source: "Show source",
      split: "Show split view",
    };
    for (const mode of VIEW_MODES) {
      this.addCommand({
        id: `show-${mode}`,
        name: viewNames[mode],
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(FlowView);
          if (!view) return false;
          if (!checking) view.setMode(mode);
          return true;
        },
      });
    }
    // Present and help work on the open .flow file, or on the diagram in the current note that has focus or is on screen.
    const target = (): { present(): void; help(): void } | undefined => {
      const flow = this.app.workspace.getActiveViewOfType(FlowView);
      if (flow) return flow;
      const note = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!note) return undefined;
      const mine = [...this.children].filter((c) => c.sourcePath === note.file?.path && c.blockEl.isConnected);
      return mine.find((c) => c.isNearFocus()) ?? mine[0];
    };
    for (const [id, name, run] of [
      ["present-diagram", "Present diagram", (t: { present(): void }) => t.present()],
      ["which-view", "Which view do I need?", (t: { help(): void }) => t.help()],
    ] as const)
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const t = target();
          if (!t) return false;
          if (!checking) (run as (x: typeof t) => void)(t);
          return true;
        },
      });
    // Right-click in a note: insert a ready-to-edit diagram block at the cursor.
    this.addCommand({
      id: "insert-diagram",
      name: "Insert diagram (inline)",
      editorCallback: (editor) => this.insertDiagram(editor),
    });
    this.addCommand({
      id: "insert-diagram-file",
      name: "Insert diagram (.flow file)",
      editorCallback: (editor, view) =>
        void this.insertDiagramFile(editor, view.file),
    });
    this.addCommand({
      id: "replace-downloaded-file",
      name: "Replace with downloaded file…",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile) || file.extension !== FLOW_EXT) return false;
        if (!checking) this.replaceDownloadedFile(file.path);
        return true;
      },
    });
    this.addCommand({
      id: "open-web-editor",
      name: "Open web editor",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!this.settings.webEditor || !(file instanceof TFile) || file.extension !== FLOW_EXT) return false;
        if (!checking) this.openEditor(file.path);
        return true;
      },
    });
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        const opts: [string, string, () => void][] = [
          ["Inline diagram", "code", () => this.insertDiagram(editor)],
          [
            "Diagram file (.flow)…",
            "file-symlink",
            () => void this.insertDiagramFile(editor, view.file),
          ],
        ];
        menu.addItem((i) => {
          i.setTitle("Add FlowMotion diagram")
            .setIcon("workflow")
            .setSection("selection-link");
          const sub = (
            i as unknown as { setSubmenu?: () => Menu }
          ).setSubmenu?.(); // undocumented; flat items if absent
          if (sub)
            for (const [t, icon, run] of opts)
              sub.addItem((j) => j.setTitle(t).setIcon(icon).onClick(run));
          else {
            i.setTitle(
              `Add FlowMotion diagram: ${opts[0]![0].toLowerCase()}`,
            ).onClick(opts[0]![2]);
            menu.addItem((j) =>
              j
                .setTitle(
                  `Add FlowMotion diagram: ${opts[1]![0].toLowerCase()}`,
                )
                .setIcon(opts[1]![1])
                .setSection("selection-link")
                .onClick(opts[1]![2]),
            );
          }
        });
      }),
    );
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, f) => {
        if (f instanceof TFile && f.extension === FLOW_EXT)
          menu.addItem((i) => i.setTitle("Replace with downloaded file…").setIcon("replace").onClick(() => this.replaceDownloadedFile(f.path)));
        if (
          f instanceof TFile &&
          ["yaml", "yml", "json"].includes(f.extension)
        )
          menu.addItem((i) =>
            i
              .setTitle("Convert to FlowMotion diagram (.flow)")
              .setIcon("workflow")
              .onClick(async () => {
                try {
                  await this.app.fileManager.renameFile(f, f.path.replace(/\.[^./]+$/, ".flow"));
                } catch (e) {
                  new Notice(`FlowMotion: could not convert ${f.name}. ${(e as Error).message}`);
                }
              }),
          );
      }),
    );
    this.addSettingTab(new FlowMotionSettings(this.app, this));
  }
  onunload() {
    this.cache.clear();
  }

  /** Versions before 2.0 downloaded editor add-ons into the plugin folder. Nothing uses them now. */
  private async removeOldAddons() {
    for (const name of ["drawio", "monaco", "drawio.installing", "monaco.installing"]) {
      try {
        const path = `${this.manifest.dir}/${name}`;
        if (this.manifest.dir && (await this.app.vault.adapter.exists(path)))
          await this.app.vault.adapter.rmdir(path, true);
      } catch (e) {
        console.error(`FlowMotion: could not remove the old ${name} add-on`, e);
      }
    }
  }

  /** The display settings are getters, so a `.flow` tab reads the current value each time it draws. */
  private flowViewOptions(actions: Omit<FlowViewOptions, DisplayKey>): FlowViewOptions {
    const live = () => this.settings;
    return {
      ...actions,
      get autoplay() { return live().autoplay; },
      get speed() { return live().speed; },
      get playbackControls() { return live().playbackControls; },
      get switcher() { return live().switcher; },
      get keyHints() { return live().keyHints; },
      get largerControls() { return live().largerControls; },
      get webEditor() { return live().webEditor; },
    };
  }

  private openEditor(path: string) {
    const markLaunched = () => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) this.editorOpenedAt.set(path, file.stat.mtime);
    };
    if (!this.settings.askBeforeOpening) {
      markLaunched();
      return openWebEditor(this.settings.webEditorUrl);
    }
    new EditorHandoffModal(
      this.app,
      path,
      this.settings.webEditorUrl,
      this.settings.askBeforeOpening,
      (ask) => {
        this.settings.askBeforeOpening = ask;
        void this.save();
      },
      markLaunched,
    ).open();
  }

  private replaceDownloadedFile(path: string) {
    const target = this.app.vault.getAbstractFileByPath(path);
    if (!(target instanceof TFile) || target.extension !== FLOW_EXT) {
      new Notice("FlowMotion: open a .flow file before replacing it.");
      return;
    }
    // On the body: Node.createEl appends, and the document itself takes no second element.
    const input = activeDocument.body.createEl("input");
    input.type = "file";
    input.accept = ".flow";
    input.hidden = true;
    input.addEventListener("change", () => {
      const downloaded = input.files?.[0];
      if (downloaded) void this.prepareReplacement(target, downloaded);
      input.remove();
    }, { once: true });
    input.addEventListener("cancel", () => input.remove(), { once: true });
    input.click();
  }

  private async prepareReplacement(target: TFile, downloaded: File) {
    let content: string;
    let model: Model;
    try {
      content = await downloaded.text();
      model = await buildModel(content);
    } catch (e) {
      new Notice(`FlowMotion: the downloaded file is not valid. ${(e as Error).message}`);
      return;
    }
    const scenes = model.timeline.scenes?.length ?? 1;
    const beats = Math.max(0, model.timeline.boundaries.length - 1);
    const summary = `${scenes} scene${scenes === 1 ? "" : "s"} · ${beats} beats · ${model.layout.nodes.length} elements`;
    const openedAt = this.editorOpenedAt.get(target.path);
    const changedSinceOpen = openedAt !== undefined && target.stat.mtime !== openedAt;
    // Obsidian updates `stat` on the same TFile object, so keep the value the dialog was opened with.
    const reviewed = target.stat.mtime;
    new ReplaceDownloadedModal(
      this.app,
      target,
      downloaded,
      content,
      summary,
      changedSinceOpen,
      async () => {
        const latest = this.app.vault.getAbstractFileByPath(target.path);
        if (!(latest instanceof TFile) || latest.stat.mtime !== reviewed)
          throw new Error("The vault copy changed while the confirmation was open. Start the replacement again to review it.");
        const previous = await this.app.vault.read(latest);
        // Copy first, then overwrite in place: the file stays open, and the old text survives any deletion setting.
        const backup = await this.backUp(latest, previous);
        await this.app.vault.modify(latest, content);
        this.refreshFlowView(target.path, content);
        const fragment = activeDocument.createDocumentFragment();
        this.editorOpenedAt.delete(target.path);
        fragment.append(activeDocument.createTextNode(`Replaced ${target.name}. Previous version saved as ${backup}. `));
        const undo = createEl("button");
        undo.textContent = "Undo";
        fragment.append(undo);
        const notice = new Notice(fragment, 8000);
        undo.addEventListener("click", () => { void (async () => {
          const current = this.app.vault.getAbstractFileByPath(target.path);
          if (current instanceof TFile) await this.app.vault.modify(current, previous);
          else {
            const restored = await this.app.vault.create(target.path, previous);
            await this.app.vault.modify(restored, previous);
          }
          this.refreshFlowView(target.path, previous);
          notice.hide();
          new Notice(`Restored ${target.name}.`);
        })(); }, { once: true });
      },
    ).open();
  }

  /** Write `text` to a new file in the vault's .trash folder and return its path. */
  private async backUp(file: TFile, text: string): Promise<string> {
    const { adapter } = this.app.vault;
    if (!(await adapter.exists(".trash"))) await adapter.mkdir(".trash");
    const path = `.trash/${file.name.replace(/\.flow$/, "")} ${Date.now()}.flow`;
    await adapter.write(path, text);
    return path;
  }

  /** Redraw every open diagram, so a changed setting shows at once. */
  private redrawAll() {
    for (const child of this.children) void child.redraw();
    for (const leaf of this.app.workspace.getLeavesOfType(FLOW_VIEW))
      if (leaf.view instanceof FlowView) void leaf.view.redraw();
  }

  private refreshFlowView(path: string, content: string) {
    const view = this.app.workspace.getActiveViewOfType(FlowView);
    if (view?.file?.path === path) view.setViewData(content, false);
  }

  insertDiagram(editor: Editor) {
    this.insertBlock(editor, STARTER.trimEnd());
  }

  private insertBlock(editor: Editor, body: string) {
    const block = `\`\`\`flowmotion\n${body}\n\`\`\`\n`;
    const from = editor.getCursor("from");
    const lead = editor.getLine(from.line).slice(0, from.ch).trim()
      ? "\n\n"
      : ""; // keep the fence at the start of a line
    editor.replaceSelection(`${lead}${block}`);
  }

  /** Embed a .flow file: an existing one, or a new one the user names and places. */
  async insertDiagramFile(editor: Editor, note: TFile | null) {
    const dir =
      note?.parent?.path && note.parent.path !== "/" ? note.parent.path : "";
    const choice = await chooseDiagramFile(this.app, dir);
    if (!choice) return;
    let file: TFile;
    if (choice.kind === "existing") file = choice.file;
    else {
      const folder = choice.path.includes("/")
        ? choice.path.slice(0, choice.path.lastIndexOf("/"))
        : "";
      if (folder && !this.app.vault.getAbstractFileByPath(folder))
        await this.app.vault.createFolder(folder);
      file = await this.app.vault.create(choice.path, FLOW_TEMPLATE);
    }
    const rel = relativePath(dir, file.path);
    this.insertBlock(
      editor,
      `src: ${/^[\w./-]+$/.test(rel) ? rel : JSON.stringify(rel)}`,
    ); // quote when YAML would misread it
  }

  async save() {
    await this.saveData(this.settings);
    this.cache.clear();
  }

  /** Save a setting that changes how diagrams look, and redraw the open ones. */
  async saveAndRedraw() {
    await this.save();
    this.redrawAll();
  }
}

export class FlowMotionSettings extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: FlowMotionPlugin,
  ) {
    super(app, plugin);
  }

  /** Obsidian 1.13 and later: the settings list. Obsidian's settings search reads this. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        heading: "Switching views",
        items: [
          {
            name: "Show key hints",
            desc: "Show the keys 1–4 and ? next to the view buttons.",
            control: { type: "toggle", key: "keyHints" },
          },
          {
            name: "Larger controls",
            desc: "Use 44 px buttons in the diagram header and player instead of 32 px.",
            control: { type: "toggle", key: "largerControls" },
          },
          {
            name: "Show right-click hint",
            desc: "With the switcher off, a small chip says where the views went. It hides itself after you have used the menu twice. Turn this on to bring it back.",
            control: { type: "toggle", key: "viewHint" },
          },
          {
            name: "View switcher",
            desc: "Buttons for View, Source and Split, shown above each diagram. Right-click a diagram to switch views without them.",
            control: {
              type: "dropdown",
              key: "switcher",
              options: {
                off: "Off",
                compact: "Compact (icons)",
                icons: "Icons",
                names: "Icons with names",
              },
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Playback",
        items: [
          {
            name: "Playback controls",
            desc: 'Auto-hide shows them when you hover over or focus the diagram. Use "controls: true" or "controls: false" in a block to override this for one diagram.',
            control: {
              type: "dropdown",
              key: "playbackControls",
              options: {
                auto: "Auto-hide",
                always: "Always visible",
                hidden: "Hidden",
              },
            },
          },
          {
            name: "Autoplay",
            desc: "Start animations when a diagram is shown (diagrams can still opt out with animation.autoplay: false).",
            control: { type: "toggle", key: "autoplay" },
          },
          {
            name: "Default speed",
            desc: "Used when a diagram does not set animation.speed.",
            control: {
              type: "dropdown",
              key: "speed",
              options: { "0.5": "0.5×", "1": "1×", "2": "2×" },
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Web editor",
        items: [
          {
            name: "Enable web editor",
            desc: "Adds buttons and a command that open a separate web editor in your browser. Source and Split edit diagrams without it.",
            control: { type: "toggle", key: "webEditor" },
          },
          {
            name: "Web editor address",
            desc: "Where the web editor runs. It opens without diagram content.",
            control: { type: "text", key: "webEditorUrl", placeholder: "http://localhost:8080" },
          },
          {
            name: "Ask before opening",
            desc: "Show the file handoff steps before opening the browser editor.",
            control: { type: "toggle", key: "askBeforeOpening" },
          },
        ],
      },
      {
        type: "group",
        heading: "Upgrade to v2.0.0",
        items: [
          {
            name: "Editors and draw.io are removed",
            desc: "The draw.io and Monaco editors, their add-on downloads and the Edit window are gone. Edit text in the Source and Split views. draw.io diagrams no longer render; use version 1.0.5 to view them. Your other diagrams, inline blocks and .flow files still render.",
          },
        ],
      },
    ];
  }

  /** The current value of a setting. Speed is stored as a number but the dropdown uses text. */
  getControlValue(key: string): unknown {
    const s = this.plugin.settings;
    return key === "speed"
      ? String(s.speed)
      : (s as unknown as Record<string, unknown>)[key];
  }

  /** Saves a changed setting. */
  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key === "speed") this.plugin.settings.speed = Number(value);
    else if (key === "viewHint") {
      this.plugin.settings.viewHint = Boolean(value);
      if (value) this.plugin.settings.menuUses = 0;
    }
    else
      (this.plugin.settings as unknown as Record<string, unknown>)[key] = value;
    if (key === "webEditorUrl" || key === "askBeforeOpening") await this.plugin.save();
    else await this.plugin.saveAndRedraw();
  }

  /** Obsidian before 1.13 has no declarative settings. Draw the same definitions with the older Setting API. */
  display() {
    this.containerEl.empty();
    for (const item of this.getSettingDefinitions())
      this.drawLegacy(this.containerEl, item);
  }

  private drawLegacy(c: HTMLElement, item: SettingDefinitionItem): void {
    if ("items" in item && item.items) {
      if ("heading" in item && item.heading)
        new Setting(c).setName(item.heading).setHeading();
      for (const child of item.items) this.drawLegacy(c, child);
      return;
    }
    if (!("name" in item)) return;
    const setting = new Setting(c).setName(item.name).setDesc(item.desc ?? "");
    if ("render" in item && item.render) {
      item.render(setting, undefined as never);
      return;
    }
    const control = "control" in item ? item.control : undefined;
    if (!control) return;
    if (control.type === "toggle") {
      setting.addToggle((t) =>
        t
          .setValue(Boolean(this.getControlValue(control.key)))
          .onChange((v) => this.setControlValue(control.key, v)),
      );
    } else if (control.type === "dropdown") {
      setting.addDropdown((d) => {
        for (const [v, label] of Object.entries(control.options))
          d.addOption(v, label);
        d.setValue(String(this.getControlValue(control.key))).onChange((v) =>
          this.setControlValue(control.key, v),
        );
      });
    } else if (control.type === "text") {
      setting.addText((t) => {
        const value = this.getControlValue(control.key);
        t.setValue(typeof value === "string" ? value : "")
          .setPlaceholder(control.placeholder ?? "")
          .onChange((v) => this.setControlValue(control.key, v));
      });
    }
  }
}
