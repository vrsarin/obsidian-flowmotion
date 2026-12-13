/** An opening `flowmotion` fence, with whatever precedes it on the line: indentation and callout or quote markers. */
const OPEN = /^([ \t>]*)(`{3,}|~{3,})[ \t]*flowmotion(?![\w-])/;

interface Fence { open: number; close: number; prefix: string; marker: string }

/** `line` without the block's indentation or quote markers. */
function strip(line: string, prefix: string): string {
  if (line.startsWith(prefix)) return line.slice(prefix.length);
  const bare = prefix.trimEnd(); // an empty quoted line is just ">"
  return line.startsWith(bare) ? line.slice(bare.length).replace(/^ /, '') : line;
}

function closes(line: string, marker: string): boolean {
  const t = line.trim();
  return t.length >= marker.length && [...t].every((c) => c === marker[0]);
}

function fences(lines: string[]): Fence[] {
  const found: Fence[] = [];
  for (let open = 0; open < lines.length; open++) {
    const m = OPEN.exec(lines[open]!);
    if (!m) continue;
    const [, prefix, marker] = m as unknown as [string, string, string];
    for (let close = open + 1; close < lines.length; close++) {
      if (!closes(strip(lines[close]!, prefix), marker)) continue;
      found.push({ open, close, prefix, marker });
      open = close;
      break;
    }
  }
  return found;
}

const same = (a: string, b: string) => a.replace(/\n+$/, '') === b.replace(/\n+$/, '');

/**
 * Replace the body of the `flowmotion` block that still reads `expected` with `next`. The block is found by its
 * content, so a save still lands after the lines around it moved. `hint` is the line it was last seen on.
 * Returns undefined when no single block matches: writing then would overwrite something else.
 */
export function replaceFence(note: string, expected: string, next: string, hint?: number): string | undefined {
  const eol = note.includes('\r\n') ? '\r\n' : '\n';
  const lines = note.split(/\r?\n/);
  const matches = fences(lines).flatMap((f) => {
    const raw = lines.slice(f.open + 1, f.close);
    // Obsidian may hand over the body with or without the indentation of a nested block.
    if (same(raw.join('\n'), expected)) return [{ ...f, add: '' }];
    return same(raw.map((l) => strip(l, f.prefix)).join('\n'), expected) ? [{ ...f, add: f.prefix }] : [];
  });
  const match = matches.find((m) => m.open === hint) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!match) return undefined;
  const body = next.split('\n');
  if (body.some((l) => closes(l, match.marker))) return undefined; // it would end the block early
  lines.splice(match.open + 1, match.close - match.open - 1, ...body.map((l) => (l ? match.add + l : match.add.trimEnd())));
  return lines.join(eol);
}
