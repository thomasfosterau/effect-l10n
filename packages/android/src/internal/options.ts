// What both targets' options are made of.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A key that may be left out, and what it then is. */
export const withDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

const PackageName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/, { identifier: "PackageName" }),
);

const Identifier = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]\w*$/, { identifier: "KotlinIdentifier" }),
);

const Access = withDefault(Schema.Literals(["public", "internal"]), "public").annotateKey({
  description: "The accessors' visibility",
});

const ResourceFile = withDefault(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]*$/, { identifier: "ResourceFile" })),
  "strings",
).annotateKey({
  description: "The resource files' name, for a module that has a `strings.xml` of its own",
});

const ResourcePrefix = withDefault(
  Schema.String.check(Schema.isPattern(/^(?:[A-Za-z_]\w*)?$/, { identifier: "ResourcePrefix" })),
  "",
);

const BidiIsolation = withDefault(Schema.Literals(["default", "none"]), "default").annotateKey({
  description:
    "`default` wraps placeholders in Unicode isolates as the reference formatter does; `none` doesn't",
});

/** The schemas, by what they are of. */
export const Shared = {
  PackageName,
  Identifier,
  Access,
  ResourceFile,
  ResourcePrefix,
  BidiIsolation,
};
