/**
 * Pure model for the prompt template library behind
 * "NaN Builders: Insert Prompt Template".
 *
 * Deliberately free of `vscode` imports so template normalization, variable
 * extraction, and substitution can be unit tested without a VS Code host.
 */

/** One configured template entry (`nanBuilders.promptTemplates`). */
export interface PromptTemplate {
  readonly id: string;
  /** Display label; falls back to the id when absent. */
  readonly label: string;
  readonly template: string;
}

/** Matches `${variable}` placeholders with identifier-like names. */
const VARIABLE_PATTERN = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Normalizes the raw `nanBuilders.promptTemplates` setting: drops entries
 * without an id or template, trims strings, defaults the label to the id, and
 * keeps the first occurrence of each id. Never throws on malformed input.
 */
export function normalizePromptTemplates(raw: unknown): PromptTemplate[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const templates: PromptTemplate[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const id = asTrimmedString(record.id);
    const template = asTrimmedString(record.template);
    if (!id || !template || seen.has(id)) {
      continue;
    }
    seen.add(id);
    templates.push({ id, label: asTrimmedString(record.label) || id, template });
  }
  return templates;
}

/**
 * Ordered, deduplicated `${variable}` names found in a template.
 */
export function extractTemplateVariables(template: string): string[] {
  const variables: string[] = [];
  const seen = new Set<string>();
  for (const match of template.matchAll(VARIABLE_PATTERN)) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      variables.push(name);
    }
  }
  return variables;
}

/**
 * Replaces every `${variable}` with its value from `values`. Placeholders
 * without a value are left untouched so the user sees what is missing.
 */
export function renderPromptTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(VARIABLE_PATTERN, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : placeholder,
  );
}