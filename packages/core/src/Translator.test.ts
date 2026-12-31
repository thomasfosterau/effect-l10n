import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import { assert, describe, it } from "@effect/vitest";
import { memoryLayer } from "@thomasfosterau/effect-l10n-testing";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { MessageId } from "./Catalog";
import { Locale } from "./Locale";
import { Message } from "./Message";
import { parseResult } from "./messageformat/Parser";
import { Project, ProjectMessage } from "./Project";
import {
  File,
  hashContext,
  hashSource,
  type Origin,
  review,
  type State,
  Translation,
} from "./Translation";
import {
  fill,
  fillStream,
  gaps,
  type Request,
  review as reviewProject,
  save,
  Translator,
  TranslatorError,
} from "./Translator";

const locale = Schema.decodeSync(Locale);
const id = Schema.decodeSync(MessageId);
const ok = <A>(result: Result.Result<A, { readonly message: string }>): A =>
  Result.match(result, {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (value) => value,
  });
const parse = (source: string) => ok(parseResult(source));

const message = (key: string, source: string, options: Partial<Message> = {}) =>
  new ProjectMessage({
    id: key,
    message: new Message({ source, ...options }),
    model: parse(source),
  });

const translation = (
  key: string,
  tag: string,
  source: string,
  fields: {
    readonly state?: State;
    readonly sourceHash?: string;
    readonly contextHash?: string;
    readonly origin?: Origin;
    readonly file?: string;
  } = {},
) =>
  new Translation({
    messageId: id(key),
    locale: locale(tag),
    source,
    message: parse(source),
    state: "translated",
    ...fields,
  });

const en = locale("en");
const de = locale("de");

/** A project in `en` serving `de`, plus regional variants of `de` mapped to their parent. */
const project = (
  messages: ReadonlyArray<ProjectMessage>,
  translations: ReadonlyArray<Translation>,
  variants: Record.ReadonlyRecord<string, string> = {},
) => {
  const parents = Record.map(variants, (parent) => locale(parent));
  const chains = Record.map(parents, (parent, tag) => Array.make(locale(tag), parent, en));
  return new Project({
    sourceLocale: en,
    locales: [en, de, ...Array.map(Record.keys(parents), (tag) => locale(tag))],
    layers: [],
    variants: parents,
    fallbacks: { en: [en], de: [de, en], ...chains },
    messages,
    translations,
    diagnostics: [],
  });
};

const agent = { provider: "test", model: "model-1" };

/** Translates by tagging the text, and records every request. */
const recording = (
  reply: (request: Request) => string = (request) => `[${request.targetLocale}] ${request.text}`,
) => {
  const requests: Array<Request> = [];
  const translator = Translator.of({
    translate: (request) =>
      Effect.sync(() => {
        requests.push(request);
        return { text: reply(request), agent };
      }),
  });
  return { requests, translator };
};

describe("gaps", () => {
  it("finds missing and stale translations, and leaves reviewed and doNotTranslate alone", () => {
    const loaded = project(
      [
        message("greeting", "Hello"),
        message("farewell", "Goodbye"),
        message("brand", "Acme", { doNotTranslate: true }),
        message("title", "Welcome"),
        message("draft", "Draft"),
        message("save", "Save", { context: "A button" }),
      ],
      [
        translation("farewell", "de", "Auf Wiedersehen", {
          state: "new",
          sourceHash: hashSource("Bye"),
        }),
        translation("title", "de", "Willkommen", {
          state: "reviewed",
          sourceHash: hashSource("Hi"),
        }),
        translation("draft", "de", "Entwurf", { state: "stale" }),
        translation("save", "de", "Sparen", { state: "new", contextHash: hashContext() }),
      ],
    );
    assert.sameMembers(
      Array.map(gaps(loaded), (gap) => `${gap.kind} ${gap.locale} ${gap.messageId}`),
      ["missing de greeting", "stale de farewell", "stale de draft", "stale de save"],
    );
  });

  it("leaves a stale translation in a TypeScript module alone, since save can't write it", () => {
    const stale = { state: "new", sourceHash: hashSource("Hi") } as const;
    const inFile = (file: string) =>
      gaps(
        project(
          [message("greeting", "Hello")],
          [translation("greeting", "de", "Hallo", { ...stale, file })],
        ),
      );
    assert.lengthOf(inFile("de.json"), 1);
    assert.lengthOf(inFile("de.ts"), 0);
  });

  it("translates a regional variant's stale override from its parent's text", () => {
    const loaded = project(
      [message("colour", "Color")],
      [
        translation("colour", "de", "Farbe"),
        translation("colour", "de-AT", "Färbe", { state: "new", sourceHash: hashSource("Farb") }),
      ],
      { "de-AT": "de" },
    );
    const [gap] = gaps(loaded, ["de-AT"]);
    assert.strictEqual(gap?.kind, "stale");
    assert.strictEqual(gap?.basis, "Farbe");
  });
});

