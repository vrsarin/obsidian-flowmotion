import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';

describe('FlowMotion smoke', () => {
  beforeEach(async () => {
    await obsidianPage.resetVault('e2e/vaults/simple');
  });

  it('loads the plugin', async () => {
    const loaded = await browser.executeObsidian(({ plugins }) => plugins.flowmotion !== undefined);
    expect(loaded).toBe(true);
  });

  it('renders a flowmotion code block as SVG', async () => {
    await obsidianPage.openFile('Diagram.md');
    await browser.executeObsidianCommand('markdown:toggle-preview');

    // Obsidian can render a code block more than once, so match any diagram SVG.
    await browser.waitUntil(async () => (await browser.$$('.fm-host svg')).length > 0, {
      timeout: 15000,
      timeoutMsg: 'no flowmotion SVG rendered',
    });
    expect((await browser.$$('.fm-host svg')).length).toBeGreaterThan(0);
  });

  it('applies scene presentation when seeking and restores defaults', async () => {
    await obsidianPage.openFile('ScenePresentation.md');
    await browser.executeObsidianCommand('markdown:toggle-preview');
    await browser.waitUntil(async () => (await browser.$$('.fm-host:has([data-group="group"]) [aria-label="Timeline"]')).length > 0, {
      timeout: 15000,
      timeoutMsg: 'no storyboard timeline rendered',
    });
    const state = async (time: number) => browser.execute((t) => {
      const host = document.querySelector<HTMLElement>('.fm-host:has([data-group="group"])')!;
      const slider = host.querySelector<HTMLInputElement>('[aria-label="Timeline"]')!;
      slider.value = String(t);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const node = host.querySelector<SVGElement>('[data-node="a"]')!;
      const box = node.querySelector<SVGElement>('.fm-box')!;
      const other = host.querySelector<SVGElement>('[data-node="b"]')!;
      const group = host.querySelector<SVGElement>('[data-group="group"]')!;
      const edge = host.querySelector<SVGElement>('[data-edge-wrap="edge"]')!;
      const packet = host.querySelector<SVGElement>(`[data-packet="b${Math.floor(t / 1000)}.e0"]`)!;
      return {
        fill: getComputedStyle(box).fill,
        nodeOpacity: node.getAttribute('opacity'),
        nodeVisibility: node.getAttribute('visibility'),
        otherOpacity: other.getAttribute('opacity'),
        groupVisibility: group.getAttribute('visibility'),
        edgeVisibility: edge.getAttribute('visibility'),
        packetOpacity: packet.getAttribute('opacity'),
      };
    }, time);

    expect(await state(100)).toEqual({
      fill: 'rgb(232, 244, 255)', nodeOpacity: '1', nodeVisibility: 'visible', otherOpacity: '0.3',
      groupVisibility: 'visible', edgeVisibility: 'hidden', packetOpacity: '1',
    });
    const hidden = await state(1100);
    expect(hidden.nodeVisibility).toBe('hidden');
    expect(hidden.groupVisibility).toBe('hidden');
    expect(hidden.edgeVisibility).toBe('hidden');
    expect(hidden.packetOpacity).toBe('0');
    const reset = await state(2100);
    expect(reset.nodeOpacity).toBe('1');
    expect(reset.nodeVisibility).toBe('visible');
    expect(reset.otherOpacity).toBe('1');
    expect(reset.groupVisibility).toBe('visible');
    expect(reset.edgeVisibility).toBe('visible');
    expect(reset.packetOpacity).toBe('1');
  });

  it('advances one interactive beat and exposes SVG export', async () => {
    await obsidianPage.openFile('ScenePresentation.md');
    await browser.executeObsidianCommand('markdown:toggle-preview');
    await browser.waitUntil(async () => (await browser.$$('.fm-host:has([data-group="group"]) [aria-label="Play next beat"]')).length > 0, {
      timeout: 15000,
      timeoutMsg: 'no interactive storyboard controls rendered',
    });
    const state = () => browser.execute(() => {
      const host = document.querySelector<HTMLElement>('.fm-host:has([data-group="group"])')!;
      return {
        time: Number(host.querySelector<HTMLInputElement>('[aria-label="Timeline"]')!.value),
        nextDisabled: host.querySelector<HTMLButtonElement>('[aria-label="Play next beat"]')!.disabled,
        play: !!host.querySelector('[aria-label="Play"]'),
      };
    });
    // Go back to the start (the earlier test left the player part way through). "Previous beat" moves one beat only.
    await browser.execute(() => {
      const scrub = document.querySelector<HTMLInputElement>('.fm-host:has([data-group="group"]) [aria-label="Timeline"]')!;
      scrub.value = '0';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await state()).toEqual({ time: 0, nextDisabled: false, play: false });
    // Export lives in the right-click menu; open it, read it, then close it (once, not on every poll).
    const exportAvailable = await browser.execute(() => {
      const host = document.querySelector<HTMLElement>('.fm-host:has([data-group="group"])')!;
      host.querySelector<HTMLElement>('.fm-wrap')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      const found = Array.from(host.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')).some((b) => b.querySelector('.fm-menu-label')?.firstChild?.textContent === 'Export animated SVG');
      host.querySelector<HTMLElement>('.fm-menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return found;
    });
    expect(exportAvailable).toBe(true);
    await browser.execute(() => document.querySelector<HTMLButtonElement>('.fm-host:has([data-group="group"]) [aria-label="Play next beat"]')!.click());
    await browser.waitUntil(async () => (await state()).time === 1000 && !(await state()).nextDisabled, {
      timeout: 10000,
      timeoutMsg: 'interactive playback did not pause at the next beat',
    });
    await browser.pause(300);
    expect((await state()).time).toBe(1000);
  });

  it("edits the source in Obsidian's own CodeMirror 6 editor", async () => {
    await obsidianPage.openFile('Diagram.md');
    await browser.executeObsidianCommand('markdown:toggle-preview');
    await browser.waitUntil(async () => (await browser.$$('.fm-host svg')).length > 0, { timeout: 15000, timeoutMsg: 'no flowmotion SVG rendered' });
    await browser.execute(() => {
      const seg = Array.from(document.querySelectorAll<HTMLButtonElement>('.fm-host .fm-seg')).find((b) => b.textContent?.includes('Source'));
      seg!.click();
    });
    await browser.waitUntil(async () => (await browser.$$('.fm-host .fm-source-editor .cm-editor')).length > 0, {
      timeout: 10000,
      timeoutMsg: 'the source did not open in a CodeMirror editor',
    });
    const state = await browser.execute(() => {
      const host = document.querySelector<HTMLElement>('.fm-host .fm-source-editor')!;
      return {
        badge: host.closest('.fm-source-pane')!.querySelector('.fm-source-badge')!.textContent,
        lineNumbers: !!host.querySelector('.cm-lineNumbers'),
        foldGutter: !!host.querySelector('.cm-foldGutter'),
        editable: host.querySelector('.cm-content')!.getAttribute('contenteditable'),
        // A highlighted key must be coloured differently from plain text.
        highlighted: (() => {
          const tok = host.querySelector<HTMLElement>('.cm-line .fm-tok-key');
          return !!tok && getComputedStyle(tok).color !== getComputedStyle(host.querySelector<HTMLElement>('.cm-content')!).color;
        })(),
        // The right-click must stay inside the editor (so the note's Markdown menu does not open) and keep the native menu.
        menu: (() => {
          let reached = false;
          const spy = () => { reached = true; };
          document.addEventListener('contextmenu', spy);
          const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
          host.querySelector('.cm-content')!.dispatchEvent(ev);
          document.removeEventListener('contextmenu', spy);
          return { reached, prevented: ev.defaultPrevented };
        })(),
      };
    });
    // Enter and the arrow keys must stay in the editor: focus must not move and the key must not reach the note.
    const keys = await browser.execute(() => {
      const content = document.querySelector<HTMLElement>('.fm-host .fm-source-editor .cm-content')!;
      content.focus();
      const before = document.activeElement;
      let reached = false;
      const spy = () => { reached = true; };
      document.addEventListener('keydown', spy);
      for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) content.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      document.removeEventListener('keydown', spy);
      return { reached, focusKept: document.activeElement === before };
    });
    expect(keys).toEqual({ reached: false, focusKept: true });
    expect(state.badge).toContain('Editable');
    expect(state.lineNumbers).toBe(true);
    expect(state.foldGutter).toBe(true);
    expect(state.editable).toBe('true');
    expect(state.highlighted).toBe(true);
    expect(state.menu).toEqual({ reached: false, prevented: false });
  });

  it('keeps focus in the source editor through a save in Live Preview', async () => {
    await obsidianPage.openFile('Diagram.md');
    await browser.executeObsidian(async ({ app, obsidian }) => {
      const view = app.workspace.getActiveViewOfType(obsidian.MarkdownView)!;
      await view.setState({ ...view.getState(), mode: 'source', source: false }, { history: false });
      view.editor.setCursor({ line: 0, ch: 0 });
    });
    const openSource = () => browser.execute(() => {
      const seg = Array.from(document.querySelectorAll<HTMLButtonElement>('.fm-seg')).find((b) => b.offsetParent && b.textContent?.includes('Source'));
      seg?.click();
      return !!seg;
    });
    await browser.waitUntil(openSource, { timeout: 15000, timeoutMsg: 'no Source button' });
    const focused = () => browser.execute(() => !!document.activeElement?.closest('.fm-source-editor'));
    await browser.waitUntil(async () => (await browser.$$('.fm-source-editor .cm-line').getElements()).length > 0, { timeout: 10000 });
    await browser.pause(500);
    for (const line of await browser.$$('.fm-source-editor .cm-line').getElements()) {
      if (!(await line.isDisplayed()) || !(await line.getText()).includes('smoke')) continue;
      await line.click();
      break;
    }
    expect(await focused()).toBe(true);
    // The save must give focus back even if the user has switched to another app meanwhile.
    await browser.execute(() => { document.hasFocus = () => false; });
    // Real key presses: End, Enter, then wait past the 600 ms save and the redraw it causes.
    for (const key of ['', '']) await browser.keys(key);
    await browser.pause(2000);
    expect(await focused()).toBe(true);
    await browser.keys(''); // arrow down
    expect(await focused()).toBe(true);
    await browser.execute(() => { delete (document as { hasFocus?: unknown }).hasFocus; });
  });

  const read = (path: string) => browser.executeObsidian(async ({ app, obsidian }, p) => {
    const f = app.vault.getAbstractFileByPath(p);
    return f instanceof obsidian.TFile ? app.vault.read(f) : '';
  }, path);
  const create = (path: string, data: string) => browser.executeObsidian(async ({ app }, p, d) => { await app.vault.create(p, d); }, path, data);
  /** Click the end of the Source editor line holding "Alpha" and type, without waiting for the save. */
  const typeAfterAlpha = async () => {
    await browser.waitUntil(async () => (await browser.$$('.fm-source-editor .cm-line').getElements()).length > 0, { timeout: 10000 });
    await browser.pause(500);
    for (const line of await browser.$$('.fm-source-editor .cm-line').getElements()) {
      if (!(await line.isDisplayed()) || !(await line.getText()).includes('Alpha')) continue;
      await line.click();
      break;
    }
    await browser.keys(''); // End
    await browser.keys(' #typed');
  };

  it('saves a .flow file typed in just before the tab moves to another file', async () => {
    await create('One.flow', 'nodes:\n  - { id: a, label: Alpha }\n');
    await create('Two.flow', 'nodes:\n  - { id: z, label: Zed }\n');
    await obsidianPage.openFile('One.flow');
    await browser.executeObsidianCommand('flowmotion:show-source');
    await typeAfterAlpha();
    await obsidianPage.openFile('Two.flow');
    await browser.pause(3000);
    expect(await read('One.flow')).toContain('#typed');
    expect(await read('Two.flow')).toBe('nodes:\n  - { id: z, label: Zed }\n');
  });

  it('replaces a .flow file with a downloaded one, keeps the old text in .trash, and undoes', async () => {
    const before = 'nodes:\n  - { id: old }\n', after = 'nodes:\n  - { id: neu }\n';
    await create('Replace.flow', before);
    await obsidianPage.openFile('Replace.flow');
    await browser.executeObsidianCommand('flowmotion:replace-downloaded-file');
    await browser.execute((text) => {
      const input = document.querySelector<HTMLInputElement>('input[type=file][accept=".flow"]')!;
      const data = new DataTransfer();
      data.items.add(new File([text], 'download.flow'));
      input.files = data.files;
      input.dispatchEvent(new Event('change'));
    }, after);
    const click = (label: string) => browser.waitUntil(() => browser.execute((l) => {
      const button = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === l);
      button?.click();
      return !!button;
    }, label), { timeout: 10000, timeoutMsg: `no ${label} button` });
    await click('Replace vault copy');
    await browser.waitUntil(async () => (await read('Replace.flow')) === after, { timeout: 5000 });
    const trash = await browser.executeObsidian(async ({ app }) => {
      const { files } = await app.vault.adapter.list('.trash');
      return Promise.all(files.map((f) => app.vault.adapter.read(f)));
    });
    expect(trash).toContain(before);
    await click('Undo');
    await browser.waitUntil(async () => (await read('Replace.flow')) === before, { timeout: 5000 });
  });

  it('saves a note block typed in just before leaving the note', async () => {
    await create('Leave.md', '```flowmotion\nnodes:\n  - { id: a, label: Alpha }\n```\n');
    await obsidianPage.openFile('Leave.md');
    await browser.executeObsidianCommand('markdown:toggle-preview');
    await browser.waitUntil(() => browser.execute(() => {
      const seg = Array.from(document.querySelectorAll<HTMLButtonElement>('.fm-seg')).find((b) => b.offsetParent && b.textContent?.includes('Source'));
      seg?.click();
      return !!seg;
    }), { timeout: 15000, timeoutMsg: 'no Source button' });
    await typeAfterAlpha();
    await obsidianPage.openFile('Diagram.md');
    await browser.pause(2000);
    expect(await read('Leave.md')).toContain('#typed');
  });
});
