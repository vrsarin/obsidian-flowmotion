import { Notice, setIcon, TextFileView, type TFile, type WorkspaceLeaf } from "obsidian";
import { renderError } from "./error-view";
import { buildModel } from "../model";
import { mountSource, mountView, type SourceMounted, type ViewMounted } from "../runtime/views";
import { isTextSource } from "../text/parse";
import { createCodeMirrorEditor } from "./cm-editor";
import {
  resolveControls,
  type ControlsSetting,
  type SwitcherStyle,
  type ViewMode,
} from "../runtime/modes";

export { FLOW_TEMPLATE } from "../core/template";
export const FLOW_VIEW = "flowmotion-flow";
export const FLOW_EXT = "flow";

export interface FlowViewOptions {
  autoplay: boolean;
  speed: number;
  playbackControls: ControlsSetting;
  switcher: SwitcherStyle;
  keyHints: boolean;
  largerControls: boolean;
  /** Offer the separate web editor. */
  webEditor: boolean;
  /** The view a file was last shown in (View when none). */
  viewFor(path: string): ViewMode;
  /** Remember the view for a file. */
  rememberView(path: string, mode: ViewMode): void;
  copySource(text: string): void;
  openEditor(path: string): void;
  revealFile(path: string): void;
  sourceLabel(path: string): string;
  replaceFile(path: string): void;
}

/** Viewer and editor for `.flow` files (YAML, JSON, or diagram text). Source and Split edit the text in CodeMirror 6 and save as you type. */
export class FlowView extends TextFileView {
  private readonly body: HTMLElement;
  private mounted?: ViewMounted;
  /** The editor shown when there is no diagram to draw (an error, or an empty file). */
  private sourceOnly?: SourceMounted;
  /** Where the cursor was in that editor, so typing carries on once the file draws. */
  private resume?: { cursor: number; focus: boolean };
  private currentTime = 0;
  private timelineKey?: string;
  private text = "";
  private seq = 0;
  /** Mode switch in Obsidian's view header (Figma D2), plus Present and Help. */
  private readonly modeActions = new Map<ViewMode, HTMLElement>();

  constructor(
    leaf: WorkspaceLeaf,
    private readonly opts: FlowViewOptions,
  ) {
    super(leaf);
    this.body = this.contentEl.createDiv({ cls: "fm-flow-view" });
    // addAction puts each new action first, so add them right to left.
    this.addAction("help-circle", "Which view do I need? (?)", () => this.mounted?.help());
    this.addAction("maximize-2", "Present (4)", () => this.mounted?.present());
    const modes: [ViewMode, string, string][] = [
      ["split", "columns", "Split: match a box to its text (3)"],
      ["source", "code", "Source: check the exact text (2)"],
      ["view", "eye", "View: watch how it works (1)"],
    ];
    for (const [mode, icon, title] of modes) {
      const el = this.addAction(icon, title, () => this.setMode(mode));
      el.addClass("fm-mode-action");
      this.modeActions.set(mode, el);
    }
  }

  private syncModeActions(mode: ViewMode) {
    for (const [m, el] of this.modeActions) {
      el.toggleClass("is-active", m === mode);
      el.setAttribute("aria-pressed", String(m === mode));
    }
  }

  getViewType() {
    return FLOW_VIEW;
  }
  getDisplayText() {
    return this.file?.basename ?? "FlowMotion";
  }
  getIcon() {
    return "workflow";
  }
  getViewData() {
    return this.text;
  }
  /** Obsidian saves the outgoing file here, before clear(). Typing that is still waiting has to be in the data by then:
   *  saved later, it would be written over whichever file the tab shows next. */
  async onUnloadFile(file: TFile) {
    this.mounted?.flush();
    this.sourceOnly?.flush();
    await super.onUnloadFile(file);
  }
  setViewData(data: string, _clear: boolean) {
    this.text = data;
    void this.render();
  }
  clear() {
    this.text = "";
    this.currentTime = 0;
    this.timelineKey = undefined;
    this.resume = undefined;
    this.closeViews();
    this.body.empty();
  }

  /** Remove whatever is mounted. Each saves anything still being typed first. */
  private closeViews() {
    this.mounted?.destroy();
    this.mounted = undefined;
    this.sourceOnly?.destroy();
    this.sourceOnly = undefined;
  }

  /** Text typed in Source or Split: keep it as the file's data and let Obsidian write it. A file that failed to draw redraws as soon as the text builds. */
  private edit(owner: TFile | null, text: string, fixing = false) {
    if (owner !== this.file) return; // the tab has moved on to another file
    this.text = this.text.endsWith("\n") ? `${text}\n` : text; // the editor hides the final newline; keep the file's
    this.requestSave();
    if (fixing)
      void buildModel(text).then(
        () => { if (owner === this.file && this.text.replace(/\n$/, "") === text) void this.render(); },
        () => undefined, // still broken: keep editing
      );
  }

