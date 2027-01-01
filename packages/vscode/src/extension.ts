/**
 * The VS Code extension: runs a language server for each workspace folder whose
 * project has one installed. The grammar in `syntaxes/` needs no code.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as vscode from "vscode";
import { LanguageClient, TransportKind } from "vscode-languageclient/node";
import { serverFor } from "./server";

const languages = ["typescript", "typescriptreact", "javascript", "javascriptreact"];

const section = "effectL10n";

/** The settings that are set; the server takes the rest from the project's config. */
const optionsFor = (folder: vscode.WorkspaceFolder) => {
  const settings = vscode.workspace.getConfiguration(section, folder.uri);
  return {
    ...Record.filter(
      {
        sourceLocale: settings.get("sourceLocale"),
        locales: settings.get("locales"),
        functions: settings.get("functions"),
      },
      Predicate.isNotNullish,
    ),
    runConfig: settings.get("runConfig", true),
  };
};

const clientFor = (folder: vscode.WorkspaceFolder, module: string): LanguageClient =>
  new LanguageClient(
    section,
    `effect-l10n (${folder.name})`,
    // VS Code's own Node runs it.
    { module, transport: TransportKind.stdio },
    {
      workspaceFolder: folder,
      initializationOptions: optionsFor(folder),
      documentSelector: Array.map(languages, (language) => ({
        language,
        scheme: "file",
        pattern: { baseUri: folder.uri.toString(), pattern: "**" },
      })),
    },
  );

/** VS Code calls this when a TypeScript or JavaScript file is first opened. */
export const activate = (context: vscode.ExtensionContext): void => {
  const log = vscode.window.createOutputChannel("effect-l10n", { log: true });
  let running: ReadonlyArray<LanguageClient> = [];

  const start = async (folder: vscode.WorkspaceFolder): Promise<ReadonlyArray<LanguageClient>> => {
    const settings = vscode.workspace.getConfiguration(section, folder.uri);
    const root = vscode.Uri.joinPath(folder.uri, settings.get("packageFolder", "."));
    return Option.match(serverFor(vscode.Uri.joinPath(root, "package.json").fsPath), {
      onNone: () => {
        log.info(`No @thomasfosterau/effect-l10n-language-service is installed in ${root.fsPath}`);
        return Promise.resolve([]);
      },
      onSome: async (module) => {
        log.info(`Starting ${module}`);
        const client = clientFor(folder, module);
        // The client reports a server that doesn't start.
        await client.start().catch(() => undefined);
        return [client];
      },
    });
  };

  const restart = async (): Promise<void> => {
    await Promise.all(Array.map(running, (client) => client.dispose()));
    // The server is the workspace's own code, so it waits for the workspace to be trusted.
    const folders = vscode.workspace.isTrusted
      ? Array.filter(
          vscode.workspace.workspaceFolders ?? [],
          (folder) => folder.uri.scheme === "file",
        )
      : [];
    running = Array.flatten(await Promise.all(Array.map(folders, start)));
  };

  // One restart at a time, so none starts what another is stopping.
  let last = restart();
  const restartNext = () => {
    last = last.then(restart);
    return last;
  };

  context.subscriptions.push(
    log,
    vscode.commands.registerCommand(`${section}.restart`, restartNext),
    vscode.workspace.onDidGrantWorkspaceTrust(restartNext),
    vscode.workspace.onDidChangeWorkspaceFolders(restartNext),
    vscode.workspace.onDidChangeConfiguration((change) =>
      change.affectsConfiguration(section) ? restartNext() : undefined,
    ),
    { dispose: () => Promise.all(Array.map(running, (client) => client.dispose())) },
  );
};
