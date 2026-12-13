// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { FileSystemAdapter } from "obsidian";
import { FlowMotionSettings } from "../src/obsidian/main";
import { allSettings } from "./stubs/obsidian";

// Builds the settings tab the way Obsidian does, with the plugin and app objects it needs.
function makeTab(settings: Record<string, unknown>) {
  allSettings.length = 0;
  const saves: unknown[] = [];
  const plugin = {
    settings,
    manifest: { version: "2.0.0" },
    pluginDir: "/vault/.obsidian/plugins/flowmotion",
    save: async () => {
      saves.push({ ...settings });
    },
    saveAndRedraw: async () => {
      saves.push({ ...settings });
    },
  };
  const app = { vault: { adapter: new FileSystemAdapter() } };
  const tab = new FlowMotionSettings(app as never, plugin as never);
  return { tab, saves };
}

const DEFAULTS = { autoplay: true, speed: 1 };

describe("settings page", () => {
  it("opens without throwing and shows the v2.0.0 upgrade note", () => {
    const { tab } = makeTab({ ...DEFAULTS });
    expect(() => tab.display()).not.toThrow();
    const text = tab.containerEl.textContent ?? "";
    expect(text).toContain("Upgrade to v2.0.0");
    expect(text).toContain("draw.io diagrams no longer render");
    expect(text).toContain("Source and Split");
  });

  it("no longer offers add-ons, draw.io colours, or the code editor", () => {
    const { tab } = makeTab({ ...DEFAULTS });
    tab.display();
    const text = JSON.stringify(tab.getSettingDefinitions());
    for (const gone of ['"Optional add-ons"', '"name":"draw.io editor"', '"name":"Rich Code Editor (Monaco)"', '"key":"paperLight"', '"key":"paperDark"', '"key":"codeEditor"', '"key":"drawioEnabled"'])
      expect(text).not.toContain(gone);
  });

  it("declares the playback settings for Obsidian 1.13 and later", () => {
    const { tab } = makeTab({ ...DEFAULTS });
    const text = JSON.stringify(tab.getSettingDefinitions());
    for (const key of ["autoplay", "speed"]) expect(text).toContain(key);
  });

  it("stores speed as a number and reads it back as text for the dropdown", async () => {
    const settings = { ...DEFAULTS };
    const { tab, saves } = makeTab(settings);
    expect(tab.getControlValue("speed")).toBe("1");
    await tab.setControlValue("speed", "2");
    expect(settings.speed).toBe(2);
    expect(saves.length).toBe(1);
  });
});
