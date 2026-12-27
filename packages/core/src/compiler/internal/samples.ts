// The messages a target is compared with the reference formatter on: what
// goes wrong is mostly plural selection, so they are plural-heavy, in
// locales that between them use every plural category.
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as R from "effect/Record";
import type { Case, Params } from "../Testing";

const locales = ["en", "fr", "ru", "pl", "ar", "cy", "ja"];

const numbers = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 25, 100, 101, 102, 1000000,
];

const day = DateTime.toDateUtc(DateTime.makeUnsafe("2006-01-02T12:00:00Z"));

/** Plural-heavy messages, and the parameters for a number. */
const messages: ReadonlyArray<readonly [string, (n: number) => Params]> = [
  // What any target can hold: one plural selector, no exact keys, no options.
  ["Hello, {$name}!", (n) => ({ name: `Ana ${n}` })],
  ["{$count :integer} / {$count :number}", (count) => ({ count })],
  [
    ".input {$count :integer} .match $count one {{{$count} item in {$place}}} * {{{$count} items in {$place}}}",
    (count) => ({ count, place: "the cart" }),
  ],
  [
    ".input {$count :integer} .match $count 0 {{none}} one {{one: {$count}}} * {{{$count} items}}",
    (count) => ({ count }),
  ],
  [
    ".input {$count :integer} .match $count 1 {{exactly one}} one {{one-ish {$count}}} few {{a few}} * {{other}}",
    (count) => ({ count: count + 0.5 }),
  ],
  [
    ".input {$g :string} .input {$count :integer} .match $g $count male one {{he: one}} male * {{he: {$count}}} female * {{she}} * one {{one}} * * {{other}}",
    (count) => ({ count, g: ["male", "female", "x"][count % 3] ?? "x" }),
  ],
  [
    ".input {$a :integer} .input {$b :integer} .match $a $b one one {{1/1 {$a} {$b}}} one * {{1/* {$b}}} * one {{*/1 {$a}}} few few {{few/few}} * * {{{$a} and {$b}}}",
    (n) => ({ a: n, b: (n * 7) % 13 }),
  ],
  [
    ".local $c = {$count :integer} .match $c * {{{#b}{$c}{/b} at {$d :date length=long}, {$amount :currency currency=EUR}}}",
    (count) => ({ count, d: day, amount: 3.5 }),
  ],
  [
    "Hello, {$name}! {#i}You have{/i} {$count :integer} {$count :percent} 100%",
    (count) => ({ count, name: "Ana" }),
  ],
  [
    ".input {$count :integer} .local $m = {$count :offset subtract=1} .match $m one {{{$m} more}} * {{{$m :number minimumFractionDigits=2} more}}",
    (count) => ({ count }),
  ],
  [
    ".input {$x :number select=exact} .match $x 1 {{one exactly}} 2 {{two exactly}} * {{{$x} {|literal|} {$missing}}}",
    (x) => ({ x }),
  ],
  [
    ".input {$n :number select=ordinal} .match $n 1 {{first}} zero {{{$n}: zero}} one {{{$n}: one}} two {{{$n}: two}} few {{{$n}: few}} many {{{$n}: many}} * {{{$n}: other}}",
    (n) => ({ n }),
  ],
  // Halves: 1 shows as 1.0, 1.5 as 1.5.
  [
    ".input {$n :number minimumFractionDigits=1} .match $n 1.0 {{exactly 1.0}} zero {{zero {$n}}} one {{one {$n}}} two {{two}} few {{few {$n}}} many {{many {$n}}} * {{other {$n}}}",
    (n) => ({ n: n / 2 }),
  ],
  [
    ".input {$n :number maximumSignificantDigits=2} .match $n one {{one {$n}}} few {{few {$n}}} many {{many}} * {{other {$n}}}",
    (n) => ({ n: n * 1.25 }),
  ],
  [
    ".input {$c :integer} .input {$x :number minimumFractionDigits=1} .match $c $x one one {{{$c}/{$x}: one one}} one * {{one *}} * one {{* one {$x}}} * few {{* few}} * * {{{$c}/{$x}}}",
    (n) => ({ c: n, x: n % 3 === 0 ? n + 0.5 : n }),
  ],
  [
    ".input {$g :string} .input {$n :integer select=ordinal} .match $g $n f one {{she: one}} f * {{she: {$n}}} * two {{two}} * * {{{$n}}}",
    (n) => ({ g: n % 2 === 0 ? "f" : "x", n }),
  ],
  // Percentages select by the digits they show: 1.49% as 1, 1.5% as 2.
  [
    ".input {$p :percent} .match $p 0 {{none}} zero {{zero {$p}}} one {{one {$p}}} two {{two {$p}}} few {{few {$p}}} many {{many {$p}}} * {{{$p} of it}}",
    (n) => ({ p: n / 100 }),
  ],
  [
    ".input {$p :percent} .match $p one {{one {$p}}} * {{{$p} of it}}",
    (n) => ({ p: (n + 0.49) / 100 }),
  ],
  [
    ".input {$p :percent maximumFractionDigits=1} .match $p 1.5 {{exactly 1.5}} one {{one {$p}}} few {{few {$p}}} * {{{$p} of it}}",
    (n) => ({ p: (n + 0.5) / 100 }),
  ],
  [
    ".input {$c :integer} .input {$p :percent} .match $p $c one one {{one of one}} one * {{one of {$c}}} * one {{{$p} of one}} * * {{{$p} of {$c}}}",
    (n) => ({ c: n, p: (n % 3) / 100 }),
  ],
];

/** Every message in every locale with every number. */
export const samples = (): ReadonlyArray<Case> =>
  Arr.flatMap(messages, ([text, paramsOf], i) => {
    const source = {
      id: `sample${i}`,
      locales: R.fromEntries(Arr.map(locales, (locale) => [locale, text] as const)),
    };
    return Arr.flatMap(locales, (locale) =>
      Arr.map(numbers, (n): Case => ({ source, locale, params: paramsOf(n) })),
    );
  });
