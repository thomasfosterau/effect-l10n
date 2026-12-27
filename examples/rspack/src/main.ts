import * as m from "../generated/l10n/web/messages.js";
import { getLocale, localeName, locales, setLocale } from "../generated/l10n/web/runtime.js";

const other = locales.find((locale) => locale !== getLocale()) ?? getLocale();

const show = () => {
  document.body.textContent = [
    m.title({ name: "Ana" }),
    m.visits({ count: 3 }),
    m.switchTo({ language: localeName(getLocale(), { in: getLocale() }) }),
  ].join("\n");
};

show();
document.body.onclick = () => {
  setLocale(other, { reload: false });
  show();
};
