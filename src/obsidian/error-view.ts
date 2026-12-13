import { DiagramError } from "../core/types";
import { TextError } from "../text/parse";

/** One validation problem, with a 1-based line in the text the parser saw (when known). */
export interface Located {
  line?: number;
  message: string;
}

/** Thrown when a `src:` file does not exist. `written` is the path exactly as the block wrote it. */
export class MissingSourceError extends DiagramError {
  constructor(public readonly written: string, public readonly resolved?: string) {
    super([`src: file not found: ${written}`]);
    this.name = "MissingSourceError";
  }
}

/** Problems that already carry their own line numbers (for example, from a file read elsewhere). */
export class LocatedError extends DiagramError {
  constructor(public readonly located: Located[]) {
    super(located.map((p) => p.message));
    this.name = "LocatedError";
  }
}

export interface ErrorContext {
  /** Name shown before each location, e.g. a `.flow` file name. */
  file?: string;
  /** The text the line numbers refer to. Omit when there is no source to show (missing files). */
  source?: string;
  /** Added to a problem's line to get the number shown to the user (inline blocks start partway down the note). */
  lineOffset?: number;
  /** When set, a "Choose file…" button calls this. Used for missing sources only. */
  onChoose?: () => void;
  /** When set, an "Open in web editor" button calls this. */
  onOpenEditor?: () => void;
  /** When set, "Show source" calls this with the first error line (1-based in the source) instead of expanding inline. */
  onShowSource?: (line?: number) => void;
  /** Set false on a re-render of the same error so screen readers do not announce it again. Default true. */
  announce?: boolean;
  /** Draws Lucide icons (Obsidian's setIcon). */
  icon?: (el: HTMLElement, name: string) => void;
}

const MAX_PROBLEMS = 12;

/** Turn any thrown value into located problems. */
export function locate(e: unknown): Located[] {
  if (e instanceof LocatedError) return e.located;
  if (e instanceof TextError)
    return e.located.map((p) => ({ line: p.line, message: p.message }));
  if (e instanceof DiagramError)
    return e.problems.map((message) => ({ message }));
  return [{ message: String((e as Error)?.message ?? e) }];
}

function where(p: Located, ctx: ErrorContext): string {
  const shown = p.line !== undefined ? p.line + (ctx.lineOffset ?? 0) : undefined;
  if (ctx.file && shown !== undefined) return `${ctx.file}:${shown}`;
  if (ctx.file) return ctx.file;
  if (shown !== undefined) return `line ${shown}`;
  return "";
}

/** One line of text for a problem: "file:line: message", or just the message. */
export function describe(p: Located, ctx: ErrorContext): string {
  const loc = where(p, ctx);
  return loc ? `${loc}: ${p.message}` : p.message;
}

function iconCircle(box: HTMLElement, name: string, ctx: ErrorContext): void {
  const el = box.createSpan({ cls: "fm-error-icon" });
  el.setAttribute("aria-hidden", "true");
  if (ctx.icon) ctx.icon(el, name);
  else el.setText(name === "alert-triangle" ? "!" : "?");
}

function actionButton(parent: HTMLElement, text: string, run: () => void, primary = false): HTMLButtonElement {
  const b = parent.createEl("button", { text, cls: primary ? "mod-cta" : undefined });
  b.addEventListener("click", run);
  return b;
}

