# Building a target

> [!WARNING]
> Experimental: the `Target` interface, the IR and the test kit may change in any release before 1.0.

A target turns a project's messages into files for one platform. The compiler parses, validates and lowers the messages; a target says what its platform can hold, writes the files, and reports what it can't. [`examples/target`](../examples/target) is a complete one, which writes i18next JSON, with its tests; copy it to start your own.

A target needs `@thomasfosterau/effect-l10n` and `effect`, both as peers if you publish it.

## The target

<!-- sample
import type * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import type * as Effect from "effect/Effect";

declare const problems: (message: Lowering.Message) => ReadonlyArray<Target.Unsupported>;
declare const files: (
  project: Lowering.Project,
  options: typeof Options.Type,
) => Effect.Effect<Target.FileTree, Target.TargetError>;
-->

```ts
// src/I18nextTarget.ts
import * as Target from "@thomasfosterau/effect-l10n/compiler/Target";
import * as Schema from "effect/Schema";

export const Options = Schema.Struct({ namespace: Schema.String });

export const target: Target.Target<typeof Options> = {
  name: "i18next",
  options: Options,
  capabilities: {
    selectors: "plural",
    maxSelectors: 1,
    hasExactKeys: false,
    functions: ["string", "number", "integer"],
    markup: "strip",
    hasAccessors: false,
  },
  check: (message) => problems(message),
  emit: (project, options) => files(project, options),
  accessors: (id) => [id],
};

export const i18next = Target.make(target);

// effect-l10n.config.ts: targets: [i18next({ namespace: "app" })]
```

| Field          | What it is                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | Its name in diagnostics, and its directory in the project's `outDir`                                                                                                                                                                    |
| `options`      | The schema its options decode with; a bad option fails the build with the schema's message                                                                                                                                              |
| `capabilities` | What its files can hold ([below](#capabilities))                                                                                                                                                                                        |
| `emit`         | An `Effect` of the files, as text by POSIX path. The same project must give the same bytes, so write no timestamps. Fail with a `TargetError`, such as when two messages need one name: the build reports it and runs the other targets |
| `check`        | Optional: what it can't express beyond what the capabilities say ([below](#reporting-what-it-cant-do))                                                                                                                                  |
| `accessors`    | Optional: what an app's code calls a message, so that the compiler can find [unused messages](authoring.md#unused-messages). Without it, no message in the project is reported                                                          |

## Capabilities

The capabilities decide how the compiler lowers a message before the target sees it. Put as much as the platform's own files can hold in them, and leave the rest to generated code, if the target has any.

| Capability     | Meaning                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `selectors`    | Which selectors its resources hold: `any`, `plural` (CLDR categories, as Android `<plurals>`), `none` |
| `maxSelectors` | How many resource selectors may nest; unbounded if absent                                             |
| `hasExactKeys` | Whether its plural resources hold exact numbers, such as `=0`                                         |
| `functions`    | The functions it formats natively, or `all`                                                           |
| `markup`       | Whether it `keep`s markup or `strip`s it                                                              |
| `hasAccessors` | Whether it generates accessor code, which takes what its resources can't                              |

A target without accessors has nowhere to put what its files can't hold, so the compiler reports each of those as an `unsupported-feature` error in the locale that needs it, and the target needn't.

## The lowered project

`emit` gets the locales, the source locale first, each one's fallback chain, and the messages sorted by ID. A message has its parameters, and for each locale:

- `plan`: what to format. A `Leaf` is a pattern. A `Switch` selects on a variable, and is `at` the `resource` or the `accessor`. A `Chain` tries its plans in order.
- `declarations`: the message's `.input` and `.local` declarations. A placeholder such as `{$count}` formats as its variable's declaration says.
- `preformat`: expressions the accessor formats ahead into new string parameters (`_0`, `_1`, …), which the patterns read in their place.

Three things are easy to miss:

- With `selectors: "plural"`, a plural `Switch` has a case for each of the locale's plural categories, `other` included. Each case is a `Chain` of its own pattern and the `*` one. The first pattern in a chain always matches, so take that.
- A message has a text in every locale the project serves. Where it isn't translated, that is the text it falls back to, and `from` says which locale it came from. Format it in the locale `Lowering.formatLocale` gives: English shown in a French app has English plurals, numbers, dates and direction. `Testing.compare` expects that of a case in a locale its message has no text in.
- `:integer` and `:percent` select by the digits they show, not the value: 1.5 as an `:integer` is 1, which is `one` in English. A platform that selects by the value differs on those.

`Plan.evaluate` is the reference semantics of a plan. The [`debug` target](compiler.md) writes the lowered project as JSON, which shows what `emit` receives.

## Reporting what it can't do

`check` gets each lowered message, and returns a `{ locale, feature }` for each thing the platform would format wrongly: a function option it doesn't have, or text that means something in its syntax. Name the feature as an author would recognise it, such as `ordinal selection on $place`. The compiler reports each as an `unsupported-feature` error, whose severity a project can [change](diagnostics.md).

Report rather than approximate: an author can reword a message they know about.

## Testing it

`@thomasfosterau/effect-l10n/compiler/Testing` compiles messages without a project on disk, in any test runner. The web, Apple and Android targets run it too.

**Check the files.** `Testing.emit` gives the files for some messages, to compare with golden files:

```ts
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";
import { target } from "./src/I18nextTarget";

it("emits the golden files", async () => {
  const files = await Effect.runPromise(
    Testing.emit(target, { namespace: "app" }, [
      { id: "greeting", locales: { en: "Hello, {$name}!", pl: "Cześć, {$name}!" } },
    ]),
  );
  await expect(files["pl/app.json"]).toMatchFileSnapshot("golden/pl/app.json");
});
```

**Check what they format.** `Testing.compare` formats each case with the target's output and with the reference formatter. `load` reads the emitted files and gives a function that formats with them, on the real platform if a test can run it, or by doing what the platform does:

<!-- sample
import type { FileTree } from "@thomasfosterau/effect-l10n/compiler/Target";

declare const format: (
  files: FileTree,
  id: string,
  locale: string,
  params: Testing.Params,
) => Effect.Effect<string>;
-->

```ts
import * as Testing from "@thomasfosterau/effect-l10n/compiler/Testing";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";
import { target } from "./src/I18nextTarget";

it("formats as the reference does", async () => {
  const report = await Effect.runPromise(
    Testing.compare(
      {
        target,
        options: { namespace: "app" },
        bidiIsolation: "none",
        load: ({ files }) =>
          Effect.succeed((id, locale, params) => format(files, id, locale, params)),
      },
      Testing.samples(),
    ).pipe(Effect.provide(Testing.reference)),
  );
  expect(report.mismatches).toEqual([]);
  expect(report.compared).toBeGreaterThan(400);
});
```

- `Testing.samples()` are plural-heavy messages in seven locales, which between them use every plural category. `Testing.conformance` reads cases from the [MessageFormat Working Group's test suite](https://github.com/unicode-org/message-format-wg/tree/main/test/tests). Add cases of your own for what is particular to the platform.
- A message that the compiler or `check` reports in a locale is skipped there. Assert on `compared` as well, or a target that reports everything passes.
- `bidiIsolation: "none"` is for a platform that doesn't isolate placeholders. The reference does by default, so that a name in Arabic doesn't reorder an English sentence.
- `params` changes a case's parameters to the types the target's accessors take, or skips a case they can't be called for.
