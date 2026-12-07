import * as vscode from "vscode";
import { DEFAULT_EXTENSION_ID, GETTING_STARTED_WALKTHROUGH, walkthroughTarget } from "./constants";

/**
 * Extension id that owns the walkthrough. Resolved from the registry so a
 * renamed publisher keeps working; the constant is only a last resort.
 */
export function resolveExtensionId(): string {
  const owner = vscode.extensions?.all?.find((candidate) =>
    (candidate.packageJSON?.contributes?.walkthroughs as { id?: string }[] | undefined)?.some(
      (walkthrough) => walkthrough.id === GETTING_STARTED_WALKTHROUGH,
    ),
  );
  return owner?.id ?? DEFAULT_EXTENSION_ID;
}

export async function openGettingStarted(): Promise<void> {
  await vscode.commands.executeCommand(
    "workbench.action.openWalkthrough",
    walkthroughTarget(resolveExtensionId()),
    false,
  );
}
