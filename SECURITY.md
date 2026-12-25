# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 2.1.x   | ✅ |
| < 2.1   | ❌ |

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use GitHub's private vulnerability reporting:
`https://github.com/xiaotaoya2022-cell/VideoBox/security/advisories/new`

Include affected version, reproduction steps, and impact. We aim to acknowledge within 72 hours.

## Local-first guarantees

- API keys are encrypted with the OS credential store via Electron `safeStorage` (`enc:v1:` prefix).
- Cookies and browser sessions live only on the local device; diagnostic bundles are redacted (no API keys, cookies, signed query parameters or home directory paths).
- Automatic updates are opt-in per channel and only download release assets from the official GitHub repository (`xiaotaoya2022-cell/VideoBox`) over HTTPS.
- In-app release asset links are restricted to `https://github.com/...`.