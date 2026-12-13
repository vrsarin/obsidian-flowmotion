import { describe, expect, it } from 'vitest';
import { parseText } from '../src/text/parse';

describe('untrusted parser input', () => {
  it('preserves click calls, href tooltips and quoted subgraph titles', () => {
    const diagram = parseText(`flowchart LR
subgraph outer [ "Outer title" ]
a --> b
end
click a call handler(one, two) "Call tip"
click b href "https://example.com" "Link tip" _blank`);
    expect(diagram.groups[0]).toMatchObject({ id: 'outer', label: 'Outer title' });
    expect(diagram.nodes[0]).toMatchObject({ id: 'a', tooltip: 'Call tip' });
    expect(diagram.nodes[1]).toMatchObject({ id: 'b', href: 'https://example.com', tooltip: 'Link tip' });
  });

  it('handles long malformed text directives and trailing underscores', () => {
    const spaces = ' '.repeat(60_000);
    expect(() => parseText(`flowchart LR\na --> b\nclick a "${spaces}x`)).toThrow();
    const diagram = parseText(`sequenceDiagram\nparticipant "name${'_'.repeat(60_000)}"`);
    expect(diagram.nodes[0]!.id).toBe('name');
  }, 5000);
});
