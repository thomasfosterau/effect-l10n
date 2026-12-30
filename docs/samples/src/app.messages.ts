import * as Message from "@thomasfosterau/effect-l10n/Message";

export const greeting = Message.make("Hello, {$name}!");

export const checkout = {
  total: Message.make("Total: {#b}{$amount :currency currency=EUR}{/b}, {$when :date}"),
};
