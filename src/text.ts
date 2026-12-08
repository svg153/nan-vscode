/**
 * Shared sanitiser for text that comes from the gateway (an error message, a
 * model name, a status detail) before it reaches a user-facing surface.
 *
 * It does three things, because the surfaces it feeds render more than plain
 * text: control characters are flattened, credential shapes are masked, and
 * codicon syntax is neutralised (`$(name)` renders as an icon inside any
 * Markdown string with `supportThemeIcons`, and inside a status-bar tooltip).
 * Markdown *syntax* is deliberately left alone — callers that build Markdown
 * must also run `escapeMarkdown`, which is a rendering decision, not a
 * sanitisation one (#619).
 */

/**
 * Credential shapes seen in the wild and recognised by this repository's
 * conversation redactor. An upstream error body can echo any of them, and this
 * function is the only sanitiser on that path (#619).
 */
const SECRET_PATTERN =
  /\b(sk-[A-Za-z0-9_-]{6,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|xox[abposr]-[A-Za-z0-9-]{8,}|AIza[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{6,})\b/gi;

/** `$(name)` renders as a theme icon; break the opener so it stays literal. */
const CODICON_PATTERN = /\$\(/g;

export function sanitizeUpstreamText(text: string, maxLength: number): string {
  const withoutControls = Array.from(text, (character) => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? " " : character;
  }).join("");
  return withoutControls
    .replace(SECRET_PATTERN, "******")
    .replace(CODICON_PATTERN, "$ (")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, maxLength);
}
