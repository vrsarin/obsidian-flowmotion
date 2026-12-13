import { browser, expect } from "@wdio/globals";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Settings page tests. Each test starts from a fresh copy of the vault (default settings).

let mainWindow: string;

async function inMainWindow<T>(action: () => Promise<T>): Promise<T> {
  const currentWindow = await browser.getWindowHandle();
  if (currentWindow !== mainWindow) await browser.switchToWindow(mainWindow);
  try {
    return await action();
  } finally {
    if (currentWindow !== mainWindow)
      await browser.switchToWindow(currentWindow);
  }
}

async function openSettings(): Promise<void> {
  await browser.switchToWindow(mainWindow);
  await browser.executeObsidian(({ app }) => {
    app.setting.open();
    app.setting.openTabById("flowmotion");
  });
  await browser.waitUntil(
    async () => {
      const settingsWindow = (await browser.getWindowHandles()).find(
        (handle) => handle !== mainWindow,
      );
      if (settingsWindow) {
        await browser.switchToWindow(settingsWindow);
        return true;
      }
      return (
        (await browser.$$(".vertical-tab-content .setting-item")).length > 0
      );
    },
    { timeout: 10000, timeoutMsg: "Settings window did not open" },
  );
  await browser.waitUntil(
    async () =>
      (await browser.$$(".vertical-tab-content .setting-item")).length > 0,
    {
      timeout: 10000,
      timeoutMsg: "FlowMotion settings did not appear",
    },
  );
}

/** Finds a setting row on the open FlowMotion tab by its visible name. */
async function setting(name: string) {
  const items = await browser.$$(".vertical-tab-content .setting-item");
  for (const item of items) {
    const label = item.$(".setting-item-name");
    if ((await label.isExisting()) && (await label.getText()) === name)
      return item;
  }
  throw new Error(`Setting not found: "${name}"`);
}

async function setToggle(name: string, on: boolean): Promise<void> {
  const item = await setting(name);
  const box = item.$(".checkbox-container");
  const isOn = (await box.getAttribute("class")).includes("is-enabled");
  if (isOn !== on) await box.click();
}

async function toggleIsOn(name: string): Promise<boolean> {
  const item = await setting(name);
  return (await item.$(".checkbox-container").getAttribute("class")).includes(
    "is-enabled",
  );
}

async function setDropdown(name: string, value: string): Promise<void> {
  const item = await setting(name);
  await item.$("select:not(.is-measuring)").selectByAttribute("value", value);
}

async function dropdownValue(name: string): Promise<string> {
  const item = await setting(name);
  return item.$("select:not(.is-measuring)").getValue();
}

async function dropdownOptions(name: string): Promise<string[]> {
  const item = await setting(name);
  const opts = await item.$$("select:not(.is-measuring) option");
  const values: string[] = [];
  for (const option of opts) values.push(await option.getAttribute("value"));
  return values;
}

async function pluginSettings(): Promise<Record<string, unknown>> {
  return inMainWindow(() =>
    browser.executeObsidian(({ plugins }) => ({
      ...(plugins as Record<string, { settings: Record<string, unknown> }>)
        .flowmotion!.settings,
    })),
  );
}

async function vaultPath(): Promise<string> {
  return inMainWindow(() =>
    browser.executeObsidian(
      ({ app }) =>
        (app.vault.adapter as unknown as { basePath: string }).basePath,
    ),
  );
}

/** The data.json file the plugin writes through saveData(). */
function savedDataPath(base: string): string {
  return join(base, ".obsidian", "plugins", "flowmotion", "data.json");
}

async function waitForSavedSetting(
  base: string,
  key: string,
  expected: unknown,
): Promise<void> {
  await browser.waitUntil(
    () => {
      try {
        return (
          JSON.parse(readFileSync(savedDataPath(base), "utf8"))[key] ===
          expected
        );
      } catch (error) {
        if (
          error instanceof SyntaxError ||
          (error instanceof Error && "code" in error && error.code === "ENOENT")
        ) {
          return false;
        }
        throw error;
      }
    },
    {
      timeout: 5000,
      timeoutMsg: `${key} was not saved as ${JSON.stringify(expected)}`,
    },
  );
}

