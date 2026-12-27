// What the native targets share: a message's decisions and resources in each
// locale, before a target writes them in its platform's formats and code.
export { check, type Limits } from "./check";
export { dateSkeleton } from "./dates";
export { Dispatch, type Format, type Resource, ResourceBody } from "./dispatch";
export { coerceAll, evaluate, formatArgs, type Input, type Inputs, selectionOf } from "./evaluate";
export * as ListPatterns from "./listPatterns";
export { commentOf, namesOf } from "./naming";
export { literalOf, literalOr, pluralResolved, resolvedFor, resolvedOf } from "./numbers";
export { type Condition, type Relation, type Rule, rulesOf } from "./plurals";
export * as RelativeTime from "./relativeTime";
export {
  dispatchesOf,
  dispatchFor,
  markupOption,
  type ResourceOptions,
  resourcesOf,
  type Types,
  typesOf,
} from "./resources";
export { type Shared, shareResources } from "./shared";
export { type Selector, World } from "./tree";
export {
  isNumeric,
  isTemporal,
  OptionValue,
  type ParamType,
  paramType,
  resolveSelector,
  Value,
} from "./values";
