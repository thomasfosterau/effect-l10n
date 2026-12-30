// The generated Kotlin files: an object of accessors nested as the message
// IDs are, the support object they call, and their Compose variants.
import * as Lowering from "@thomasfosterau/effect-l10n/compiler/Lowering";
import {
  commentOf,
  formatLocalesOf,
  type Nested,
  namesOf,
  nest,
  resolveSelector,
  type Types,
  typesOf,
} from "@thomasfosterau/effect-l10n/compiler/internal/native";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Str from "effect/String";
import type { KotlinOptions } from "../AndroidTarget";
import {
  dispatchCode,
  indent,
  kotlinIdentifier,
  kotlinString,
  kotlinTypes,
  localizationName,
  type Scope,
} from "./kotlin";
import type { Compiled, Markers } from "./resources";
import { supportImports, supportSource } from "./support";

/** The objects a message's accessor is in, and its name. */
const pathOf = (id: string): readonly [ReadonlyArray<string>, string] => {
  const segments = id.split(".");
  return [
    Arr.map(Arr.dropRight(segments, 1), (s) => kotlinIdentifier(s, true)),
    kotlinIdentifier(Option.getOrElse(Arr.last(segments), () => id)),
  ];
};

/**
 * What Kotlin can call a message: its accessor, in whichever object. After
 * a dot, a keyword still needs its backticks.
 */
export const accessorNames = (id: string): ReadonlyArray<string> => {
  const [path, fn] = pathOf(id);
  return [Arr.isReadonlyArrayEmpty(path) ? `.${fn}` : Arr.join([...path, fn], ".")];
};

/** Two messages that become the same accessor. */
export const clashOf = (
  name: string,
  messages: ReadonlyArray<Lowering.Message>,
): Option.Option<string> => {
  const all = Arr.map(messages, ({ id }) => {
    const [path, fn] = pathOf(id);
    return { id, key: Arr.join([name, ...path, fn], ".") };
  });
  return Arr.findFirst(all, (each, i) =>
    Option.map(
      Arr.findFirst(Arr.take(all, i), (before) => before.key === each.key),
      (before) => `messages ${before.id} and ${each.id} both become ${each.key}`,
    ),
  );
};

/** What the accessors share. */
interface Context {
  readonly kotlin: KotlinOptions;
  readonly sourceLocale: string;
  readonly bidiIsolation: Scope["bidiIsolation"];
  /**
   * A class by its simple name, or its full one where an object named after
   * a message ID hides it.
   */
  readonly classOf: (name: string) => string;
}

const fullNames: R.ReadonlyRecord<string, string> = {
  String: "kotlin.String",
  Int: "kotlin.Int",
  Double: "kotlin.Double",
  List: "kotlin.collections.List",
  Instant: "java.time.Instant",
  Resources: "android.content.res.Resources",
  BigDecimal: "java.math.BigDecimal",
  RoundingMode: "java.math.RoundingMode",
  MeasureUnit: "android.icu.util.MeasureUnit",
  MeasureFormat: "android.icu.text.MeasureFormat",
  Regex: "kotlin.text.Regex",
};

const contextOf = (
  kotlin: KotlinOptions,
  sourceLocale: string,
  messages: ReadonlyArray<Lowering.Message>,
  bidiIsolation: Scope["bidiIsolation"],
): Context => {
  const objects = Arr.dedupe(Arr.flatMap(messages, ({ id }) => pathOf(id)[0]));
  return {
    kotlin,
    sourceLocale,
    bidiIsolation,
    classOf: (name) =>
      Arr.contains(objects, name)
        ? Option.getOrElse(R.get(fullNames, name), () => `${kotlin.namespace ?? kotlin.package}.R`)
        : name,
  };
};

/** Code with each class an object hides by its full name. */
const qualified = ({ classOf }: Context, code: string): string =>
  // String literals pass through whole, so only code is read for names.
  code.replaceAll(/"(?:[^"\\]|\\.)*"|(?<![\w.`])[A-Z]\w*/g, (token) =>
    token.startsWith('"') || !(R.has(fullNames, token) || token === "R") ? token : classOf(token),
  );