describe("FlowMotion settings page", () => {
  beforeEach(async () => {
    await browser.reloadObsidian({ vault: "e2e/vaults/simple" });
    mainWindow = await browser.getWindowHandle();
  });

  describe("layout", () => {
    it("shows every setting in the main group", async () => {
      await openSettings();
      for (const name of [
        "Autoplay",
        "Default speed",
        "Playback controls",
        "View switcher",
      ]) {
        await setting(name);
      }
    });

    it("offers auto-hide, always visible and hidden for playback controls, defaulting to auto-hide", async () => {
      await openSettings();
      expect(await dropdownOptions("Playback controls")).toEqual(["auto", "always", "hidden"]);
      expect(await dropdownValue("Playback controls")).toBe("auto");
    });
  });

  describe("autoplay", () => {
    it("is off by default", async () => {
      await openSettings();
      expect(await toggleIsOn("Autoplay")).toBe(false);
      expect((await pluginSettings()).autoplay).toBe(false);
    });

    it("turns off, saves to disk, and shows the change on reopen", async () => {
      await openSettings();
      // Autoplay is off by default, so turn it on first. Turning an already-off
      // toggle off changes nothing and writes nothing to disk.
      await setToggle("Autoplay", true);
      await setToggle("Autoplay", false);
      expect((await pluginSettings()).autoplay).toBe(false);

      const base = await vaultPath();
      await waitForSavedSetting(base, "autoplay", false);

      // Close and reopen the settings tab: the toggle should still be off.
      await browser.switchToWindow(mainWindow);
      await browser.executeObsidian(({ app }) => app.setting.close());
      await openSettings();
      expect(await toggleIsOn("Autoplay")).toBe(false);
    });

    it("turns back on", async () => {
      await openSettings();
      await setToggle("Autoplay", true);
      expect((await pluginSettings()).autoplay).toBe(true);
    });
  });

  describe("default speed", () => {
    it("defaults to 1×", async () => {
      await openSettings();
      expect(await dropdownValue("Default speed")).toBe("1");
      expect((await pluginSettings()).speed).toBe(1);
    });

    it("offers 0.5×, 1× and 2×", async () => {
      await openSettings();
      expect((await dropdownOptions("Default speed")).sort()).toEqual([
        "0.5",
        "1",
        "2",
      ]);
    });

    it("saves a numeric speed, not text", async () => {
      await openSettings();
      await setDropdown("Default speed", "2");
      expect((await pluginSettings()).speed).toBe(2);
      expect(typeof (await pluginSettings()).speed).toBe("number");

      const base = await vaultPath();
      await waitForSavedSetting(base, "speed", 2);
    });

    it("saves 0.5×", async () => {
      await openSettings();
      await setDropdown("Default speed", "0.5");
      expect((await pluginSettings()).speed).toBe(0.5);
    });
  });

  describe("persistence", () => {
    it("waits for a partially written settings file to become valid", async () => {
      const base = await vaultPath();
      const path = savedDataPath(base);
      writeFileSync(path, '{"speed":');
      const timer = setTimeout(() => writeFileSync(path, '{"speed":2}'), 1000);
      try {
        await waitForSavedSetting(base, "speed", 2);
      } finally {
        clearTimeout(timer);
      }
    });

    it("keeps every changed value after Obsidian restarts on the same vault", async () => {
      await openSettings();
      await setToggle("Autoplay", false);
      await setDropdown("Default speed", "2");
      const base = await vaultPath();
      await waitForSavedSetting(base, "speed", 2);

      // The vault is already a temporary copy, so restart it in place.
      await browser.switchToWindow(mainWindow);
      await browser.reloadObsidian({ vault: base, copy: false });
      mainWindow = await browser.getWindowHandle();

      expect(await pluginSettings()).toMatchObject({ autoplay: false, speed: 2 });

      await openSettings();
      expect(await toggleIsOn("Autoplay")).toBe(false);
      expect(await dropdownValue("Default speed")).toBe("2");
    });
  });
});