describe("review of a project", () => {
  const old = hashSource("Colr");
  const loaded = project(
    [message("colour", "Color")],
    [
      translation("colour", "de", "Farbe", {
        state: "final",
        sourceHash: hashSource("Color"),
        contextHash: hashContext(),
        file: "de.json",
      }),
      translation("colour", "de-AT", "Färbe", {
        state: "reviewed",
        sourceHash: old,
        file: "de-AT.json",
      }),
      translation("colour", "de-CH", "Farb", { state: "new", file: "de-CH.ts" }),
      translation("gone", "de", "Weg", { state: "new", file: "de.json" }),
    ],
    { "de-AT": "de", "de-CH": "de" },
  );

  it.effect("makes a stale one current, and leaves settled, TypeScript and orphaned ones", () =>
    Effect.gen(function* () {
      const { reviewed, diagnostics } = yield* reviewProject(loaded, { by: "ada" });
      assert.deepStrictEqual(diagnostics, []);
      assert.deepStrictEqual(
        Array.map(reviewed, (each) => [each.locale, each.state, each.sourceHash]),
        [["de-AT", "reviewed", hashSource("Farbe")]],
      );
    }),
  );
});

describe("fill", () => {
  it.effect("drafts each gap as new, with its basis's hash, its notes and its origin", () => {
    const { requests, translator } = recording();
    return Effect.gen(function* () {
      const loaded = project([message("greeting", "Hello {$name}", { description: "Header" })], []);
      const { drafts, diagnostics } = yield* fill(loaded);
      assert.deepStrictEqual(diagnostics, []);
      assert.strictEqual(requests[0]?.description, "Header");
      assert.strictEqual(requests[0]?.format, "messageformat");
      const [draft] = drafts;
      assert.strictEqual(draft?.source, "[de] Hello {$name}");
      assert.strictEqual(draft?.state, "new");
      assert.strictEqual(draft?.sourceHash, hashSource("Hello {$name}"));
      assert.deepStrictEqual(draft?.origin?.agent, agent);
      assert.deepStrictEqual(draft?.origin?.at, DateTime.makeUnsafe(0));
    }).pipe(Effect.provideService(Translator, translator));
  });

  it.effect("rejects a draft that reads a variable its source doesn't", () => {
    const { translator } = recording(() => "Hallo {$nom}");
    return Effect.gen(function* () {
      const { drafts, diagnostics } = yield* fill(project([message("greeting", "Hi {$name}")], []));
      assert.deepStrictEqual(drafts, []);
      assert.include(
        Array.map(diagnostics, (diagnostic) => diagnostic.code),
        "unknown-variable",
      );
    }).pipe(Effect.provideService(Translator, translator));
  });

  it.effect("reports a translator failure without failing the rest", () =>
    Effect.gen(function* () {
      const { drafts, diagnostics } = yield* fill(
        project([message("a", "A"), message("b", "B")], []),
      );
      assert.deepStrictEqual(
        Array.map(drafts, (draft) => draft.messageId),
        ["b"],
      );
      assert.deepStrictEqual(
        Array.map(diagnostics, (diagnostic) => [diagnostic.code, diagnostic.messageId]),
        [["translator-failed", "a"]],
      );
    }).pipe(
      Effect.provideService(Translator, {
        translate: (request) =>
          request.messageId === "a"
            ? Effect.fail(new TranslatorError({ details: "quota" }))
            : Effect.succeed({ text: "B!", agent }),
      }),
    ),
  );
});

