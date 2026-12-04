#!/usr/bin/env node
/**
 * The `effect-l10n` executable: the CLI with Node's services, run as the
 * process's main fiber, which `SIGINT` interrupts.
 *
 * @since 0.1.0
 */
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as NodeRuntime from "@effect/platform-node-shared/NodeRuntime";
import * as NodeStdio from "@effect/platform-node-shared/NodeStdio";
import * as NodeTerminal from "@effect/platform-node-shared/NodeTerminal";
import { ModuleLoader } from "@thomasfosterau/effect-l10n/ModuleLoader";
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { run } from "./Cli";
import * as Output from "./Output";

const platform = Layer.mergeAll(
  NodeFileSystem.layer,
  NodePath.layer,
  NodeStdio.layer,
  NodeTerminal.layer,
);

const services = Layer.mergeAll(
  ModuleLoader.layer,
  NodeChildProcessSpawner.layer,
  TerminalCapabilities.layer,
  Output.layer,
).pipe(Layer.provideMerge(platform));

// oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
run.pipe(Effect.provide(services), NodeRuntime.runMain({ disableErrorReporting: true }));
