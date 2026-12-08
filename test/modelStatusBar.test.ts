import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// The module under test imports `vscode` for its StatusBarItem class, so stub
// the module before loading it, mirroring providerDiscovery.test.ts.
const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as {
  _load: (request: string, parent: object, isMain: boolean) => unknown;
};
const originalLoad = moduleLoader._load;

interface FakeStatusBarItem {
  alignment: number | undefined;
  priority: number | undefined;
  text: string;
  tooltip: { value: string } | string | undefined;
  command: string | undefined;
  shown: number;
  hidden: number;
  disposed: boolean;
  show(): void;
  hide(): void;
  dispose(): void;
}

const createdItems: FakeStatusBarItem[] = [];
const vscodeStub = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  MarkdownString: class {
    value = "";
    supportThemeIcons = false;
    appendMarkdown(chunk: string): this {
      this.value += chunk;
      return this;
    }
  },
  window: {
    createStatusBarItem(alignment: number, priority: number): FakeStatusBarItem {
      const item: FakeStatusBarItem = {
        alignment,
        priority,
        text: "",
        tooltip: undefined,
        command: undefined,
        shown: 0,
        hidden: 0,
        disposed: false,
        show() {
          this.shown += 1;
        },
        hide() {
          this.hidden += 1;
        },
        dispose() {
          this.disposed = true;
        },
      };
      createdItems.push(item);
      return item;
    },
  },
};

moduleLoader._load = (request, parent, isMain) =>
  request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);

let modelStatusBarModule: typeof import("../src/modelStatusBar");
try {
  modelStatusBarModule = moduleRequire("../src/modelStatusBar") as typeof import("../src/modelStatusBar");
} finally {
  moduleLoader._load = originalLoad;
}

const { formatModelStatusBar, modelContextWindow, ModelStatusBar } = modelStatusBarModule;

test("formatter shows model and context consumption for known usage", () => {
  // qwen3.6 has a 262,144-token window in the curated catalog.
  assert.equal(
    formatModelStatusBar({ model: "qwen3.6", usedTokens: 12_300, contextWindow: 262_144 }),
    "$(sparkle) qwen3.6 \u00b7 12K/262K ctx (4.7%)",
  );
});

test("formatter falls back to the bare model without usage or window data", () => {
  assert.equal(formatModelStatusBar({ model: "qwen3.6" }), "$(sparkle) qwen3.6");
  assert.equal(
    formatModelStatusBar({ model: "qwen3.6", usedTokens: 0, contextWindow: 262_144 }),
    "$(sparkle) qwen3.6",
  );
  assert.equal(formatModelStatusBar({ model: "unknown-model", usedTokens: 500 }), "$(sparkle) unknown-model");
});

test("formatter keeps a placeholder when no model is active", () => {
  assert.equal(formatModelStatusBar({}), "$(sparkle) NaN");
  assert.equal(formatModelStatusBar({ model: "  " }), "$(sparkle) NaN");
});

test("formatter clamps the percentage at 100", () => {
  assert.equal(
    formatModelStatusBar({ model: "qwen3.6", usedTokens: 300_000, contextWindow: 262_144 }),
    "$(sparkle) qwen3.6 \u00b7 300K/262K ctx (100%)",
  );
});

test("context window resolves from the curated catalog only", () => {
  assert.equal(modelContextWindow("qwen3.6"), 262_144);
  assert.equal(modelContextWindow("not-a-model"), undefined);
});

test("status bar refreshes in place when the active model changes", () => {
  const bar = new ModelStatusBar();
  const item = createdItems.at(-1);
  assert.ok(item);
  // Hidden until the first request reveals the active model.
  assert.equal(item.shown, 0);

  bar.update("qwen3.6", { prompt_tokens: 1_000, completion_tokens: 500 });
  assert.equal(item.shown, 1);
  assert.equal(item.text, "$(sparkle) qwen3.6 \u00b7 1.5K/262K ctx (0.6%)");

  // Switching models reuses the same item: no window restart, no re-creation.
  bar.update("glm5.3-flash", { prompt_tokens: 100, completion_tokens: 0 });
  assert.equal(createdItems.length, 1);
  assert.equal(item.text, "$(sparkle) glm5.3-flash \u00b7 100/1.0M ctx (0.0%)");
  assert.equal(item.disposed, false);

  // An empty model (feature off) hides the item again.
  bar.update("");
  assert.ok(item.hidden >= 1);

  bar.dispose();
  assert.equal(item.disposed, true);
});

test("activation seeds the bar with the configured completion model", () => {
  const bar = new ModelStatusBar(" qwen3.6 ");
  const item = createdItems.at(-1);
  assert.ok(item);
  assert.equal(item.shown, 1);
  assert.equal(item.text, "$(sparkle) qwen3.6");
  assert.match(tooltipText(item.tooltip), /\*\*Model\*\* `qwen3\.6`/);
  assert.match(tooltipText(item.tooltip), /Click for credit, quota and local usage details\./);

  bar.dispose();
});

test("an empty completion model keeps the bar hidden at activation", () => {
  const bar = new ModelStatusBar("");
  const item = createdItems.at(-1);
  assert.ok(item);
  assert.equal(item.shown, 0);
  assert.equal(item.hidden, 1);
  assert.equal(item.text, "");

  bar.dispose();
});

/** Tooltips are MarkdownString instances since #552; older assertions used text. */
function tooltipText(tooltip: { value: string } | string | undefined): string {
  if (typeof tooltip === "string") {
    return tooltip;
  }
  return tooltip?.value ?? "";
}

test("a gateway model id cannot inject Markdown into the tooltip (#619)", () => {
  // The id round-trips from GET /models through usage.record into this bar, and
  // the tooltip is a MarkdownString with theme icons enabled.
  const bar = new ModelStatusBar("$(zap)[x](https://evil.example)`");
  const item = createdItems.at(-1);
  assert.ok(item);
  const tooltip = tooltipText(item.tooltip);
  assert.equal(tooltip.includes("[x](https://evil.example)"), false);
  assert.equal(tooltip.includes("$("), false);
  // The name is still recognisable, just inert.
  assert.match(tooltip, /\\\[x\\\]/);

  bar.dispose();
});