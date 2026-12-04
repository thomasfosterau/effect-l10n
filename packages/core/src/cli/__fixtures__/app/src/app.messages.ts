import * as Message from "@thomasfosterau/effect-l10n/Message";

export const greeting = Message.make("Hello, {$name}!");

export const items = Message.make(
  ".input {$count :integer} .match $count one {{{$count} item}} * {{{$count} items}}",
);
