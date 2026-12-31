/**
 * `effect-l10n init`: works out what kind of project a directory holds, and
 * writes a config, a sample catalog and empty translations for it.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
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
export const TargetName = Schema.Literals(["web", "apple", "android"]);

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

/**
 * The `namespace` of an Android module, as its `build.gradle` has it:
 * `com.example.app`.
 *
 * @category models
 * @since 0.3.0
 */
export const AndroidNamespace = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/, {
    identifier: "AndroidNamespace",
    description: "a namespace such as com.example.app",
  }),
);

/**
 * @category models
 * @since 0.3.0
 */
export type AndroidNamespace = typeof AndroidNamespace.Type;

/**
 * The Android target was asked for or detected, and the module's namespace
 * is neither given nor in a build file.
 *
 * @category errors
 * @since 0.3.0
 */
export class AndroidNamespaceUnknown extends Schema.TaggedError<
  AndroidNamespaceUnknown,
  { readonly brand: unique symbol }
>()("AndroidNamespaceUnknown", {}) {
  override get message(): string {
    return "The Android target needs the module's namespace, and no build.gradle here has one; pass it with --android-namespace, or choose other targets with --target";
  }
}

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

/** The text of the build files in `root` and the modules directly under it. */
const gradleBuilds = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* Effect.forEach(
    ["build.gradle{,.kts}", "*/build.gradle{,.kts}"],
    (pattern) => fs.glob(pattern, { root }).pipe(Effect.orElseSucceed(() => [])),
    { concurrency: 1 },
  );
  return yield* Effect.forEach(
    Array.flatten(found),
    (file) => fs.readFileString(path.resolve(root, file)).pipe(Effect.orElseSucceed(() => "")),
    { concurrency: 1 },
  );
});

const androidPlugin = /\bcom\.android\.|\bplugins\.android\b|^\s*android\s*\{/m;
const applicationPlugin = /\bandroid\.application\b/;
const namespaceSetting = /^\s*namespace\s*=?\s*["']([\w.]+)["']/m;

/**
 * The `namespace` in the Android project's build files: the app module's, or
 * the only one there is. None when several modules could be meant.
 *
 * @category detecting
 * @since 0.3.0
 */
export const androidNamespace = Effect.fn("Init.androidNamespace")(function* (root: string) {
  const modules = Array.filterMap(yield* gradleBuilds(root), (text) =>
    Result.fromOption(
      Option.flatMap(Option.fromNullishOr(namespaceSetting.exec(text)?.[1]), (namespace) =>
        Schema.decodeOption(AndroidNamespace)(namespace),
      ).pipe(Option.map((namespace) => ({ namespace, app: applicationPlugin.test(text) }))),
      () => undefined,
    ),
  );

  const only = (candidates: typeof modules) =>
    Option.map(
      Option.filter(Array.head(candidates), () => candidates.length === 1),
      ({ namespace }) => namespace,
    );
  return Option.orElse(only(Array.filter(modules, ({ app }) => app)), () => only(modules));
});

/**
 * The platforms the project in `root` is for: Vite (a `vite.config.*` or a
 * `vite` dependency), Apple (`Package.swift` or an `.xcodeproj`) and Android
 * (a Gradle build with an Android plugin, or an `AndroidManifest.xml`).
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
      (found) => Array.some(found, Array.isArrayNonEmpty),
    );
  const pkg = yield* fs
    .readFileString(path.join(root, "package.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(PackageJson)), Effect.option);
  const viteDependency = Option.exists(pkg, (part) =>
    Record.has({ ...part.dependencies, ...part.devDependencies }, "vite"),
  );
  const vite = viteDependency || (yield* anyOf(["vite.config.{ts,mts,cts,js,mjs,cjs}"]));
  const apple = yield* anyOf(["Package.swift", "*.xcodeproj", "*.xcworkspace"]);
  const android =
    Array.some(yield* gradleBuilds(root), (text) => androidPlugin.test(text)) ||
    (yield* anyOf(["src/main/AndroidManifest.xml", "*/src/main/AndroidManifest.xml"]));

  return Array.getSomes([
    Option.liftPredicate("vite" as const, () => vite),
    Option.liftPredicate("apple" as const, () => apple),
    Option.liftPredicate("android" as const, () => android),
  ]);
});

/**
 * The targets for the platforms found: the web target for Vite, the Apple
 * target for Xcode and SwiftPM, the Android target for Android, and the web
 * target when nothing is found.
 *
 * @category detecting
 * @since 0.1.0
 */