/** Text in a KDoc comment. */
const kdoc = (message: Lowering.Message): string =>
  Option.match(commentOf(message), {
    onNone: () => "",
    onSome: (text) => {
      const lines = Arr.map(
        text.replaceAll("*/", "*&#47;").replaceAll("/*", "/&#42;").split("\n"),
        Str.trimEnd,
      );
      return lines.length === 1
        ? `/** ${Arr.join(lines, "")} */\n`
        : `/**\n${Arr.join(
            Arr.map(lines, (line) => (line === "" ? " *\n" : ` * ${line}\n`)),
            "",
          )} */\n`;
    },
  });

const parametersOf = (
  message: Lowering.Message,
  types: Types,
  names: R.ReadonlyRecord<string, string>,
): ReadonlyArray<{ readonly name: string; readonly type: string }> =>
  Arr.map(message.params, (p) => {
    const key = p.name.normalize("NFC");
    return {
      name: names[key] ?? kotlinIdentifier(p.name),
      type: kotlinTypes[types[key] ?? "text"],
    };
  });

const signatureOf = (parameters: ReturnType<typeof parametersOf>): ReadonlyArray<string> =>
  Arr.map(parameters, ({ name, type }) => `${name}: ${type}`);

/** The accessor's code for each locale, those the same together. */
const bodyOf = (
  { message, locales, names, plurals }: Compiled,
  context: Context,
  types: Types,
  paramNames: R.ReadonlyRecord<string, string>,
): string => {
  const params = R.keys(types);
  const byLocale = R.map(locales, ({ dispatch }, locale) => {
    const lowered = message.locales[locale];
    const formatLocale = lowered === undefined ? locale : Lowering.formatLocale(lowered);
    const scope: Scope = {
      types,
      names: paramNames,
      support: `${context.kotlin.name}Support`,
      locale: formatLocale,
      isOwn: formatLocale === locale,
      resourceId: (key) =>
        `R.${Arr.contains(plurals, key) ? "plurals" : "string"}.${names[key] ?? key}`,
      isPlural: (key) => Arr.contains(plurals, key),
      bidiIsolation: context.bidiIsolation,
    };
    const declarations = lowered?.declarations ?? [];
    return dispatchCode(scope, dispatch, (selector) =>
      resolveSelector(declarations, params, selector.name),
    );
  });
  const codes = Arr.dedupe(R.values(byLocale));
  const sourceCode = byLocale[context.sourceLocale] ?? codes[0] ?? 'return ""';
  const others = Arr.filter(codes, (code) => code !== sourceCode);
  const localesOf = (code: string) =>
    Arr.filter(R.keys(byLocale), (locale) => byLocale[locale] === code);
  const body = Arr.isReadonlyArrayEmpty(others)
    ? sourceCode
    : `when (${localizationName}) {\n${Arr.join(
        Arr.map(
          others,
          (code) =>
            `    ${Arr.join(Arr.map(localesOf(code), kotlinString), ", ")} -> {\n${indent(code, 2)}\n    }\n`,
        ),
        "",
      )}    else -> {\n${indent(sourceCode, 2)}\n    }\n}`;
  const reads = new RegExp(`\\b${localizationName}\\b`).test(
    body.replaceAll(/"(?:[^"\\]|\\.)*"/g, ""),
  );
  return reads
    ? `val ${localizationName} = ${context.kotlin.name}Support.localization(res)\n${body}`
    : body;
};

interface Accessor extends Nested {
  readonly name: string;
  /** Its variant that reads the resources from the composition. */
  readonly composable: string;
}

const accessorOf =
  (context: Context) =>
  (compiled: Compiled): Accessor => {
    const { message } = compiled;
    const { access, name: root } = context.kotlin;
    const types = typesOf(message);
    const names = namesOf(message, kotlinIdentifier, ["res"]);
    const parameters = parametersOf(message, types, names);
    const [path, name] = pathOf(message.id);
    const code = `${access} fun ${name}(${Arr.join(["res: Resources", ...signatureOf(parameters)], ", ")}): String {\n${indent(
      bodyOf(compiled, context, types, names),
    )}\n}`;
    const receiver = Arr.join([root, ...path], ".");
    const args = ["LocalResources.current", ...Arr.map(parameters, (p) => p.name)];
    return {
      path,
      name,
      code: `${kdoc(message)}${qualified(context, code)}`,
      composable: `${kdoc(message)}@Composable
@ReadOnlyComposable
${access} fun ${receiver}.${name}(${Arr.join(signatureOf(parameters), ", ")}): String =
    ${name}(${Arr.join(args, ", ")})`,
    };
  };

