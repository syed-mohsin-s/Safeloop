---
name: forge-manifest-auditor
description: >-
  Use this skill when creating, modifying, or reviewing manifest.yml, Forge handlers, UI Kit resources, Rovo modules, or permissions to catch schema violations, key-length limits, and forbidden modules before running forge lint.
---

# Forge Manifest Auditor

Audit `manifest.yml` and its referenced files against Atlassian Forge constraints and `AGENTS.md`.

## Audit Checklist

1. **Runtime & Compatibility**:
   - Confirm `app.runtime.name` is `nodejs22.x`.
   - Confirm Jira compatibility is enabled (`jira.required: true`).
2. **Forbidden Modules & Patterns**:
   - Reject `graph:connector`.
   - Confirm every UI module (`jira:issuePanel`, `jira:projectPage`) specifies `render: native` and points to a `.tsx` Native UI Kit entrypoint (`@forge/react`), never Custom UI iframe HTML/CSS bundles. (`@forge/bridge` `invoke()`, `rovo.open()`, and `rovo.isEnabled()` inside Native `@forge/react` UI Kit are required.)
3. **Function Keys & Handler Exports**:
   - Verify every `modules.function[].key` is **23 characters or fewer** (`@forge/manifest` enforces `key.length <= 23`).
   - Verify every `handler: <path>.<exportName>` maps to `src/<path>.ts` (or `.tsx`/`.js`) exporting `<exportName>`.
   - Prefer `@forge/kvs` over deprecated `@forge/api` `storage`.
4. **Rovo & MCP Modules**:
   - Verify every action referenced in `rovo:agent.actions`, `rovo:skill.dependencies.tools`, and `rovo:mcp.tools` is declared in `modules.action` with a `name` and `actionVerb`.
   - Verify `rovo:mcp.name` is <= 30 characters.
   - Verify `rovo:skill.source.dir` contains `SKILL.md` with valid YAML frontmatter (`name` matching folder name, `description` 50–1024 chars, `allowed-tools` matching `dependencies.tools`, and body mentioning all declared tools).
5. **Least-Privilege Scopes**:
   - Confirm `permissions.scopes` contains only scopes required by implemented Jira/Confluence/storage operations.
6. **Execution Gate**:
   - Run `forge lint` and confirm exit code `0` with zero manifest errors.
