// The data model of a message's resources: what a resource string holds,
// and the accessor's decisions down to them. `resources.ts` builds these
// from trees and each target renders them, so neither imports the other.
import type * as DataModel from "../../../messageformat/DataModel";
import * as Data from "effect/Data";
import type { Selector, World } from "./tree";
import type { Value } from "./values";

/** A value the accessor formats and passes as a string. */
export interface Arg {
  /** The declarations `expression` reads. */
  readonly declarations: ReadonlyArray<DataModel.Declaration>;
  readonly expression: DataModel.Expression;
  readonly value: Value;
}

/** Text, or the 1-based position of the argument that goes there. */
export type Segment = string | { readonly arg: number };

/** A resource string, which each target writes in its platform's syntax. */
export type Format = ReadonlyArray<Segment>;

/** What a resource holds: one format, or one per plural category. */
export type ResourceBody = Data.TaggedEnum<{
  Text: { readonly format: Format };
  Plural: {
    readonly selector: Selector;
    /** The 1-based position of the integer the plural rule reads, after `args`. */
    readonly countArg: number;
    readonly categories: ReadonlyArray<{ readonly category: string; readonly format: Format }>;
  };
}>;
export const ResourceBody = Data.taggedEnum<ResourceBody>();

/** One resource string: its key, the strings it reads, and its format. */
export interface Resource {
  readonly key: string;
  readonly args: ReadonlyArray<Arg>;
  /**
   * The numbers plural rules read, after `args`, where every locale's
   * resource is passed the same; otherwise a plural body's own selector.
   */
  readonly counts?: ReadonlyArray<Value>;
  readonly body: ResourceBody;
}

/** The accessor's decisions in one locale, down to resources. */
export type Dispatch = Data.TaggedEnum<{
  Unit: { readonly resource: Resource };
  Branch: {
    readonly selector: Selector;
    readonly branches: ReadonlyArray<{ readonly world: World; readonly tree: Dispatch }>;
  };
}>;
export const Dispatch = Data.taggedEnum<Dispatch>();