describe("requests", () => {
  it.effect("carry what the project knows about the message", () => {
    const { requests, translator } = recording(() => "Hallo");
    const plural =
      ".input {$count :integer} .match $count one {{{$count} visit}} * {{{$count} visits}}";
    return Effect.gen(function* () {
      const loaded = project(
        [
          message("visits", plural, { screenshots: ["visits.png"], tags: ["home"] }),
          message("title", "Welcome"),
        ],
        [
          translation("title", "de", "Willkommen"),
          translation("title", "de-AT", "Servus", { state: "new", sourceHash: hashSource("Hi") }),
        ],
        { "de-AT": "de" },
      );
      yield* fill(loaded, {
        concurrency: 1,
        instructions: { all: "Keep it short.", locales: { "de-AT": "Use du." } },
      });
      assert.sameDeepMembers(requests, [
        {
          sourceLocale: "en",
          targetLocale: "de",
          text: plural,
          format: "messageformat",
          messageId: "visits",
          screenshots: ["visits.png"],
          tags: ["home"],
          plurals: [{ variable: "count", categories: ["one", "other"] }],
          instructions: "Keep it short.",
        },
        {
          sourceLocale: "en",
          targetLocale: "de-AT",
          text: "Willkommen",
          format: "messageformat",
          messageId: "title",
          previous: "Servus",
          instructions: "Keep it short.\n\nUse du.",
        },
      ]);
    }).pipe(Effect.provideService(Translator, translator));
  });
});

describe("fillStream", () => {
  it.effect("gives each draft as it arrives, whatever is still in flight", () =>
    Effect.gen(function* () {
      const first = yield* fillStream(
        project([message("slow", "Slow"), message("quick", "Quick")], []),
      ).pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(
        Array.flatMap(first, ({ drafts }) => Array.map(drafts, (draft) => draft.source)),
        ["Schnell"],
      );
    }).pipe(
      Effect.provideService(Translator, {
        translate: (request) =>
          request.messageId === "slow" ? Effect.never : Effect.succeed({ text: "Schnell", agent }),
      }),
    ),
  );
});

describe("review", () => {
  const at = DateTime.makeUnsafe(1_000);
  const draft = translation("greeting", "de", "Hallo", {
    state: "new",
    origin: { agent, at: DateTime.makeUnsafe(0) },
  });

  it("records an accepted draft as reviewed", () => {
    const reviewed = ok(review(draft, { by: "ada", at }));
    assert.strictEqual(reviewed.state, "reviewed");
    assert.strictEqual(reviewed.origin?.review?.outcome, "reviewed");
    assert.strictEqual(reviewed.origin?.review?.by, "ada");
  });

  it("records an edited draft as revised, with the new text", () => {
    const revised = ok(review(draft, { by: "ada", at, source: "Servus" }));
    assert.strictEqual(revised.source, "Servus");
    assert.strictEqual(revised.origin?.review?.outcome, "revised");
    assert.deepStrictEqual(revised.origin?.agent, agent);
  });

  it("fails on revised text that isn't MessageFormat 2", () => {
    assert.isTrue(Result.isFailure(review(draft, { by: "ada", at, source: "{oops" })));
  });
});

const readFile = Schema.decodeUnknownEffect(Schema.fromJsonString(File));
const writeFile = Schema.encodeEffect(Schema.fromJsonString(File));

describe("save", () => {
  it.layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))((scoped) => {
    scoped.effect("merges drafts into the locale's file and keeps their origin", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const file = path.join(dir, "de.json");
        yield* fs.writeFileString(
          file,
          '{ "locale": "de", "messages": { "title": "Willkommen" } }',
        );
        const origin = { agent, at: DateTime.makeUnsafe(0) };
        const draft = translation("greeting", "de", "Hallo", {
          state: "new",
          sourceHash: hashSource("Hello"),
          origin,
        });
        assert.deepStrictEqual(yield* save([draft], dir), [file]);
        const written = yield* readFile(yield* fs.readFileString(file));
        assert.deepStrictEqual(written.messages, {
          greeting: { source: "Hallo", state: "new", sourceHash: hashSource("Hello"), origin },
          title: "Willkommen",
        });
      }).pipe(Effect.scoped),
    );
  });

  it.layer(Layer.merge(memoryLayer({}), Path.layer))((scoped) => {
    scoped.effect.prop(
      "changes nothing in a file but the translation it is given",
      [File],
      ([before]) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.makeDirectory("/t", { recursive: true });
          yield* fs.writeFileString("/t/de.json", yield* writeFile(before));
          yield* save([translation("greeting", "de", "Hallo", { file: "de.json" })], "/t");
          const after = yield* readFile(yield* fs.readFileString("/t/de.json"));
          assert.deepStrictEqual(after, {
            ...before,
            locale: "de",
            messages: { ...before.messages, greeting: { source: "Hallo", state: "translated" } },
          });
        }),
    );
  });
});
