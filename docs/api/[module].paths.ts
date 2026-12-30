import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { defineRoutes } from "vitepress";
import { pages } from "../internal/api";

const runtime = ManagedRuntime.make(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer));

export default defineRoutes({
  watch: ["../../packages/core/dist/*.d.ts"],
  paths: () => runtime.runPromise(pages(`${import.meta.dirname}/../../packages/core`)),
});
