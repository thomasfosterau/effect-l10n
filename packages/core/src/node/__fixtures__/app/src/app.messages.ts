import * as Message from "../../../../Message";

export const greeting = Message.make("Hello, {$name}!");

export const broken = Message.make("Hello, {$name");
