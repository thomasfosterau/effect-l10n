// Writes the pages' samples to .samples, for `tsc -p tsconfig.samples.json`.
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as NodeRuntime from "@effect/platform-node-shared/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { write } from "./internal/samples.ts";

write(import.meta.dirname).pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
  NodeRuntime.runMain,
);
