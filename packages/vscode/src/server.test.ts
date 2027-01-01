import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";
import { serverFor } from "./server";

describe("serverFor", () => {
  it("finds the server a project has installed", () => {
    expect(
      Option.getOrUndefined(serverFor(new URL("../package.json", import.meta.url).pathname)),
    ).toMatch(/language-service\/dist\/bin\.js$/);
  });
});