/** Missing `src:` file (Figma S08): a compact card that says what was looked for and how to fix it. */
function renderMissing(parent: HTMLElement, e: MissingSourceError, ctx: ErrorContext): HTMLElement {
  const stage = parent.createDiv({ cls: "fm-error-stage fm-error-missing" });
  const box = stage.createDiv({ cls: "fm-error" });
  if (ctx.announce !== false) box.setAttribute("role", "alert");
  iconCircle(box, "file-question", ctx);
  box.createEl("strong", { cls: "fm-error-title", text: "Diagram file not found" });
  box.createEl("code", { cls: "fm-error-chip", text: `src: ${e.written}` });
  if (e.resolved) box.createDiv({ cls: "fm-error-resolved", text: `Looked for: ${e.resolved}` });
  const modes = box.createDiv({ cls: "fm-switcher fm-error-modes" });
  modes.setAttribute("role", "group");
  modes.setAttribute("aria-label", "View mode (unavailable)");
  for (const name of ["View", "Source", "Split"]) {
    const b = modes.createEl("button", { text: name });
    b.disabled = true;
    b.title = "Choose the file first";
  }
  box.createDiv({
    cls: "fm-error-status",
    text: "The file may have been moved, renamed or deleted. Choose the file again, or fix the src: line in the note.",
  });
  const actions = box.createDiv({ cls: "fm-error-actions" });
  if (ctx.onChoose) actionButton(actions, "Choose file…", () => ctx.onChoose?.(), true);
  if (ctx.onOpenEditor) actionButton(actions, "Open in web editor", () => ctx.onOpenEditor?.());
  return stage;
}

/** Draw the error state (Figma S07): what is wrong and where, three lines of context, and actions. No older rendering is kept. */
export function renderError(
  parent: HTMLElement,
  e: unknown,
  ctx: ErrorContext = {},
): HTMLElement {
  if (e instanceof MissingSourceError) return renderMissing(parent, e, ctx);
  const problems = locate(e);
  const stage = parent.createDiv({ cls: "fm-error-stage" });
  const box = stage.createDiv({ cls: "fm-error" });
  if (ctx.announce !== false) box.setAttribute("role", "alert");
  const head = box.createDiv({ cls: "fm-error-head" });
  iconCircle(head, "alert-triangle", ctx);
  head.createEl("strong", { cls: "fm-error-title", text: "This diagram can't be shown" });
  const first = problems[0];
  if (first) box.createDiv({ cls: "fm-error-status", text: describe(first, ctx) });
  if (problems.length > 1) {
    const ul = box.createEl("ul");
    for (const p of problems.slice(1, MAX_PROBLEMS))
      ul.createEl("li", { text: describe(p, ctx) });
  }

  const lines = ctx.source?.split("\n");
  const errorLines = new Set(
    problems.map((p) => p.line).filter((n): n is number => n !== undefined),
  );
  const row = (into: HTMLElement, i: number, mark?: string) => {
    const r = into.createDiv({ cls: errorLines.has(i + 1) ? "fm-error-line" : undefined });
    r.createSpan({ cls: "fm-ln", text: String(i + 1 + (ctx.lineOffset ?? 0)) });
    r.createSpan({ text: lines![i] ?? "" });
    if (mark) r.createSpan({ cls: "fm-error-mark", text: `← ${mark}` });
  };
  if (first?.line !== undefined && lines) {
    const at = first.line - 1;
    const ctxBox = box.createEl("pre", { cls: "fm-error-context" });
    for (let i = Math.max(0, at - 1); i <= Math.min(lines.length - 1, at + 1); i++)
      row(ctxBox, i, i === at ? "here" : undefined);
  }

  const actions = box.createDiv({ cls: "fm-error-actions" });
  if (lines) {
    const full = box.createEl("pre", { cls: "fm-error-source" });
    full.hidden = true;
    lines.forEach((_, i) => row(full, i));
    const btn = actionButton(actions, "Show source", () => {
      if (ctx.onShowSource) return ctx.onShowSource(first?.line);
      full.hidden = !full.hidden;
      btn.textContent = full.hidden ? "Show source" : "Hide source";
    });
  }
  if (ctx.onChoose) actionButton(actions, "Choose file…", () => ctx.onChoose?.());
  if (ctx.onOpenEditor) actionButton(actions, "Open in web editor", () => ctx.onOpenEditor?.());
  box.createDiv({
    cls: "fm-error-note",
    text: "No older rendering is shown, so what you see always matches the file.",
  });
  return stage;
}
