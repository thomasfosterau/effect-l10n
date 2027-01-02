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
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type { KotlinOptions } from "../AndroidTarget";
import {
  android,
  dispatchCode,
  indent,
  kotlinIdentifier,
  kotlinString,
  kotlinTypes,
  localizationName,
  type Scope,
} from "./kotlin";
import { repeated } from "./names";
import type { Compiled, Markers } from "./resources";
import { supportImports, supportSource } from "./support";

/** The objects a message's accessor is in, and its name. */
export const pathOf = (id: string): readonly [ReadonlyArray<string>, string] => {
  const segments = id.split(".");
  return [
    Array.map(Array.dropRight(segments, 1), (text) => kotlinIdentifier(text, true)),
    kotlinIdentifier(Option.getOrElse(Array.last(segments), () => id)),
  ];
};

/**
 * What Kotlin can call a message: its accessor, in whichever object. After
 * a dot, a keyword still needs its backticks.
 */
export const accessorNames = (id: string): ReadonlyArray<string> => {
  const [path, fn] = pathOf(id);
  return [Array.isReadonlyArrayEmpty(path) ? `.${fn}` : Array.join([...path, fn], ".")];
};

/** Two messages that become the same accessor. */
export const clashOf = (
  name: string,
  messages: ReadonlyArray<Lowering.Message>,
): Option.Option<string> => {
  const all = Array.map(messages, ({ id }) => {
    const [path, fn] = pathOf(id);
    return { id, key: Array.join([name, ...path, fn], ".") };
  });
  return Option.map(
    repeated(all, ({ key }) => key),
    ([before, each]) => `messages ${before.id} and ${each.id} both become ${each.key}`,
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

const fullNames: Record.ReadonlyRecord<string, string> = {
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
  const objects = Array.dedupe(Array.flatMap(messages, ({ id }) => pathOf(id)[0]));
  return {
    kotlin,
    sourceLocale,
    bidiIsolation,
    classOf: (name) =>
      Array.contains(objects, name)
        ? Option.getOrElse(
            Record.get(fullNames, name),
            () => `${kotlin.namespace ?? kotlin.package}.R`,
          )
        : name,
  };
};

/** Code with each class an object hides by its full name. */
const qualified = ({ classOf }: Context, code: string): string =>
  // String literals pass through whole, so only code is read for names.
  code.replaceAll(/"(?:[^"\\]|\\.)*"|(?<![\w.`])[A-Z]\w*/g, (token) =>
    token.startsWith('"') || !(Record.has(fullNames, token) || token === "R")
      ? token
      : classOf(token),
  );

/** Text in a KDoc comment. */
export const kdoc = (message: Lowering.Message): string =>
  Option.match(commentOf(message), {
    onNone: () => "",
    onSome: (text) => {
      const lines = Array.map(
        text.replaceAll("*/", "*&#47;").replaceAll("/*", "/&#42;").split("\n"),
        String.trimEnd,
      );
      return lines.length === 1
        ? `/** ${Array.join(lines, "")} */\n`
        : `/**\n${Array.join(
            Array.map(lines, (line) => (line === "" ? " *\n" : ` * ${line}\n`)),
            "",
          )} */\n`;
    },
  });

export const parametersOf = (
  message: Lowering.Message,
  types: Types,
  names: Record.ReadonlyRecord<string, string>,
): ReadonlyArray<{ readonly name: string; readonly type: string }> =>
  Array.map(message.params, (param) => {
    const key = param.name.normalize("NFC");
    return {
      name: names[key] ?? kotlinIdentifier(param.name),
      type: kotlinTypes[types[key] ?? "text"],
    };
  });

export const signatureOf = (parameters: ReturnType<typeof parametersOf>): ReadonlyArray<string> =>
  Array.map(parameters, ({ name, type }) => `${name}: ${type}`);

