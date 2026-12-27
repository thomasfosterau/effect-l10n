# A target of your own

A complete third-party target: it writes [i18next](https://www.i18next.com) v4 JSON, one file per locale, for an app that already formats with i18next. Copy it to start a target; [the guide](../../docs/targets.md) explains each part.

- `src/I18nextTarget.ts` is the target.
- `test/I18nextTarget.test.ts` checks its files against a golden one, and what they format against the reference formatter with the compiler's test kit.

From the repository root, after `vp install` and `vp run -r build`:

```sh
cd examples/target
vp test run
```

An app reads the files with `keySeparator: false`, because message IDs contain dots, and `interpolation: { escapeValue: false }` where its framework escapes text. i18next picks a plural from a parameter named `count`, by its value rather than its digits as formatted, so pass whole numbers. It doesn't isolate placeholders of the other direction.
