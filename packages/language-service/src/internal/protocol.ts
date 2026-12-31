/**
 * The language server protocol's framing: each JSON-RPC message follows a
 * header with its length in bytes.
 */
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as String from "effect/String";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const separator = "\r\n\r\n";

type Buffer = Uint8Array;

const concat = (first: Buffer, second: Buffer): Buffer => {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
};

/** Where the first header ends. It is ASCII, so its bytes and characters are the same in number. */
const headerEnd = (buffer: Buffer): Option.Option<number> =>
  String.indexOf(separator)(decoder.decode(buffer.subarray(0, 4096)));

/** The first message in the buffer, once all of it has arrived, and what follows it. */
const next = (buffer: Buffer): Option.Option<readonly [string, Buffer]> =>
  Option.flatMap(headerEnd(buffer), (end) => {
    const start = end + separator.length;
    const length = Option.match(
      String.match(/^content-length: *(\d+)/im)(decoder.decode(buffer.subarray(0, end))),
      { onNone: () => 0, onSome: ([, digits]) => Number(digits) },
    );
    return buffer.length < start + length
      ? Option.none()
      : Option.some([
          decoder.decode(buffer.subarray(start, start + length)),
          buffer.subarray(start + length),
        ]);
  });

/** Every whole message in the buffer, and the bytes left over. */
const drain = (buffer: Buffer): readonly [Buffer, ReadonlyArray<string>] =>
  Option.match(next(buffer), {
    onNone: () => [buffer, []],
    onSome: ([body, following]) => {
      const [rest, bodies] = drain(following);
      return [rest, [body, ...bodies]];
    },
  });

const empty: Buffer = new Uint8Array();

/** The messages in a stream of bytes, however the bytes are split. */
export const unframe = <E, R>(
  bytes: Stream.Stream<Uint8Array, E, R>,
): Stream.Stream<string, E, R> =>
  Stream.mapAccum(
    bytes,
    () => empty,
    (rest, chunk) => drain(concat(rest, chunk)),
  );

/** A message with its header. */
export const frame = (body: string): string =>
  `Content-Length: ${encoder.encode(body).length}${separator}${body}`;
