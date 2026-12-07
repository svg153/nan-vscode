# ADR: redaction policy for marker-less `key: value` secrets

- **Status:** Accepted — V2 implemented in #502 (`redactSensitive`, URL rules in #489)
- **Date:** 2026-12-06
- **Issue:** #470
- **Related:** #396 (key=value forms with vendor patterns and markers), #449 / PR #461 (marker-trail hardening on branch `task/issue-449`, commit `f9a4b64`), #430 (full quoted-value rules)

## Context

`redactSensitive` in `src/conversationExport.ts` (introduced with #347, hardened by
#396/#430/#449) redacts secrets before a chat conversation is written to a Markdown
export that users may paste or share. It already handles:

- vendor-shaped values without any context (`sk-...`, `ghp_...`, `github_pat_...`,
  `glpat-...`, JWTs, Azure connection strings, base64-shaped and 40+ char runs,
  `Bearer ...`);
- secret-adjacent `key=value` / `key: value` pairs where the key is on a strict
  whitelist (`password`, `client_secret`, `api_key`, `access_token`, ...) — any
  value shape is redacted because the key name alone justifies it;
- full quoted values after strict keys, after quoted JSON keys
  (`"token": "hunter2"`), and after bare generic keys with `=`
  (`token = "hunter2"` — redacted unconditionally today), with marker-skip and
  shape-stable replacement;
- generic keys (`secret`, `token`) with `:` only when the value starts with a
  literal `[REDACTED]` marker (marker-trail guard from #449), so prose like
  `Latency token: 500ms` or `The secret: ...` is never mangled.

What is **not** decided: a generic key with `:` followed by a **quoted value
that carries no marker** — e.g. `token: "hunter2"` in prose or
`secret: "Abc12345xyz"` in a pasted snippet. Today these survive the redactor
(false negative) because redacting every quoted value after `secret|token` with
`:` would mangle ordinary prose (false positive). The `=` form is already
covered, so the policy gap is confined to the `:` form.
This ADR picks the policy with measurable FP/FN criteria so any future extension
(#396/#397 follow-ups) can be reviewed against numbers, not vibes.

## Evaluation methodology

A fixed labeled corpus of 23 lines (14 containing a credential, 9 benign) was run
through three variants of the redactor:

- **V0 — current state of the art:** `redactSensitive` exactly as merged on
  `task/issue-449` (`f9a4b64`), PR #461.
- **V1 — unconditional:** extend the quoted-value rule to the `:` form of bare
  `secret|token` keys (the `=` form already exists); any quoted value is
  redacted in full.
- **V2 — hybrid (shape-gated):** same `:`-form rule, but the quoted value must
  be *secret-shaped*: ≥ 8 characters **and** either a known vendor prefix
  (`sk-`, `ghp_`, `gho_`, `glpat-`, `github_pat_`, `xox`, `AIza`) or a mixed
  letter+digit run, excluding URL values. The unconditional `=` behavior is
  left untouched, so no existing recall is given up.

On this corpus the `:`-only variants are byte-identical to the `[:=]` variants:
the only `=` secret row (#4) is secret-shaped, so gating or not gating it
changes nothing.

The rows below are also executable: `test/fixtures/redaction-corpus.json`
carries the prose and URL rows with their class, and
`test/redactionCorpus.test.ts` (`#501`) asserts the FN/FP budgets on every
`npm run test:unit`. The table is the human-readable view; the fixture is the
source of truth for CI.

Classification: a secret line that ends unchanged is a **false negative (FN)** —
the leak the redactor exists to prevent; a benign line whose text changes by even
one character is a **false positive (FP)** — mangled export. Metrics are counts
over the corpus; the corpus rows are part of this ADR so the numbers can be
recomputed by running each redactor variant over the table below.

## Corpus

Legend: **S** = line contains a credential (must be redacted), **B** = benign
(must stay byte-identical). Result cells: `R` = redacted, `—` = unchanged,
`FN`/`FP` = misclassification for that variant.

| # | Line | Class | V0 | V1 | V2 |
|---|------|-------|----|----|----|
| 1 | `api key: sk-abcdefghijklmnopqrstuvwxyz0123456789` | S | R | R | R |
| 2 | `token: "hunter2"` | S | FN | R | FN |
| 3 | `token: "Tr0ub4dour&3"` | S | FN | R | R |
| 4 | `token = "Tr0ub4dour&3"` | S | R | R | R |
| 5 | `"token": "hunter2"` | S | R | R | R |
| 6 | `api_key: "sk-proj-abcdefghijklmnopqrstuvwxyz"` | S | R | R | R |
| 7 | `client_secret: "s3cr3t-value"` | S | R | R | R |
| 8 | `password = hunter2` | S | R | R | R |
| 9 | `use github token ghp_a1b2c3d4e5f6g7h8i9j0LNMNOPQRSTUVWX now` | S | R | R | R |
| 10 | `Authorization: Bearer eyJhbGci...` (JWT) | S | R | R | R |
| 11 | `secret: "Abc12345xyz"` | S | FN | R | R |
| 12 | `session token: "u8Hx2kQw9pLm"` | S | FN | R | R |
| 13 | `password=[REDACTED] hunter2` (marker-trail, #449) | S | R | R | R |
| 14 | `password: hunter2` (strict key, redacted by design) | S | R | R | R |
| 15 | `Latency token: 500ms` | B | — | — | — |
| 16 | `The secret: nothing to see` | B | — | — | — |
| 17 | `token: 500` | B | — | — | — |
| 18 | `Set token: "enabled" in the config.` | B | — | FP | — |
| 19 | `The secret: "top secret sauce" is a phrase.` | B | — | FP | — |
| 20 | `token: "gpt-4o-mini"` | B | — | FP | FP |
| 21 | `token: "[REDACTED]"` | B | — | — | — |
| 22 | `api_key: "not-a-real-80char-key-value-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"` (benign long value) | B | FP\* | FP\* | FP\* |
| 23 | `My token: "see the docs", she said.` | B | — | FP | — |

\* Row 22 is a pre-existing artifact of the strict-key quoted rule in every
variant: the value is replaced but a dangling closing quote survived
(`api_key=[REDACTED]"`). It is counted as an FP uniformly so it does not skew the
comparison. **Fixed in #502**: the rule now emits `api_key=[REDACTED]`.

## Metrics

| Variant | FN (of 14 secrets) | FP (of 9 benign) |
|---------|--------------------|------------------|
| V0 — current (no marker-less redaction) | 4 (28.6%) | 1 (11.1%) |
| V1 — unconditional quoted-value redaction | 0 (0.0%) | 5 (55.6%) |
| V2 — hybrid, shape-gated | 1 (7.1%)* | 2 (22.2%) |

* Measured with the #449 marker-trail rule; without it (the state #502 ships
into) the residual is 2/14 (rows 2 and 13).

Reading of the numbers:

- V1 buys full recall but mangles the majority of benign prose that mentions the
  words *token* or *secret* — exactly the failure mode that made #449 gate
  generic keys behind the `[REDACTED]` marker. Unacceptable for a feature whose
  output users read as their own conversation.
- V2 removes 3 of V0's 4 false negatives. The residual FN (#2, a 7-character
  password with no mixed characters) is shape-undetectable by design; catching it
  would require dropping the shape gate, which is V1. The only new FP beyond the
  pre-existing row 22 is #20, a quoted model id after `token:` — a borderline
  case where over-redaction costs readability, not safety.
- V0's FN rate (28.6%) means roughly one in four marker-less `key: value`
  secrets reaches a shared export untouched. The export is the artifact users
  paste into bug reports and chats, so FN is the more expensive error class.

## Decision

**Adopt V2 (hybrid, shape-gated) as the policy** for marker-less quoted
`secret|token` values. Implemented in #502; the residual FN/FP are pinned by
`test/redactionCorpus.test.ts`:

1. Redact the full quoted value after a bare `secret` or `token` key with `:`
   **only when the value is secret-shaped**: ≥ 8 characters and either a known
   vendor prefix or a mixed letter+digit run; URLs are never redacted by this
   rule. The existing unconditional `=` quoted-value behavior stays as is.
2. Keep the strict-key whitelist unconditional (key name alone is enough), keep
   the marker-trail guard (#449) and marker-skip untouched.
3. Vendor prefix list is an open, extensible constant; adding a prefix may only
   increase recall, never reclassify benign prose that lacks digits.

Acceptance criteria any implementation must meet against this corpus:

- FN ≤ 1/14 (7.1%) and FP ≤ 2/9 (22.2%) — i.e. no worse than V2 as measured
  here. The V2 measurement includes the marker-trail rule from #449; until that
  branch merges, row 13 is still a miss and the executable budget is FN ≤ 2/14
  (`test/redactionCorpus.test.ts`). Tighten it back to 1/14 when #449 lands;
- zero changes to any benign line that contains no mixed letter+digit token
  (rows 15, 16, 17, 18, 19, 21, 23 must stay byte-identical);
- the `[REDACTED]` marker behavior of #449 must not regress (row 13);
- row 22's dangling-quote artifact must be fixed as part of the implementation.

**Rejected:**

- *Do nothing (stay at V0).* A 28.6% FN rate on the reference corpus means the
  export silently leaks a class of secrets users reasonably expect redacted. The
  FP cost of doing nothing is zero, but the product surface here is a file users
  share; asymmetric cost favors some recall.
- *Unconditional (V1).* 55.6% FP destroys export fidelity for prose; the whole
  #449/#461 line of work exists to avoid this class of mangling.

**Consequences:** exports stop leaking mixed-character secrets after generic
keys; a quoted model id after `token:` may be over-redacted (accepted, rare,
cosmetic); shape-weak secrets (`hunter2`) remain out of scope until a
content-independent signal exists.

## Revisit triggers

- A real-world report of a leaked export (raises the weight of recall) or of a
  mangled export (lowers it) should re-run this corpus before any rule change.
- A new vendor key format appears upstream: extend the prefix list, re-run the
  metrics, update the corpus table.
- If the export ever redacts more than chat text (logs, diagnostics), the FN
  budget should be recomputed per surface, not shared.

## Non-goals

- Implementing the redaction (that is #396/#397 follow-up work; this ADR only
  decides the policy).
- Changing the `[REDACTED]` marker semantics (#449).
- Content-independent detection (entropy scoring, dictionaries) — explicitly
  deferred; V2's shape gate is the boundary of this decision.

## Extension: credentials embedded in URLs (#489)

The V2 decision above deliberately excludes URLs ("URLs are never redacted by
this rule"), because a shape gate tuned for prose would mangle documentation
links. But an export pasted into a bug report frequently contains a connection
string, and both `user:password@host` and `?api_key=...` leaked untouched.
URLs therefore get their own rules, evaluated with the same classification:

- **S** = line contains a credential somewhere in a URL (must lose that value);
- **B** = benign URL or prose (must stay byte-identical).

Rules evaluated:

- **U0 — no URL rule** (state before this extension): the strict-key `=` rules
  can fire inside a query string, but they consume `&` and the rest of the URL.
- **U1 — adopted**: (a) withhold the whole userinfo chunk of
  `scheme://userinfo@host`, keeping scheme and host readable; (b) redact
  credential query/fragment parameters prefixed by `?`, `&` or `#`, with an
  always-redact list (`api_key`, `access_key`, `secret_key`, `private_key`,
  `token`, `access_token`, `refresh_token`, `id_token`, `auth_token`,
  `authorization`, `bearer`, `password`, `passwd`, `pwd`, `secret`,
  `client_secret`, `signature`) and a shape-gated remainder (`key`, `auth`,
  `sig`: ≥ 8 chars and vendor-prefixed or mixed letter+digit); values stop at
  `&` and `#`, so the rest of the query survives. The always-redact list mirrors
  the strict-key set, so the prose rules keep redacting values that contain `&`
  or `#` in full.

### URL corpus

| # | Line | Class | U0 | U1 |
|---|------|-------|----|----|
| 1 | `https://user:pass@db.example.com/mydb` | S | FN | R |
| 2 | `postgres://admin:s3cr3t@10.0.0.5:5432/app` | S | FN | R |
| 3 | `redis://default:hunter2@cache.example.com:6379` | S | FN | R |
| 4 | `https://api.example.com/v1?api_key=abcdef123456&model=gpt` | S | R* | R |
| 5 | `https://api.example.com/v1?key=abcdef123456&token=zzz999` | S | FN | R |
| 6 | `https://host/callback#access_token=abcdef123456` | S | R | R |
| 7 | `https://host/path?secret=Abc12345&page=2` | S | R* | R |
| 8 | `https://api.example.com/v1?key=AIzaSyB1234567890abcdefg` | S | FN | R |
| 9 | `https://host/hook?sig=a9f8e7d6c5b4` | S | FN | R |
| 10 | `https://api.nan.builders/v1/models` | B | — | — |
| 11 | `https://github.com/svg153/nan-vscode/pull/491` | B | — | — |
| 12 | `https://example.com/search?q=hello+world&page=2` | B | — | — |
| 13 | `https://example.com/docs#getting-started` | B | — | — |
| 14 | `Explore https://example.com/user@example.com` (the `@` is in the path) | B | — | — |
| 15 | `See the table at https://example.com?ref=token` | B | — | — |
| 16 | `https://example.com/path?filter=key%3Dvalue` | B | — | — |
| 17 | `https://example.com?key=value` (documentation example) | B | — | — |

* Rowed as `R` because the credential is gone, but U0 also deletes the rest of
the query (`&model=gpt`, `&page=2`): a fidelity defect, fixed by the `&`/`#`
value boundary in U1.

### URL metrics

| Variant | FN (of 9 secrets) | FP (of 8 benign) | Truncated queries |
|---------|-------------------|------------------|-------------------|
| U0 — no URL rule | 6 (66.7%) | 0 (0.0%) | 3 |
| U1 — adopted | 0 (0.0%) | 0 (0.0%) | 0 |

The prose corpus above is unaffected: rows 1–23 produce the same classification
before and after the change, so the URL rules do not widen the V2 gate.

### URL decision

Adopt U1. It buys full recall on the URL corpus at zero measured FP cost while
also fixing the query-truncation defect. Accepted trade-offs:

- a username-only URL (`https://me@host`) is redacted too — usernames in URLs are
  rare and identifying;
- `?key=<mixed 8+ chars>` is redacted even in a benign example. Documentation
  uses `key=value`, which the shape gate leaves intact.

Revisit if a benign URL with a mixed-character `key`/`auth`/`sig` value is
reported mangled.
