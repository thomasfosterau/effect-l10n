import * as Message from "@thomasfosterau/effect-l10n/Message";

export const title = Message.make("Welcome, {$name}");

export const about = Message.make("About us");

export const items = Message.make(
  ".input {$count :integer} .match $count one {{One item}} * {{{$count} items}}",
);
