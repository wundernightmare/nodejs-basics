# Contributing

Build, test, and repository conventions are in [CLAUDE.md](CLAUDE.md) and the
README. Comment style is defined in [AGENTS.md](AGENTS.md). These additional
rules prevent drift in this repository.

## Comments

- Keep each fact in one place, next to the code that enforces it. Reference it
  elsewhere instead of copying it. Registry entries own configuration defaults;
  metric and event registries own their names and meanings.
- Give every suppression a specific, checkable reason:
  `// oxlint-disable-next-line <rule> -- <why>`,
  `// @ts-expect-error <why>`, `// nosemgrep: <rule> -- <why>`, and
  `// Stryker disable next-line <mutator>: <why>`. Remove the directive when the
  reason disappears.
- Support claims about dependencies, Node, or the OS with a version or a test.
- Never invent a reason for existing code. If the code and tests do not establish
  it, omit the comment.
- Configuration entries and exported APIs must document caller-facing behavior,
  units, unset values, and edge cases. Do not add JSDoc tags that only repeat
  TypeScript types.
- Explain why a hard-coded wait or size has its value, or move it to
  configuration.
- Scope absolute claims such as "never", "only", "first", and "every" so the
  reader can verify them.
- Test names state the behavior being proved. Do not narrate test steps.
