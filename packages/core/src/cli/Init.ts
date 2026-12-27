/**
 * `effect-l10n init`: works out what kind of project a directory holds, and
 * writes a config, a sample catalog and empty translations for it.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";

/**
 * A kind of project `init` recognises.
 *
 * @category models
 * @since 0.1.0
 */
export type Platform = "vite" | "apple" | "android";

/**
 * A target `init` can configure.
 *
 * @category models
 * @since 0.1.0
 */
export const TargetName = Schema.Literals(["web", "apple"]);

/**
 * @category models
 * @since 0.1.0
 */
export type TargetName = typeof TargetName.Type;

/**
 * The config file already exists; `--force` overwrites it.
 *
 * @category errors
 * @since 0.1.0
 */
export class ConfigExists extends Schema.TaggedError<
  ConfigExists,
  { readonly brand: unique symbol }
>()("ConfigExists", { file: Schema.String }) {
  override get message(): string {
    return `${this.file} already exists; pass --force to overwrite it`;
  }
}

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

/**
 * The platforms the project in `root` is for: Vite (a `vite.config.*` or a
 * `vite` dependency), Apple (`Package.swift` or an `.xcodeproj`) and Android
 * (a Gradle build).
 *
 * @category detecting
 * @since 0.1.0
 */
export const detect = Effect.fn("Init.detect")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const anyOf = (patterns: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(
        patterns,
        (pattern) => fs.glob(pattern, { root }).pipe(Effect.orElseSucceed(() => [])),
        {
          concurrency: 1,
        },
      ),
      (found) => Arr.some(found, Arr.isArrayNonEmpty),
    );
  const pkg = yield* fs
    .readFileString(path.join(root, "package.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(PackageJson)), Effect.option);
  const viteDependency = Option.exists(pkg, (p) =>
    R.has({ ...p.dependencies, ...p.devDependencies }, "vite"),
  );
  const vite = viteDependency || (yield* anyOf(["vite.config.{ts,mts,cts,js,mjs,cjs}"]));
  const apple = yield* anyOf(["Package.swift", "*.xcodeproj", "*.xcworkspace"]);
  const android = yield* anyOf([
    "settings.gradle",
    "settings.gradle.kts",
    "build.gradle",
    "build.gradle.kts",
    "*/src/main/AndroidManifest.xml",
  ]);
  return Arr.getSomes([
    Option.liftPredicate("vite" as const, () => vite),
    Option.liftPredicate("apple" as const, () => apple),
    Option.liftPredicate("android" as const, () => android),
  ]);
});

/**
 * The targets for the platforms found: the web target for Vite, the Apple
 * target for Xcode and SwiftPM, and the web target when nothing is found.
 * Android's needs a package name, which nothing here can tell.
 *
 * @category detecting
 * @since 0.1.0
 */
export const targetsFor = (platforms: ReadonlyArray<Platform>): ReadonlyArray<TargetName> => {
  const targets = Arr.getSomes([
    Option.liftPredicate("web" as const, () => Arr.contains(platforms, "vite")),
    Option.liftPredicate("apple" as const, () => Arr.contains(platforms, "apple")),
  ]);
  return Arr.isArrayEmpty(targets) ? ["web"] : targets;
};

/**
 * What `init` writes.
 *
 * - `sourceLocale`: the locale messages are written in.
 * - `locales`: every locale, the source among them.
 * - `targets`: the targets to configure.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options {
  readonly sourceLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly targets: ReadonlyArray<TargetName>;
  readonly translationModules?: boolean;
}

const imports: R.ReadonlyRecord<TargetName, string> = {
  web: 'import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";',
  apple: 'import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";',
};

const calls: R.ReadonlyRecord<TargetName, string> = {
  web: "web({})",
  apple: "apple({})",
};

const Translation = Schema.fromJsonString(
  Schema.Struct({
    $schema: Schema.String,
    locale: Schema.String,
    messages: Schema.Record(Schema.String, Schema.String),
  }),
  { space: 2 },
);

const translationSchema = "../node_modules/@thomasfosterau/effect-l10n/schema/translations.json";

const quote = (text: string) => Schema.encodeSync(Schema.fromJsonString(Schema.String))(text);

const catalogDir = (targets: ReadonlyArray<TargetName>) =>
  Arr.contains(targets, "web") ? "src" : "l10n";

/**
 * The files `init` writes, relative to the project root: the config, a
 * sample catalog, and an empty translation file per locale besides the
 * source.
 */
const files = (
  options: Options,
  configFile = "effect-l10n.config.ts",
): R.ReadonlyRecord<string, string> => {
  const locales = Arr.dedupe([options.sourceLocale, ...options.locales]);
  const dir = catalogDir(options.targets);
  const config = Arr.join(
    [
      'import { defineConfig } from "@thomasfosterau/effect-l10n/Config";',
      ...Arr.map(options.targets, (t) => imports[t]),
      "",
      "export default defineConfig({",
      `  sourceLocale: ${quote(options.sourceLocale)},`,
      `  locales: [${Arr.join(Arr.map(locales, quote), ", ")}],`,
      `  catalogs: [${quote(`${dir}/**/*.messages.ts`)}],`,
      ...(options.translationModules === true
        ? ['  translations: { format: "json", dir: "translations", modules: true },']
        : []),
      `  targets: [${Arr.join(
        Arr.map(options.targets, (t) => calls[t]),
        ", ",
      )}],`,
      "});",
      "",
    ],
    "\n",
  );
  const catalog = Arr.join(
    [
      'import * as Message from "@thomasfosterau/effect-l10n/Message";',
      "",
      'export const greeting = Message.make("Hello, {$name}!", {',
      '  description: "Greets the signed-in user by name.",',
      "});",
      "",
      "export const items = Message.make(",
      '  ".input {$count :integer} .match $count one {{{$count} item}} * {{{$count} items}}",',
      '  { description: "How many items are in the basket." },',
      ");",
      "",
    ],
    "\n",
  );
  return R.fromEntries([
    [configFile, config],
    [`${dir}/app.messages.ts`, catalog],
    ...Arr.map(
      Arr.filter(locales, (l) => l !== options.sourceLocale),
      (locale): readonly [string, string] => [
        `translations/${locale}.json`,
        `${Schema.encodeSync(Translation)({ $schema: translationSchema, locale, messages: {} })}\n`,
      ],
    ),
  ]);
};

/**
 * Writes {@link files} under `root`, the config to `configFile`. It fails
 * with {@link ConfigExists} if the config is there, unless `force`; other
 * files that exist are kept. It returns the paths it wrote.
 *
 * @category scaffolding
 * @since 0.1.0
 */
export const write = Effect.fn("Init.write")(function* (
  root: string,
  options: Options,
  force: boolean,
  configFile = "effect-l10n.config.ts",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!force && (yield* fs.exists(path.join(root, configFile)))) {
    return yield* new ConfigExists({ file: configFile });
  }
  return yield* Effect.filter(
    R.toEntries(files(options, configFile)),
    ([file, contents]) =>
      Effect.gen(function* () {
        const full = path.join(root, file);
        if (file !== configFile && (yield* fs.exists(full))) return false;
        yield* fs.makeDirectory(path.dirname(full), { recursive: true });
        yield* fs.writeFileString(full, contents);
        return true;
      }),
    { concurrency: 1 },
  ).pipe(Effect.map(Arr.map(([file]) => file)));
});