const fileOf = (
  { package: name, namespace = name }: KotlinOptions,
  imports: ReadonlyArray<string>,
  usesR: boolean,
  body: string,
): string => {
  const all = Arr.sort(
    [...imports, ...(usesR && namespace !== name ? [`${namespace}.R`] : [])],
    Str.Order,
  );
  return `// Generated by effect-l10n. Do not edit.
package ${name}

${
  Arr.isReadonlyArrayEmpty(all)
    ? ""
    : `${Arr.join(
        Arr.map(all, (each) => `import ${each}\n`),
        "",
      )}\n`
}${body}
`;
};

/** The classes the accessors' code may name, by what it says to use them. */
const accessorImports: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bMeasureFormat\./, "android.icu.text.MeasureFormat"],
  [/\bMeasureUnit\./, "android.icu.util.MeasureUnit"],
  [/\bBigDecimal\(/, "java.math.BigDecimal"],
  [/\bRoundingMode\./, "java.math.RoundingMode"],
  [/: Instant\b/, "java.time.Instant"],
];

const importsIn = (code: string): ReadonlyArray<string> =>
  Arr.flatMap(accessorImports, ([pattern, name]) => (pattern.test(code) ? [name] : []));

/** The Kotlin files of a project's accessors. */
export const accessorFiles = (
  project: Lowering.Project,
  compiled: ReadonlyArray<Compiled>,
  kotlin: KotlinOptions,
  {
    markers,
    html,
    bidiIsolation,
  }: {
    readonly markers: Markers;
    readonly html: boolean;
    readonly bidiIsolation: Scope["bidiIsolation"];
  },
): R.ReadonlyRecord<string, string> => {
  const { name, access, compose } = kotlin;
  const context = contextOf(kotlin, project.sourceLocale, project.messages, bidiIsolation);
  const accessors = Arr.map(compiled, accessorOf(context));
  const objects = nest(
    accessors,
    (object, inside) => `${access} object ${object} {\n${indent(inside)}\n}`,
  );
  const directory = `kotlin/${kotlin.package.replaceAll(".", "/")}`;
  const zone = Option.fromUndefinedOr(project.timeZone);
  const body = `/** The app's messages${html ? ", as HTML for `Html.fromHtml`" : ""}, in the language \`res\` has them in. */
${access} object ${name} {
    /** The time zone for dates and times that don't name one, or \`null\` for ${Option.getOrElse(zone, () => "the device's")}. */
    ${access} var timeZone: java.time.ZoneId?
        get() = ${name}Support.timeZone
        set(value) {
            ${name}Support.timeZone = value
        }${objects === "" ? "" : `\n\n${indent(objects)}`}
}`;
  const support = supportSource({
    name,
    markers: {
      localization: `R.string.${markers.localization}`,
      categories: `R.plurals.${markers.categories}`,
    },
    locales: formatLocalesOf(project),
    timeZone: zone,
    html,
  });
  const composables = Arr.join(
    Arr.map(accessors, (a) => a.composable),
    "\n\n",
  );
  const files = {
    [`${directory}/${name}.kt`]: fileOf(
      kotlin,
      ["android.content.res.Resources", ...importsIn(objects)],
      objects.includes("R."),
      body,
    ),
    [`${directory}/${name}Support.kt`]: fileOf(kotlin, supportImports, true, support),
  };
  if (!compose) return files;
  const imports = [
    "androidx.compose.runtime.Composable",
    "androidx.compose.runtime.ReadOnlyComposable",
    "androidx.compose.ui.platform.LocalResources",
    ...importsIn(composables),
  ];
  return {
    ...files,
    [`${directory}/${name}Compose.kt`]: fileOf(kotlin, imports, false, composables),
  };
};
