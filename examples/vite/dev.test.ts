// Edits a copy of the example under its dev server, and checks in Chromium
// that the page follows without reloading.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

const here = import.meta.dirname;
const executablePath = process.env["CHROMIUM_PATH"];

describe.each(["virtual", "disk"] as const)("the dev server, with %s output", (output) => {
  let root: string;
  let server: ChildProcess;
  let browser: Browser;
  let page: Page;

  const edit = async (file: string, change: (text: string) => string) => {
    const path = join(root, file);
    await writeFile(path, change(await readFile(path, "utf8")));
  };

  beforeAll(async () => {
    await mkdir(join(here, ".e2e"), { recursive: true });
    root = await mkdtemp(join(here, ".e2e", `${output}-`));
    for (const each of [
      "index.html",
      "effect-l10n.config.ts",
      "vite.config.ts",
      "src",
      "translations",
    ]) {
      await cp(join(here, each), join(root, each), { recursive: true });
    }
    if (output === "disk") {
      await edit("src/main.ts", (text) =>
        text.replaceAll("virtual:effect-l10n/", "../generated/l10n/web/"),
      );
      await edit("vite.config.ts", (text) => text.replace(`{ output: "virtual" }`, ""));
    }
    const port = 20_000 + Math.floor(Math.random() * 40_000);
    const url = `http://127.0.0.1:${port}/`;
    server = spawn("vp", ["dev", "--host", "127.0.0.1", "--port", `${port}`, "--strictPort"], {
      cwd: root,
      stdio: "inherit",
      detached: true,
    });
    await vi.waitFor(() => fetch(url), { timeout: 30_000, interval: 200 });
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath });
    page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(url);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    // `vp` runs Vite in a process of its own, so stop the whole group.
    if (server?.pid !== undefined && server.exitCode === null) {
      const exited = once(server, "exit");
      process.kill(-server.pid);
      await exited;
    }
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  it("updates the page as messages are edited, without reloading it", async () => {
    const title = page.locator("h1");
    const overlay = page.locator("vite-error-overlay");
    await page.getByRole("button", { name: /^Switch to/ }).click();
    await expect.poll(() => title.innerText()).toMatch(/^Willkommen, /);
    // A reload would lose this, and the language.
    await page.evaluate("globalThis.notReloaded = true");

    await edit("translations/de.json", (text) => text.replace("Willkommen", "Servus"));
    await expect.poll(() => title.innerText(), { timeout: 10_000 }).toMatch(/^Servus, /);

    await edit("translations/de.json", (text) => text.replace("Servus, {$name}", "Hallo, {$who}"));
    await expect
      .poll(() => overlay.locator(".message-body").innerText(), { timeout: 10_000 })
      .toContain("$who");

    await edit("translations/de.json", (text) => text.replace("{$who}", "{$name}"));
    await expect.poll(() => title.innerText(), { timeout: 10_000 }).toMatch(/^Hallo, .*Ana/);
    await expect.poll(() => overlay.count()).toBe(0);

    expect(await page.evaluate("globalThis.notReloaded")).toBe(true);
  }, 60_000);
});