  /** Draw again, for a changed setting. */
  redraw() { return this.render(); }

  /** Switch between View, Source and Split (used by the palette commands). */
  present() { this.mounted?.present(); }
  help() { this.mounted?.help(); }
  setMode(mode: ViewMode) {
    this.mounted?.show(mode);
    this.syncModeActions(mode);
  }

  private editorAction(path: string): (() => void) | undefined {
    return this.opts.webEditor ? () => this.opts.openEditor(path) : undefined;
  }

  private openSourceEditor(text: string, line?: number, onBack?: () => void, editState?: { cursor: number; focus: boolean }) {
    const owner = this.file;
    const path = owner?.path ?? "";
    this.sourceOnly = mountSource(this.body, text, {
      createEl,
      icon: setIcon,
      sourceLabel: this.opts.sourceLabel(path),
      errorLine: line,
      editState,
      plainSource: isTextSource(text),
      createEditor: createCodeMirrorEditor,
      onSourceChange: (t) => this.edit(owner, t, true),
      onCopySource: (t) => this.opts.copySource(t),
      onOpenEditor: this.editorAction(path),
      onBack,
    });
  }

  private async render() {
    const mine = ++this.seq;
    this.currentTime = this.mounted?.currentTime ?? this.currentTime;
    if (this.sourceOnly) {
      const at = this.sourceOnly.editState();
      this.resume = at?.focus ? at : undefined;
    }
    this.closeViews(); // saves anything still being typed
    const text = this.text;
    const owner = this.file;
    let model;
    let error: unknown;
    let failed = false;
    try {
      model = text.trim() ? await buildModel(text) : undefined;
    } catch (e) {
      failed = true;
      error = e;
    }
    if (mine !== this.seq) return; // a newer load superseded this one
    this.body.empty();
    const resume = this.resume;
    this.resume = undefined;
    if (failed) {
      const path = this.file?.path ?? "";
      // Back closes the editor first, so the redraw shows the error card and does not reopen it.
      const showSource = (line?: number, editState?: { cursor: number; focus: boolean }) => {
        this.body.empty();
        this.openSourceEditor(text, line, () => { this.closeViews(); void this.render(); }, editState);
      };
      if (resume) showSource(undefined, resume); // still being typed in: keep the editor open
      else
        renderError(this.body, error, {
          file: this.file?.name,
          source: text,
          icon: setIcon,
          onOpenEditor: this.editorAction(path),
          onShowSource: (line) => showSource(line),
        });
    } else if (!model) {
      this.body.createDiv({ cls: "fm-flow-empty", text: "This file is empty. Type a diagram below." });
      this.openSourceEditor(text, undefined, undefined, resume);
    }
    else {
      const nextTimelineKey = JSON.stringify({
        scenes: model.timeline.scenes?.length ?? 1,
        beats: model.timeline.items.map((item) => [item.id, item.type]),
      });
      if (this.timelineKey && this.timelineKey !== nextTimelineKey && this.currentTime > 0)
        new Notice("FlowMotion: the scene or beat list changed; playback restarted at beat 1.");
      if (this.timelineKey !== nextTimelineKey) this.currentTime = 0;
      this.timelineKey = nextTimelineKey;
      const path = this.file?.path ?? "";
      this.mounted = mountView(this.body, model, text, {
        createEl,
        theme: "obsidian",
        controls: resolveControls(model.view?.controls, this.opts.playbackControls),
        height: undefined,
        autoplay: this.opts.autoplay && model.animation.autoplay,
        speed:
          model.animation.speed !== 1 ? model.animation.speed : this.opts.speed,
        initialTime: this.currentTime,
        // Someone typing in the editor stays in it when the text first draws.
        mode: resume ? "source" : this.opts.viewFor(path),
        editState: resume,
        switcher: this.opts.switcher,
        keyHints: this.opts.keyHints,
        largerControls: this.opts.largerControls,
        onMode: (mode) => {
          this.opts.rememberView(path, mode);
          this.syncModeActions(mode);
        },
        icon: setIcon,
        inTab: true,
        title: model.title ?? this.file?.basename,
        createEditor: createCodeMirrorEditor,
        onSourceChange: (t) => this.edit(owner, t),
        rebuild: (t) => buildModel(t),
        plainSource: isTextSource(text),
        onCopySource: (t) => this.opts.copySource(t),
        onOpenEditor: this.editorAction(path),
        onRevealSource: () => this.opts.revealFile(path),
        sourceLabel: this.opts.sourceLabel(path),
        onReplaceFile: () => this.opts.replaceFile(path),
      });
      this.syncModeActions(this.mounted.mode);
    }
  }

  async onClose() {
    this.seq++;
    this.closeViews();
  }
}
