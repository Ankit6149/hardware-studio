# Security Policy

## Reporting a vulnerability

Do not open a public issue for security vulnerabilities.
Report privately via GitHub Security Advisories:
https://github.com/Ankit6149/hardware-studio/security/advisories/new

Include affected component (studio web app, local bridge, MCP server),
reproduction steps, and impact. Expect an acknowledgement before any
public disclosure.

## Scope notes

- The local bridge binds loopback only and requires auth + one-time
  approval tokens for machine operations. Reports showing bypass of
  either control are in scope and high priority.
- Hardware outputs require qualified engineering review; incorrect
  engineering data produced from incorrect input files is a bug,
  not a security issue - please file it as a bug report instead.
