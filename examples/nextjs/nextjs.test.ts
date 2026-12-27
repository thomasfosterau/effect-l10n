// Checks the pages that `build` made with each bundler, then edits a copy of
// the example under `next dev`, and checks in Chromium that the page follows
// without reloading.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

const here = import.meta.dirname;
const executablePath = process.env["CHROMIUM_PATH"];

const freePort = async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
};

it.each([".next", ".next-webpack"])("prerenders each locale into %s", async (directory) => {
  const page = (locale: string) =>
    readFile(join(here, directory, "server/app", `${locale}.html`), "utf8");
  expect(await page("en")).toMatch(/<h1>Welcome, .*Ana.*You have been here/);
  expect(await page("de")).toMatch(/<h1>Willkommen, .*Ana.*Sie waren/);
});

describe.each(["turbopack", "webpack"])("next dev --%s", (bundler) => {
  let root: string;
  let server: ChildProcess;
  let browser: Browser;
  let page: Page;
  let output = "";

  const edit = async (change: (text: string) => string) => {
    const path = join(root, "translations/de.json");
    await writeFile(path, change(await readFile(path, "utf8")));
  };

  beforeAll(async () => {
    await mkdir(join(here, ".e2e"), { recursive: true });
    root = await mkdtemp(join(here, ".e2e", `${bundler}-`));
    for (const each of [
      "app",
      "app.messages.ts",
      "effect-l10n.config.ts",
      "next.config.ts",
      "package.json",
      "translations",
    ]) {
      await cp(join(here, each), join(root, each), { recursive: true });
    }
    const config = join(root, "next.config.ts");
    await writeFile(
      config,
      (await readFile(config, "utf8")).replace("dirname}/../..", "dirname}/../../../.."),
    );
    // Next.js adds to it.
    await writeFile(
      join(root, "tsconfig.json"),
      `{ "compilerOptions": { "strict": true, "jsx": "react-jsx" }, "include": ["app"] }`,
    );
    const port = await freePort();
    server = spawn(
      join(here, "node_modules/.bin/next"),
      ["dev", `--${bundler}`, "--hostname", "127.0.0.1", "--port", `${port}`],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"], detached: true },
    );
    for (const stream of [server.stdout, server.stderr]) {
      stream?.on("data", (chunk) => {
        output += String(chunk);
      });
    }
    const url = `http://127.0.0.1:${port}/de`;
    await vi
      .waitFor(() => fetch(url), { timeout: 60_000, interval: 200 })
      .catch((cause: unknown) => {
        throw new Error(`next dev did not start:\n${output}`, { cause });
      });
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath });
    page = await browser.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(url);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    // Next.js runs the server in a process of its own, so stop the group.
    if (server?.pid !== undefined && server.exitCode === null) {
      const exited = once(server, "exit");
      process.kill(-server.pid);
      await exited;
    }
    if (root !== undefined) await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("updates server and client components as messages are edited", async () => {
    const title = page.locator("h1");
    const visits = page.getByRole("button", { name: /mal hier|Besuche/ });
    await expect.poll(() => title.innerText(), { timeout: 20_000 }).toMatch(/^Willkommen, /);
    // A reload would lose this.
    await page.evaluate("globalThis.notReloaded = true");

    await edit((text) => text.replace("Willkommen", "Servus").replace("-mal hier", " Besuche"));
    await expect.poll(() => title.innerText(), { timeout: 20_000 }).toMatch(/^Servus, /);
    await expect.poll(() => visits.innerText(), { timeout: 20_000 }).toContain("Besuche");

    await edit((text) => text.replace("Servus, {$name}", "Hallo, {$who}"));
    await expect.poll(() => output, { timeout: 20_000 }).toContain("$who isn't a parameter");
    expect(await title.innerText()).toMatch(/^Servus, /);

    await edit((text) => text.replace("{$who}", "{$name}"));
    await expect.poll(() => title.innerText(), { timeout: 20_000 }).toMatch(/^Hallo, .*Ana/);
    expect(await page.evaluate("globalThis.notReloaded")).toBe(true);
  }, 120_000);
});
