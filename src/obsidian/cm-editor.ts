import { EditorState, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate, drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, bracketMatching, foldGutter, foldKeymap, foldService, indentOnInput, syntaxTree } from '@codemirror/language';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import type { EditorInit, SourceEditor } from '../runtime/views';

/** The YAML mode names its tokens "atom" (a key), "meta" (":" and "-"), "string", "number", "keyword", and so on. */
const TOKEN_CLASS: Record<string, string> = {
  atom: 'fm-tok-key', propertyName: 'fm-tok-key',
  string: 'fm-tok-string',
  number: 'fm-tok-value', keyword: 'fm-tok-value', bool: 'fm-tok-value', null: 'fm-tok-value',
  comment: 'fm-tok-comment',
  meta: 'fm-tok-punct',
  variable: 'fm-tok-meta', def: 'fm-tok-meta',
};
const marks = new Map(Object.entries(TOKEN_CLASS).map(([name, cls]) => [name, Decoration.mark({ class: cls })]));

/**
 * Colours the tokens by node name, with plain classes that styles.css fills from Obsidian's syntax variables
 * (so the editor follows the theme). It reads the syntax tree directly rather than going through Lezer tags:
 * Obsidian ships its own copy of the tag library, and tags from our import would not match its parser's.
 */
const tokenColours = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
  }
  build(view: EditorView): DecorationSet {
    const ranges: Range<Decoration>[] = [];
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from, to,
        enter: (node) => {
          const mark = marks.get(node.name);
          if (mark && node.to > node.from) ranges.push(mark.range(node.from, node.to));
        },
      });
    }
    return Decoration.set(ranges, true);
  }
}, { decorations: (v) => v.decorations });

const indentOf = (s: string): number => /^\s*/.exec(s)![0].length;

/** A line folds when the lines under it are indented deeper: collapses a node, an event or a scene. */
const foldByIndent = foldService.of((state, from) => {
  const line = state.doc.lineAt(from);
  if (!line.text.trim()) return null;
  const base = indentOf(line.text);
  let end: number | null = null;
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const next = state.doc.line(n);
    if (!next.text.trim()) continue;
    if (indentOf(next.text) <= base) break;
    end = next.to;
  }
  return end === null ? null : { from: line.to, to: end };
});

/** Marks the line a validation error points at. */
const errorLine = (line: number | undefined): Extension => {
  if (!line) return [];
  const mark = Decoration.line({ class: 'fm-line-error' });
  return StateField.define({
    create: (state) => (line <= state.doc.lines ? Decoration.set([mark.range(state.doc.line(line).from)]) : Decoration.none),
    update: (deco, tr) => deco.map(tr.changes),
    provide: (f) => EditorView.decorations.from(f),
  });
};

/**
 * The source editor for Obsidian: CodeMirror 6, the same engine as Obsidian's own editor. It has YAML
 * highlighting, folding, line numbers, search (Ctrl/Cmd+F), undo history, auto-indent, auto-closing brackets,
 * comment toggling, multiple selections and line wrapping.
 */
export function createCodeMirrorEditor(parent: HTMLElement, init: EditorInit): SourceEditor {
  const first = Math.max(1, init.firstLine);
  const extensions: Extension[] = [
    lineNumbers({ formatNumber: (n) => String(n + first - 1) }),
    highlightActiveLineGutter(),
    foldGutter(),
    foldByIndent,
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSpecialChars(),
    dropCursor(),
    rectangularSelection(),
    closeBrackets(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    init.plain ? [] : StreamLanguage.define(yaml),
    tokenColours,
    errorLine(init.errorLine),
    keymap.of([...closeBracketsKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
    EditorView.contentAttributes.of({ 'aria-label': 'Source', spellcheck: 'false' }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) init.onChange(u.state.doc.toString());
    }),
    EditorView.domEventHandlers({
      blur: () => { init.onBlur?.(); },
      // The note's own editor would pop up its Markdown menu (headings, links...). Keep the event here so the
      // browser's menu (cut, copy, paste, select all) shows instead.
      contextmenu: (e) => { e.stopPropagation(); return false; },
    }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: init.text, extensions }) });
  view.dom.classList.add('fm-cm');
  // Typing belongs to this editor. In a Live Preview note the outer editor also listens for Enter and the arrow
  // keys and would move its own cursor, pulling focus out of the source. Escape and shortcuts with Ctrl, Cmd or Alt are left alone so Obsidian hotkeys still work.
  view.dom.addEventListener('keydown', (e) => { if (e.key !== 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation(); });
  if (init.errorLine && init.errorLine <= view.state.doc.lines) {
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(init.errorLine).from, { y: 'center' }) });
  }
  if (init.cursor !== undefined) view.dispatch({ selection: { anchor: Math.min(init.cursor, view.state.doc.length) } });
  let gone = false;
  if (init.autofocus) {
    // After a save, Obsidian redraws the block off screen and attaches it later; focus() does nothing until then.
    const win = parent.ownerDocument.defaultView ?? window;
    const focus = (tries: number) => {
      if (gone) return;
      if (view.dom.isConnected) view.focus();
      else if (tries > 0) win.setTimeout(() => focus(tries - 1), 20);
    };
    focus(100);
  }
  return {
    focus: () => view.focus(),
    cursor: () => view.state.selection.main.head,
    hasFocus: () => view.root.activeElement === view.contentDOM,
    destroy: () => { gone = true; view.destroy(); },
  };
}
