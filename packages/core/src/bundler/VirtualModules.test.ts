import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as VirtualModules from "./VirtualModules";

const messages = VirtualModules.idOf("messages.js");

describe("resolve", () => {
  it("resolves a public name, whoever imports it", () => {
    const id = VirtualModules.resolve("virtual:effect-l10n/messages.js", Option.none());
    assert.deepStrictEqual(id, Option.some(messages));
    assert.deepStrictEqual(Option.flatMap(id, VirtualModules.fileOf), Option.some("messages.js"));
  });

  it("resolves relative imports between virtual modules, and only those", () => {
    const greeting = VirtualModules.idOf("messages/greeting.js");
    assert.deepStrictEqual(
      VirtualModules.resolve("./messages/greeting.js", Option.some(messages)),
      Option.some(greeting),
    );
    assert.deepStrictEqual(
      VirtualModules.resolve("../messages.js", Option.some(greeting)),
      Option.some(messages),
    );
    assert.isTrue(Option.isNone(VirtualModules.resolve("./a.js", Option.some("/src/main.js"))));
    assert.isTrue(Option.isNone(VirtualModules.resolve("effect", Option.some(messages))));
  });
});

describe("missing", () => {
  it("tells an unknown module from TypeScript output", () => {
    const files = Option.some({ "messages.ts": "" });
    assert.include(VirtualModules.missing("messages.js", files), `output: "js"`);
    assert.include(VirtualModules.missing("nothing.js", files), "is not one of");
  });
});
