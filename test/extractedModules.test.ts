import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// Minimal "vscode" stub, installed before loading the split modules so the
// unit phase can cover them without a live extension host. The stub only
// implements the configuration surface the modules touch at load/test time.

type RecordedUpdate = { key: string; value: unknown; target: number };

const configValues = new Map<string, unknown>();
const recordedUpdates: RecordedUpdate[] = [];

const vscodeStub = {
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  workspace: {
    getConfiguration: () => ({
      get: <T>(key: string, defaultValue?: T): T | undefined =>
        configValues.has(key) ? (configValues.get(key) as T) : defaultValue,
      update: async (key: string, value: unknown, target: number): Promise<void> => {
        recordedUpdates.push({ key, value, target });
        configValues.set(key, value);
      },
    }),
  },
};

const nodeRequire = createRequire(__filename);
const moduleSystem = nodeRequire("node:module") as {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
};
const originalLoad = moduleSystem._load;
moduleSystem._load = function patchedLoad(
  this: unknown,
  request: string,
  parent: unknown,
  isMain: boolean,
): unknown {
  if (request === "vscode") {
    return vscodeStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};
test.after(() => {
  moduleSystem._load = originalLoad;
});

function resetConfig(): void {
  configValues.clear();
  recordedUpdates.length = 0;
}

test("errors module unwraps messages and detects abort errors", () => {
  const { errorMessage, isAbortError } = nodeRequire("../src/errors") as {
    errorMessage(error: unknown): string;
    isAbortError(error: unknown): boolean;
  };
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(errorMessage("plain"), "plain");
  assert.equal(errorMessage(42), "42");
  assert.equal(isAbortError(new Error("boom")), false);
  assert.equal(isAbortError("AbortError"), false);
  const abort = new Error("aborted");
  abort.name = "AbortError";
  assert.equal(isAbortError(abort), true);
});

test("profileSettings normalizes profiles and reads the active profile", () => {
  resetConfig();
  configValues.set("profiles", ["default", " default ", "bad id", "work", "work"]);
  configValues.set("activeProfile", "work");
  const { profileSettings } = nodeRequire("../src/extensionSettings") as {
    profileSettings(): { profiles: string[]; activeProfile: string };
  };
  assert.deepEqual(profileSettings(), { profiles: ["default", "work"], activeProfile: "work" });
});

test("profileSettings falls back to empty defaults on missing values", () => {
  resetConfig();
  const { profileSettings } = nodeRequire("../src/extensionSettings") as {
    profileSettings(): { profiles: string[]; activeProfile: string };
  };
  assert.deepEqual(profileSettings(), { profiles: [], activeProfile: "" });
});

test("effortOverrides returns the configured record or an empty object", () => {
  resetConfig();
  const { effortOverrides } = nodeRequire("../src/extensionSettings") as {
    effortOverrides(): Record<string, unknown>;
  };
  assert.deepEqual(effortOverrides(), {});
  configValues.set("reasoningEffortByModel", { "gpt-5": "high" });
  assert.deepEqual(effortOverrides(), { "gpt-5": "high" });
  configValues.set("reasoningEffortByModel", null);
  assert.deepEqual(effortOverrides(), {});
});

test("writeProfileSettings writes the profile list before the active profile", async () => {
  resetConfig();
  const { writeProfileSettings } = nodeRequire("../src/extensionSettings") as {
    writeProfileSettings(profiles: readonly string[], activeProfile: string): Promise<void>;
  };
  await writeProfileSettings(["default", "work"], "work");
  assert.deepEqual(recordedUpdates, [
    { key: "profiles", value: ["default", "work"], target: 1 },
    { key: "activeProfile", value: "work", target: 1 },
  ]);
});

test("every split module loads under the stub and exports its public surface", () => {
  resetConfig();
  const expected: Record<string, string[]> = {
    "../src/profileAssignments": ["assignModelProfile", "clearModelAssignment"],
    "../src/modelCommands": [
      "setModelReasoningEffort",
      "setCompletionModel",
      "currentCompletionModel",
      "showAvailableModels",
    ],
    "../src/profileCommands": ["switchActiveProfile", "manageProfiles"],
    "../src/providerCommands": ["manageProvider", "testConnection"],
    "../src/diagnosticsCommands": ["detectHostVendorConflict", "showDiagnostics", "copyDiagnostics"],
    "../src/usageCommands": ["showUsagePicker", "warnLowCredits", "SHOW_USAGE_ACTION"],
  };
  for (const [modulePath, exportNames] of Object.entries(expected)) {
    const loaded = nodeRequire(modulePath) as Record<string, unknown>;
    for (const name of exportNames) {
      assert.ok(
        name in loaded,
        `${modulePath} must export ${name}`,
      );
    }
  }
});