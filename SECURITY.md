# Security Policy

## Supported Versions

Security fixes are applied only to the [latest release](https://github.com/svg153/nan-vscode/releases/latest). Please keep your installation up to date by enabling auto-updates in VS Code or installing the latest VSIX from the Marketplace.

| Version | Status |
| ------- | ------ |
| v1.31.x (latest) | :white_check_mark: Supported |
| Older versions | :warning: Not actively patched |

## Reporting a Vulnerability

We take the security of NaN Builders seriously. If you have discovered a security vulnerability, please report it privately using GitHub's **Security Advisory** feature rather than opening a public issue.

**How to report:**

1. Go to the repository's **[Security] / [Report a vulnerability](../../security/advisories/new) page**.
2. Provide:
   - A clear description of the vulnerability.
   - Steps to reproduce (ideally with a minimal proof-of-concept).
   - The impact you believe the vulnerability has (credential exposure, code execution, denial of service, etc.).
3. GitHub will create a private thread for the discussion.

We aim to respond within **48 hours** of a report. You will receive updates on triage, fix progress, and embargo timing.

## Scope

This policy covers issues within the NaN Builders VS Code extension source code, its build and publish pipeline, and directly bundled dependencies. It does **not** cover third-party APIs, the NaN Builders backend, or the user's local environment (e.g. browser, network).

## Security Measures

- API keys are stored exclusively in VS Code's [`SecretStorage`](https://code.visualstudio.com/api/references/vscode-api#env.SecretStorage) — never in configuration files, the repository, or plain text.
- The extension does not log full API keys or sensitive token data.
- HTTP requests to NaN Builders endpoints are validated and consent-gated via the `HttpEndpointGuard` (see `src/httpEndpointGuard.ts`).
- Source code can be audited at any time; this repository is open source under the [MIT License](LICENSE).

## Safe Harbor

If you follow the reporting process above, we will not initiate legal action against you, will not seek damages, and will consider your actions in compliance with the Computer Fraud and Abuse Act and similar laws. We appreciate your cooperation in responsibly disclosing vulnerabilities.