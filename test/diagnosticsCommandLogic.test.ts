import assert from "node:assert/strict";
import test from "node:test";
import {
  formatCopyFailure,
  formatHostModelReadFailure,
  formatReportBuildFailure,
  formatSecretListReadFailure,
  runCopyDiagnostics,
  runShowDiagnostics,
  shouldDetectVendorConflict,
} from "../src/diagnosticsCommandLogic";

function recorder(overrides: Partial<Parameters<typeof runShowDiagnostics>[0]> = {}) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      buildReport: async () => {
        calls.push("build");
        return "# report";
      },
      showAsDocument: async (markdown: string) => {
        calls.push(`document:${markdown}`);
      },
      showInChannel: (markdown: string) => {
        calls.push(`channel:${markdown}`);
      },
      showError: (message: string) => {
        calls.push(`error:${message}`);
      },
      ...overrides,
    },
  };
}

test("vendor conflict detection needs published models", () => {
  assert.equal(shouldDetectVendorConflict(undefined), false);
  assert.equal(shouldDetectVendorConflict([]), false);
  assert.equal(shouldDetectVendorConflict(["m"]), true);
});

test("diagnostics failure messages name the failing step", () => {
  assert.equal(formatHostModelReadFailure("timeout"), "NaN Builders diagnostics failed to read the host model list: timeout");
  assert.equal(formatSecretListReadFailure("denied"), "NaN Builders diagnostics failed to read the stored key list: denied");
  assert.equal(formatReportBuildFailure("crash"), "NaN Builders diagnostics failed to build the report: crash");
  assert.equal(formatCopyFailure("refused"), "NaN Builders could not copy the diagnostics report: refused");
});

test("runShowDiagnostics opens the report as a document", async () => {
  const { calls, deps } = recorder();
  await runShowDiagnostics(deps);
  assert.deepEqual(calls, ["build", "document:# report"]);
});

test("runShowDiagnostics falls back to the output channel", async () => {
  const { calls, deps } = recorder({
    showAsDocument: async () => {
      throw new Error("no editor");
    },
  });
  await runShowDiagnostics(deps);
  assert.deepEqual(calls, ["build", "channel:# report"]);
});

test("runShowDiagnostics surfaces report errors", async () => {
  const { calls, deps } = recorder({
    buildReport: async () => {
      throw new Error("boom");
    },
  });
  await runShowDiagnostics(deps);
  assert.deepEqual(calls, ["error:boom"]);
});

function copyRecorder(overrides: {
  buildFails?: boolean;
  copyFails?: boolean;
} = {}) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      buildReport: async () => {
        if (overrides.buildFails) {
          throw new Error("build boom");
        }
        return "raw";
      },
      formatReport: (report: string) => `formatted:${report}`,
      copyToClipboard: async (text: string) => {
        if (overrides.copyFails) {
          throw new Error("copy boom");
        }
        calls.push(`copy:${text}`);
      },
      showError: (message: string) => {
        calls.push(`error:${message}`);
      },
      showCopied: () => {
        calls.push("copied");
      },
    },
  };
}

test("runCopyDiagnostics formats before copying and confirms", async () => {
  const { calls, deps } = copyRecorder();
  await runCopyDiagnostics(deps);
  assert.deepEqual(calls, ["copy:formatted:raw", "copied"]);
});

test("runCopyDiagnostics reports build failures without copying", async () => {
  const { calls, deps } = copyRecorder({ buildFails: true });
  await runCopyDiagnostics(deps);
  assert.deepEqual(calls, ["error:build boom"]);
});

test("runCopyDiagnostics reports clipboard failures with the copy message", async () => {
  const { calls, deps } = copyRecorder({ copyFails: true });
  await runCopyDiagnostics(deps);
  assert.deepEqual(calls, ["error:NaN Builders could not copy the diagnostics report: copy boom"]);
});
