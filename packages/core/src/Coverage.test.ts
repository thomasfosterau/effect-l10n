import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MessageId } from "./Catalog";
import { make, statuses } from "./Coverage";
import { Locale } from "./Locale";
import { Message } from "./Message";
import { parseResult } from "./messageformat/Parser";
import { Project, ProjectMessage } from "./Project";
import { hashSource, type State, Translation } from "./Translation";

const locale = Schema.decodeSync(Locale);
const id = Schema.decodeSync(MessageId);
const parse = (source: string) =>
  Result.match(parseResult(source), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (message) => message,
  });

const translation = (tag: string, key: string, source: string, from: string, state: State) =>
  new Translation({
    messageId: id(key),
    locale: locale(tag),
    source,
    message: parse(source),
    state,
    sourceHash: hashSource(from),
  });

const message = (key: string, source: string, doNotTranslate = false) =>
  new ProjectMessage({
    id: key,
    message: new Message({ source, doNotTranslate }),
    model: parse(source),
  });

const chains = {
  en: ["en"],
  de: ["de", "en"],
  "de-AT": ["de-AT", "de", "en"],
  "en-AU": ["en-AU", "en-001", "en"],
};

const project = (translations: ReadonlyArray<Translation>) =>
  new Project({
    sourceLocale: locale("en"),
    locales: Array.map(Record.keys(chains), (tag) => locale(tag)),
    layers: [locale("en-001")],
    variants: { "de-AT": locale("de"), "en-AU": locale("en-001"), "en-001": locale("en") },
    fallbacks: Record.map(chains, ([first = "en", ...rest]) =>
      Array.make(locale(first), ...Array.map(rest, (tag) => locale(tag))),
    ),
    messages: [
      message("colour", "Color"),
      message("hello", "Hello"),
      message("bye", "Goodbye"),
      message("later", "Later"),
      message("brand", "Acme", true),
    ],
    translations,
    diagnostics: [],
  });

const counts = (translations: ReadonlyArray<Translation>, locales?: ReadonlyArray<string>) =>
  Array.map(make(project(translations), locales), (coverage) => [
    coverage.locale,
    {
      translated: coverage.translated,
      new: coverage.new,
      stale: coverage.stale,
      missing: coverage.missing,
    },
  ]);

const german = [
  translation("de", "colour", "Farbe", "Color", "reviewed"),
  translation("de", "hello", "Hallo", "Hello", "new"),
  translation("de", "bye", "Tschüss", "Bye", "final"),
];

describe("make", () => {
  it("counts each translatable message once, and leaves out the source locale", () => {
    assert.deepStrictEqual(counts(german, ["en", "de"]), [
      ["de", { translated: 1, new: 1, stale: 1, missing: 1 }],
    ]);
    const [de] = make(project(german), ["de"]);
    assert.strictEqual(de?.total, 4);
    assert.strictEqual(de?.percent, 50);
  });

  it("counts a regional variant by what it shows, its own or inherited", () => {
    const own = translation("de-AT", "bye", "Servus", "Tschüss", "translated");
    assert.deepStrictEqual(counts([...german, own], ["de-AT"]), [
      ["de-AT", { translated: 2, new: 1, stale: 0, missing: 1 }],
    ]);
  });

  it("counts source text a variant of the source language shows as translated", () => {
    const layer = translation("en-001", "colour", "Colour", "Colr", "translated");
    assert.deepStrictEqual(counts([layer], ["en-AU"]), [
      ["en-AU", { translated: 3, new: 0, stale: 1, missing: 0 }],
    ]);
  });
});

describe("statuses", () => {
  it("says which messages are behind each count", () => {
    assert.deepStrictEqual(
      Array.map(statuses(project(german), ["de"]), ({ messageId, status }) => [messageId, status]),
      [
        ["colour", "translated"],
        ["hello", "new"],
        ["bye", "stale"],
        ["later", "missing"],
      ],
    );
  });
});
