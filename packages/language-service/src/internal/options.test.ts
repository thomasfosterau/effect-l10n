import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import { defaults, settingsOf } from "./options";

const report = Option.some({
  sourceLocale: "de",
  locales: ["de", "fr"],
  functions: ["shout"],
  messages: [],
});

describe("settingsOf", () => {
  it("takes what the editor leaves out from the config, and the rest from the editor", () => {
    expect(settingsOf(defaults, report)).toEqual({
      sourceLocale: "de",
      locales: ["de", "fr"],
      functions: ["shout"],
    });
    expect(settingsOf({ runConfig: true, locales: ["ar"], functions: [] }, report)).toEqual({
      sourceLocale: "de",
      locales: ["ar"],
      functions: [],
    });
  });

  it("previews in the source locale when there is no config to go by", () => {
    expect(settingsOf({ runConfig: false, sourceLocale: "fr" }, Option.none())).toEqual({
      sourceLocale: "fr",
      locales: ["fr"],
      functions: [],
    });
  });
});
