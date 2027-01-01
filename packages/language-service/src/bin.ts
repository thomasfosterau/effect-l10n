#!/usr/bin/env node
/**
 * The `effect-l10n-language-server` executable, which speaks the language
 * server protocol over standard input and output.
 *
 * @since 0.3.0
 */
import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import * as NodePath from "@effect/platform-node-shared/NodePath";
import * as NodeRuntime from "@effect/platform-node-shared/NodeRuntime";
import * as NodeStdio from "@effect/platform-node-shared/NodeStdio";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Runtime from "effect/Runtime";
import { Parser } from "./internal/parser";
import { Projects } from "./internal/project";
import { layer } from "./internal/services";
import { run } from "./LanguageServer";

// Standard output is the protocol's, so logs go to standard error.
const platform = Layer.mergeAll(
  layer,
  NodeStdio.layer,
  Parser.layer,
  Projects.layer.pipe(
    Layer.provide(NodeChildProcessSpawner.layer),
    Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
  ),
  Logger.layer([Logger.withConsoleError(Logger.formatSimple)]),
);

run().pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(platform),
  NodeRuntime.runMain({
    // The editor holds standard input open, which would keep the process alive.
    teardown: (exit) => Runtime.defaultTeardown(exit, (code) => process.exit(code)),
  }),
);