/** An accessor's code for each locale, those the same together. */
export const bodyOf = (
  { message, locales, plurals }: Compiled,
  context: Pick<Scope, "platform" | "support" | "resourceId" | "bidiIsolation"> & {
    readonly sourceLocale: string;
  },
  types: Types,
  paramNames: Record.ReadonlyRecord<string, string>,
): string => {
  const params = Record.keys(types);
  const byLocale = Record.map(locales, ({ dispatch }, locale) => {
    const lowered = message.locales[locale];
    const formatLocale = lowered === undefined ? locale : Lowering.formatLocale(lowered);
    const scope: Scope = {
      platform: context.platform,
      types,
      names: paramNames,
      support: context.support,
      locale: formatLocale,
      isOwn: formatLocale === locale,
      resourceId: context.resourceId,
      isPlural: (key) => Array.contains(plurals, key),
      bidiIsolation: context.bidiIsolation,
    };
    const declarations = lowered?.declarations ?? [];
    return dispatchCode(scope, dispatch, (selector) =>
      resolveSelector(declarations, params, selector.name),
    );
  });
  const codes = Array.dedupe(Record.values(byLocale));
  const sourceCode = byLocale[context.sourceLocale] ?? codes[0] ?? 'return ""';
  const others = Array.filter(codes, (code) => code !== sourceCode);
  const localesOf = (code: string) =>
    Array.filter(Record.keys(byLocale), (locale) => byLocale[locale] === code);
  return Array.isReadonlyArrayEmpty(others)
    ? sourceCode
    : `when (${localizationName}) {\n${Array.join(
        Array.map(
          others,
          (code) =>
            `    ${Array.join(Array.map(localesOf(code), kotlinString), ", ")} -> {\n${indent(code, 2)}\n    }\n`,
        ),
        "",
      )}    else -> {\n${indent(sourceCode, 2)}\n    }\n}`;
};

/** An Android accessor's body, which finds the localization its resources are in. */
const androidBodyOf = (
  compiled: Compiled,
  { kotlin, sourceLocale, bidiIsolation }: Context,
  types: Types,
  paramNames: Record.ReadonlyRecord<string, string>,
): string => {
  const support = `${kotlin.name}Support`;
  const body = bodyOf(
    compiled,
    {
      platform: android,
      support,
      sourceLocale,
      bidiIsolation,
      resourceId: (key) =>
        `R.${Array.contains(compiled.plurals, key) ? "plurals" : "string"}.${compiled.names[key] ?? key}`,
    },
    types,
    paramNames,
  );
  const reads = new RegExp(`\\b${localizationName}\\b`).test(
    body.replaceAll(/"(?:[^"\\]|\\.)*"/g, ""),
  );
  return reads ? `val ${localizationName} = ${support}.localization(res)\n${body}` : body;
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
    const code = `${access} fun ${name}(${Array.join(["res: Resources", ...signatureOf(parameters)], ", ")}): String {\n${indent(
      androidBodyOf(compiled, context, types, names),
    )}\n}`;
    const receiver = Array.join([root, ...path], ".");
    const args = [
      "LocalResources.current",
      ...Array.map(parameters, (parameter) => parameter.name),
    ];
    return {
      path,
      name,
      code: `${kdoc(message)}${qualified(context, code)}`,
      composable: `${kdoc(message)}@Composable
@ReadOnlyComposable
${access} fun ${receiver}.${name}(${Array.join(signatureOf(parameters), ", ")}): String =
    ${name}(${Array.join(args, ", ")})`,
    };
  };

const fileOf = (
  { package: name, namespace = name }: KotlinOptions,
  imports: ReadonlyArray<string>,
  usesR: boolean,
  body: string,
): string => {
  const all = Array.sort(
    [...imports, ...(usesR && namespace !== name ? [`${namespace}.R`] : [])],
    String.Order,
  );
  return `// Generated by effect-l10n. Do not edit.
package ${name}

${
  Array.isReadonlyArrayEmpty(all)
    ? ""
    : `${Array.join(
        Array.map(all, (each) => `import ${each}\n`),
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
  Array.flatMap(accessorImports, ([pattern, name]) => (pattern.test(code) ? [name] : []));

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
): Record.ReadonlyRecord<string, string> => {
  const { name, access, compose } = kotlin;
  const context = contextOf(kotlin, project.sourceLocale, project.messages, bidiIsolation);
  const accessors = Array.map(compiled, accessorOf(context));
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
  const composables = Array.join(
    Array.map(accessors, (accessor) => accessor.composable),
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
