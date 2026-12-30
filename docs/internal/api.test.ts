import { describe, expect, it } from "vite-plus/test";
import { page } from "./api";

const source = `/**
 * Things, made with \`Thing.make\`.
 *
 * @since 0.1.0
 */
import * as Schema from "effect/Schema";
`;

const declarations = `import * as Schema from "effect/Schema";
declare const Thing_base: Schema.Class<Thing>;
/**
 * A thing, from {@link make}.
 *
 * @category models
 * @since 0.1.0
 */
export declare class Thing extends Thing_base {}
/**
 * How big one is.
 *
 * @category models
 */
export declare const Size: Schema.Number;
/**
 * @category models
 */
export type Size = typeof Size.Type;
/**
 * Makes one.
 *
 * @category type-level
 */
export declare const make: () => Thing;
interface Hidden {}
export {};
`;

describe("page", () => {
  it("groups a module's exports by category, with their comments and declarations", () => {
    expect(page("Thing", source, declarations)).toBe(`# Thing

::: v-pre

Things, made with \`Thing.make\`.

\`\`\`ts
import * as Thing from "@thomasfosterau/effect-l10n/Thing";
\`\`\`

## Models

### Thing

A thing, from \`make\`.

\`\`\`ts
const Thing_base: Schema.Class<Thing>;

class Thing extends Thing_base {}
\`\`\`

### Size

How big one is.

\`\`\`ts
const Size: Schema.Number;

type Size = typeof Size.Type;
\`\`\`

## Type level

### make

Makes one.

\`\`\`ts
const make: () => Thing;
\`\`\`

:::`);
  });
});
