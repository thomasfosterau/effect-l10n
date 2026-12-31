// Over a real directory, since a session goes by when files were written.
import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Debug from "../compiler/Debug";
import * as Config from "../Config";
import * as Message from "../Message";
import { ModuleLoadError } from "../ModuleLoader";
import * as Session from "./Session";

/** A project whose modules are made up, and which counts how often each is run. */
const scaffold = Effect.fnUntraced(function* (catalogs: readonly [string, ...Array<string>]) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped();
  yield* fs.makeDirectory(`${root}/src/shop`, { recursive: true });
  yield* fs.makeDirectory(`${root}/translations`);
  yield* fs.writeFileString(`${root}/effect-l10n.config.ts`, "");
  yield* fs.writeFileString(`${root}/src/shop/app.messages.ts`, "");
  yield* fs.writeFileString(`${root}/src/copy.ts`, "");
  // Old enough that a build can't have raced with them.
  yield* Effect.forEach(
    ["effect-l10n.config.ts", "src/shop/app.messages.ts", "src/copy.ts"],
    (file) => fs.utimes(`${root}/${file}`, 1000, 1000),
    { concurrency: 1 },
  );
  const runs = MutableRef.make<ReadonlyArray<string>>([]);
  const isBroken = MutableRef.make(false);
  const importModule = (file: string) =>
    Effect.sync((): Session.Loaded => {
      const name = file.slice(root.length + 1);
      MutableRef.update(runs, Array.append(name));
      if (name === "effect-l10n.config.ts") {
        const config = Config.defineConfig({
          sourceLocale: "en",
          locales: ["en"],
          catalogs,
          targets: [Debug.debug({})],
        });
        return { files: [file], exports: Result.succeed({ default: config }) };
      }
      return {
        files: [file, `${root}/src/copy.ts`],
        exports: MutableRef.get(isBroken)
          ? Result.fail(new ModuleLoadError({ file, details: "broken" }))
          : Result.succeed({ hello: Message.make("Hello") }),
      };
    });
  const session = yield* Session.make(
    {
      root,
      cwd: ".",
      config: "effect-l10n.config.ts",
      target: "debug",
      outDir: Option.none(),
      virtual: true,
      declarations: Option.none(),
    },
    importModule,
  );

  return { fs, root, session, isBroken, runs: Effect.sync(() => MutableRef.getAndSet(runs, [])) };
});

describe("Session", () => {
  it.layer(Session.platform, { excludeTestServices: true })((scoped) => {
    scoped.effect("refreshes only when a file has changed, running only its modules", () =>
      Effect.gen(function* () {
        const { fs, root, session, runs } = yield* scaffold(["src/**/*.messages.ts"]);
        const { state } = yield* session.refresh;
        assert.isTrue(Option.isSome(state.files));
        assert.deepStrictEqual(yield* runs, ["effect-l10n.config.ts", "src/shop/app.messages.ts"]);
        yield* session.refresh;
        assert.deepStrictEqual(yield* runs, []);
        yield* fs.writeFileString(`${root}/src/copy.ts`, "changed");
        yield* session.refresh;
        assert.deepStrictEqual(yield* runs, ["src/shop/app.messages.ts"]);
      }),
    );

    scoped.effect("tries a project that didn't load again, keeping its last output", () =>
      Effect.gen(function* () {
        const { fs, root, session, isBroken } = yield* scaffold(["src/**/*.messages.ts"]);
        yield* session.refresh;
        MutableRef.set(isBroken, true);
        yield* fs.writeFileString(`${root}/src/copy.ts`, "changed");
        const broken = (yield* session.refresh).state;
        assert.isTrue(Option.isSome(broken.problem));
        assert.isTrue(Option.isSome(broken.files));
        MutableRef.set(isBroken, false);
        assert.isTrue(Option.isNone((yield* session.refresh).state.problem));
      }),
    );

    scoped.effect("is affected by its own files and new ones, not by its output or packages", () =>
      Effect.gen(function* () {
        const { root, session, isBroken } = yield* scaffold(["src/**/*.messages.ts"]);
        yield* session.compile;
        const affecting = (isNewOrGone: boolean) =>
          Effect.filter(
            [
              "src/copy.ts",
              "translations/de.json",
              "src/main.ts",
              "src/page.html",
              "generated/l10n/debug/ir.json",
              "node_modules/a/index.ts",
            ],
            (file) => session.affects(`${root}/${file}`, isNewOrGone),
            { concurrency: 1 },
          );
        assert.deepStrictEqual(yield* affecting(false), ["src/copy.ts", "translations/de.json"]);
        const withNew = ["src/copy.ts", "translations/de.json", "src/main.ts"];
        assert.deepStrictEqual(yield* affecting(true), withNew);
        MutableRef.set(isBroken, true);
        yield* session.invalidate(`${root}/src/copy.ts`);
        yield* session.compile;
        assert.deepStrictEqual(yield* affecting(false), withNew);
      }),
    );

    scoped.effect("watches where catalogs may appear, but never the project's own directory", () =>
      Effect.gen(function* () {
        const nested = yield* scaffold(["src/**/*.messages.ts"]);
        yield* nested.session.refresh;
        assert.deepStrictEqual((yield* nested.session.inputs).catalogs, [
          `${nested.root}/src`,
          `${nested.root}/src/shop`,
        ]);
        const anywhere = yield* scaffold(["**/*.messages.ts"]);
        yield* anywhere.session.refresh;
        assert.deepStrictEqual((yield* anywhere.session.inputs).catalogs, [
          `${anywhere.root}/src/shop`,
        ]);
      }),
    );
  });
});
