import * as m from "virtual:effect-l10n/messages.js";
import {
  getLocale,
  localeName,
  locales,
  onLocaleChange,
  setLocale,
} from "virtual:effect-l10n/runtime.js";

const element = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`The page has no ${selector}`);
  return found;
};

const other = () => locales.find((locale) => locale !== getLocale()) ?? getLocale();

const render = () => {
  document.documentElement.lang = getLocale();
  element("h1").textContent = m.title({ name: "Ana" });
  element("p").textContent = m.visits({ count: 3 });
  element("button").textContent = m.switchTo({ language: localeName(other(), { in: other() }) });
};

element("button").onclick = () => setLocale(other(), { reload: false });
const stop = onLocaleChange(render);
render();

// An edited message runs this module again. A framework's components, such as
// Svelte's or React's, accept updates themselves.
import.meta.hot?.dispose(stop);
import.meta.hot?.accept();
