import { getLocale } from "../../generated/l10n/web/runtime.js";

// The handle hook made the request's locale current.
export const load = () => ({ locale: getLocale() });
