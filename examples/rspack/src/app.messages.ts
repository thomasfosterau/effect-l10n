import * as Message from "@thomasfosterau/effect-l10n/Message";

export const title = Message.make("Welcome, {$name}");

export const visits = Message.make(
  `.input {$count :number}
.match $count
one {{This is your first visit.}}
* {{You have been here {$count} times.}}`,
);

export const switchTo = Message.make("Switch to {$language}");