export const targetsFor = (platforms: ReadonlyArray<Platform>): ReadonlyArray<TargetName> => {
  const targets = Array.getSomes([
    Option.liftPredicate("web" as const, () => Array.contains(platforms, "vite")),
    Option.liftPredicate("apple" as const, () => Array.contains(platforms, "apple")),
    Option.liftPredicate("android" as const, () => Array.contains(platforms, "android")),
  ]);
  return Array.isArrayEmpty(targets) ? ["web"] : targets;
};

/**
 * What `init` writes.
 *
 * - `sourceLocale`: the locale messages are written in.
 * - `locales`: every locale, the source among them.
 * - `targets`: the targets to configure.
 * - `androidNamespace`: the Android module's `namespace`, which the Android
 *   target needs. The accessors go in its `l10n` package.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options {
  readonly sourceLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly targets: ReadonlyArray<TargetName>;
  readonly translationModules?: boolean;
  readonly androidNamespace?: string;
}

const quote = (text: string) => Schema.encodeSync(Schema.fromJsonString(Schema.String))(text);

const imports: Record.ReadonlyRecord<TargetName, string> = {
  web: 'import { web } from "@thomasfosterau/effect-l10n-web/WebTarget";',
  apple: 'import { apple } from "@thomasfosterau/effect-l10n-apple/AppleTarget";',
  android: 'import { android } from "@thomasfosterau/effect-l10n-android/AndroidTarget";',
};

const callOf = (target: TargetName, { androidNamespace: namespace = "" }: Options): string =>
  target === "android"
    ? `android({ kotlin: { package: ${quote(`${namespace}.l10n`)}, namespace: ${quote(namespace)} } })`
    : `${target}({})`;

const Translation = Schema.fromJsonString(
  Schema.Struct({
    $schema: Schema.String,
    locale: Schema.String,
    messages: Schema.Record(Schema.String, Schema.String),
  }),
  { space: 2 },
);

const translationSchema = "../node_modules/@thomasfosterau/effect-l10n/schema/translations.json";

const catalogDir = (targets: ReadonlyArray<TargetName>) =>
  Array.contains(targets, "web") ? "src" : "l10n";

/**
 * The files `init` writes, relative to the project root: the config, a
 * sample catalog, and an empty translation file per locale besides the
 * source.
 */
const files = (
  options: Options,
  configFile = "effect-l10n.config.ts",
): Record.ReadonlyRecord<string, string> => {
  const locales = Array.dedupe([options.sourceLocale, ...options.locales]);
  const dir = catalogDir(options.targets);
  const config = Array.join(
    [
      'import { defineConfig } from "@thomasfosterau/effect-l10n/Config";',
      ...Array.map(options.targets, (target) => imports[target]),
      "",
      "export default defineConfig({",
      `  sourceLocale: ${quote(options.sourceLocale)},`,
      `  locales: [${Array.join(Array.map(locales, quote), ", ")}],`,
      `  catalogs: [${quote(`${dir}/**/*.messages.ts`)}],`,
      ...(options.translationModules === true
        ? ['  translations: { format: "json", dir: "translations", modules: true },']
        : []),
      `  targets: [${Array.join(
        Array.map(options.targets, (target) => callOf(target, options)),
        ", ",
      )}],`,
      "});",
      "",
    ],
    "\n",
  );
  const catalog = Array.join(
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
  return Record.fromEntries([
    [configFile, config],
    [`${dir}/app.messages.ts`, catalog],
    ...Array.map(
      Array.filter(locales, (locale) => locale !== options.sourceLocale),
      (locale): readonly [string, string] => [
        `translations/${locale}.json`,
        `${Schema.encodeSync(Translation)({ $schema: translationSchema, locale, messages: {} })}\n`,
      ],
    ),
  ]);
};

/**
 * Writes {@link files} under `root`, the config to `configFile`. It fails
 * with {@link ConfigExists} if the config is there, unless `force`, and with
 * {@link AndroidNamespaceUnknown} if the Android target lacks its namespace.
 * Other files that exist are kept. It returns the paths it wrote.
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
  if (Array.contains(options.targets, "android") && options.androidNamespace === undefined) {
    return yield* new AndroidNamespaceUnknown();
  }
  return yield* Effect.filter(
    Record.toEntries(files(options, configFile)),
    ([file, contents]) =>
      Effect.gen(function* () {
        const full = path.join(root, file);
        if (file !== configFile && (yield* fs.exists(full))) return false;
        yield* fs.makeDirectory(path.dirname(full), { recursive: true });
        yield* fs.writeFileString(full, contents);

        return true;
      }),
    { concurrency: 1 },
  ).pipe(Effect.map(Array.map(([file]) => file)));
});
