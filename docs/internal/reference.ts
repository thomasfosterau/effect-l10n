/** The config reference, `config.md`, from the schemas that decode a config. */
import { Options as AndroidOptions } from "@thomasfosterau/effect-l10n-android/AndroidTarget";
import { ComposeOptions } from "@thomasfosterau/effect-l10n-android/ComposeTarget";
import { Options as AppleOptions } from "@thomasfosterau/effect-l10n-apple/AppleTarget";
import { Options as WebOptions } from "@thomasfosterau/effect-l10n-web/WebTarget";
import { Config } from "@thomasfosterau/effect-l10n/Config";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as String from "effect/String";

/** A type as TypeScript writes it, short enough for a table. */
const typeOf = (ast: SchemaAST.AST): string =>
  Match.value(ast).pipe(
    Match.tag("Literal", ({ literal }) =>
      Predicate.isString(literal) ? `"${literal}"` : globalThis.String(literal),
    ),
    Match.tag("Union", ({ types }) => Array.join(Array.dedupe(Array.map(types, typeOf)), " | ")),
    Match.tag("Arrays", ({ elements, rest }) => {
      const items = Array.join(Array.dedupe(Array.map([...elements, ...rest], typeOf)), " | ");
      return `Array<${items}>`;
    }),
    Match.tag("Objects", (struct) =>
      Array.isReadonlyArrayNonEmpty(keysOf(struct))
        ? "object"
        : `Record<string, ${Array.join(
            Array.dedupe(
              Array.map([...struct.indexSignatures, ...struct.propertySignatures], ({ type }) =>
                typeOf(type),
              ),
            ),
            " | ",
          )}>`,
    ),
    Match.tag("TemplateLiteral", ({ parts }) =>
      Array.join(
        Array.map(parts, (part) =>
          SchemaAST.isLiteral(part) ? globalThis.String(part.literal) : `<${typeOf(part)}>`,
        ),
        "",
      ),
    ),
    Match.tag("Declaration", ({ annotations }) =>
      String.replace(/^an? /, "")(globalThis.String(annotations?.["expected"])),
    ),
    Match.orElse((other) => String.toLowerCase(other._tag)),
  );

const describes = (key: SchemaAST.PropertySignature): boolean =>
  Predicate.isString(key.type.context?.annotations?.["description"]);

/**
 * The keys to document of a struct, or of the one struct among a union's
 * members. A struct that describes none, such as `severities`, is a record of
 * keys documented elsewhere.
 */
const keysOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.PropertySignature> =>
  SchemaAST.isObjects(ast)
    ? Array.some(ast.propertySignatures, describes)
      ? ast.propertySignatures
      : []
    : SchemaAST.isUnion(ast)
      ? Array.flatMap(ast.types, keysOf)
      : [];

const code = (text: string): string => `\`${String.replaceAll("|", "\\|")(text)}\``;

const description = (key: SchemaAST.PropertySignature): string =>
  Option.getOrElse(
    Option.liftPredicate(Predicate.isString)(key.type.context?.annotations?.["description"]),
    () => `**${globalThis.String(key.name)} has no description**`,
  );

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Json));

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Whether a key may be left out, and what it is then. */
const fallbackOf = (key: SchemaAST.PropertySignature, value: Schema.Json): string =>
  SchemaAST.isOptional(key.type)
    ? "none"
    : !SchemaAST.isOptional(SchemaAST.toEncoded(key.type))
      ? "required"
      : Array.isReadonlyArrayNonEmpty(keysOf(key.type))
        ? "as below"
        : code(encodeJson(value));

/** A row per key, each struct's own keys after it, with defaults from `decoded`. */
const rows = (ast: SchemaAST.AST, decoded: Schema.Json, prefix = ""): ReadonlyArray<string> =>
  Array.flatMap(keysOf(ast), (key) => {
    const name = `${prefix}${globalThis.String(key.name)}`;
    const value = isRecord(decoded) ? (decoded[globalThis.String(key.name)] ?? null) : null;
    return [
      `| ${code(name)} | ${code(typeOf(key.type))} | ${fallbackOf(key, value)} | ${description(key)} |`,
      ...rows(key.type, value, `${name}.`),
    ];
  });

/** A schema's table; `required` gives the keys that have no default. */
const table = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  required: S["Encoded"],
) =>
  Schema.decodeEffect(schema)(required).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Json)),
    Effect.map((decoded) =>
      Array.join(
        [
          "| Key | Type | Default | Meaning |",
          "| --- | --- | --- | --- |",
          ...rows(schema.ast, decoded),
        ],
        "\n",
      ),
    ),
  );

/** The page, in Markdown. */
export const page = Effect.map(
  Effect.all(
    {
      config: table(Config, {
        sourceLocale: "en",
        locales: ["en"],
        catalogs: ["**/*.messages.ts"],
      }),
      web: table(WebOptions, {}),
      apple: table(AppleOptions, {}),
      android: table(AndroidOptions, { kotlin: { package: "com.example.l10n" } }),
      compose: table(ComposeOptions, {
        kotlin: { package: "com.example.l10n", resources: "com.example.resources" },
      }),
    },
    { concurrency: 1 },
  ),
  ({ config, web, apple, android, compose }) => `# Config

<!-- Generated from the config's schemas by docs/internal/reference.test.ts. Do not edit. -->

What \`effect-l10n.config.ts\` holds. \`defineConfig\` types it as you write it, and the compiler checks it again when it loads it: a mistake is a \`ConfigError\` that names the key. [Authoring](authoring.md) explains the keys at work, and [diagnostics](diagnostics.md) lists the codes \`severities\` takes.

## The project

${config}

## The web target

What \`web({ … })\` takes. See [the web target](web.md).

${web}

## The Apple target

What \`apple({ … })\` takes. See [the Apple target](apple.md).

${apple}

## The Android target

What \`android({ … })\` takes. See [the Android target](android.md).

${android}

## The Compose Multiplatform target

What \`compose({ … })\` takes. See [the Compose Multiplatform target](compose.md).

${compose}
`,
);
