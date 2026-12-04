import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { memoryLayer } from "./memory";

describe("memoryLayer", () => {
  it.layer(memoryLayer({ "/a/b.txt": "one", "a/c/d.json": "{}" }))((scoped) => {
    scoped.effect("reads, lists, globs, writes and removes", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        assert.strictEqual(yield* fs.readFileString("/a/b.txt"), "one");
        assert.deepStrictEqual(yield* fs.readDirectory("/a"), ["b.txt", "c"]);
        assert.deepStrictEqual(yield* fs.glob("**/*.json", { root: "/a" }), ["c/d.json"]);
        assert.strictEqual((yield* fs.stat("/a/c")).type, "Directory");

        yield* fs.writeFileString("/a/e/f.txt", "two");
        yield* fs.makeDirectory("/a/empty", { recursive: true });
        assert.deepStrictEqual(yield* fs.readDirectory("/a"), ["b.txt", "c", "e", "empty"]);

        yield* fs.remove("/a/c", { recursive: true });
        assert.isFalse(yield* fs.exists("/a/c/d.json"));
        assert.isTrue(yield* fs.exists("/a/e/f.txt"));
        const missing = yield* Effect.flip(fs.readFileString("/a/c/d.json"));
        assert.strictEqual(missing.reason._tag, "NotFound");
        yield* fs.remove("/nowhere", { force: true });
      }),
    );
  });
});
