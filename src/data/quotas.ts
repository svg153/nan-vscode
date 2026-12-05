/**
 * Billing data module for NaN Builders models (issue #317).
 *
 * Models NaN documents as "no counter": they do not draw credits, so no
 * percentage of the plan allowance can be computed for them. Keeping the list
 * here (separate from the catalog logic) makes quota drift reviewable as data
 * changes instead of code changes.
 */
export const UNMETERED_MODEL_IDS: readonly string[] = [
  "gemma4",
  "qwen3.6",
  "qwen3-embedding",
  "rerank",
  "kokoro",
  "whisper",
  "flux-2-klein",
  "qwen-image-2.1",
];