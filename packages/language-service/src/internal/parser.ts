import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as syntax from "@typescript/native/ast/is";
import { API } from "@typescript/native/async";
import { embedded, type Embedded } from "./embedded";
import { ParseError } from "./errors";

/** Asks TypeScript for something. */
const ask = <A>(request: () => Promise<A>): Effect.Effect<A, ParseError> =>
  Effect.tryPromise({ try: request, catch: (cause) => new ParseError({ cause }) });

/** Finds the messages in a file's text, saved or not, with TypeScript 7.1's API. */
export class Parser extends Context.Service<
  Parser,
  {
    readonly messages: (
      fileName: string,
      text: string,
    ) => Effect.Effect<ReadonlyArray<Embedded>, ParseError>;
  }
>()("@thomasfosterau/effect-l10n-language-service/Parser") {
  static readonly layer = Layer.effect(
    Parser,
    Effect.gen(function* () {
      // It starts TypeScript as a process of its own, on the first request.
      const typescript = yield* Effect.acquireRelease(
        Effect.sync(() => new API()),
        (api) => ask(() => api.close()).pipe(Effect.timeout("2 seconds"), Effect.ignore),
      );

      return {
        messages: Effect.fnUntraced(function* (fileName: string, text: string) {
          const parsed = yield* Effect.acquireRelease(
            ask(() => typescript.createSourceFile(fileName, text)),
            (file) => Effect.ignore(ask(() => file.dispose())),
          );

          return embedded(syntax, parsed.sourceFile);
        }, Effect.scoped),
      };
    }),
  );
}
