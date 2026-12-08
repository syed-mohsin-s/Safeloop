---
name: eng-manager-gatekeeper
description: >-
  Use this skill when planning, delegating, reviewing, or integrating multi-track changes across SafeLoop to enforce AGENTS.md ownership boundaries, shared-file approvals, and mandatory verification gates.
---

# Engineering Manager Gatekeeper

Enforce the SafeLoop Engineering Constitution (`AGENTS.md`) before, during, and after every implementation track.

## Scope & Architecture Lock

- Verify all work stays strictly within Atlassian Forge (`nodejs22.x`, TypeScript, Native UI Kit ONLY).
- Reject any introduction of Custom UI iframe HTML/CSS bundles, `graph:connector`, LLM-computed risk scores, or "safe to operate" phrasing. (`@forge/bridge` `invoke()`, `rovo.open()`, and `rovo.isEnabled()` inside Native `@forge/react` UI Kit are required.)

## Ownership Boundaries

Assign parallel tasks without file collisions:
- **Track A (Domain)**: `src/domain/**`, `tests/**`
- **Track B (Backend)**: `src/services/**`, `src/actions/**`, `src/resolvers/**`
- **Track C (UI Kit)**: `src/frontend/**`
- **Track D (Rovo & MCP)**: `skills/**`, `mcp-client-skill/**`, `docs/**`
- **Shared (Human Approval Required)**: `manifest.yml`, `package.json`

Block any cross-track edits unless explicitly authorized by the user.

## Mandatory Verification Gates

Before marking any milestone complete, require fresh command output showing:
1. `npm test` (Vitest) passes with 100% branch coverage on `src/domain/driftEngine.ts`.
2. `npm run typecheck` (`tsc --noEmit`) exits `0`.
3. `forge lint` exits `0` with zero manifest errors.
4. Zero hardcoded bay scores exist outside `tests/**`; all UI resolvers and Rovo actions invoke `evaluateWorkstationDrift()`.
