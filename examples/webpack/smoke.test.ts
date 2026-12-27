// Runs the bundle that `build` made over a stand-in for the page.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { expect, it } from "vite-plus/test";

it("shows the messages, and switches their language", async () => {
  const body: { textContent: string; onclick: () => void } = {
    textContent: "",
    onclick: () => undefined,
  };
  const bundle = await readFile(new URL("dist/main.js", import.meta.url), "utf8");
  runInNewContext(bundle, { document: { body }, Intl, URL, console });
  expect(body.textContent).toMatch(/^Welcome, .*Ana.*\nYou have been here .*3.* times\./);
  body.onclick();
  expect(body.textContent).toMatch(/^Willkommen, .*Ana.*\nSie waren .*3.*-mal hier\./);
});
