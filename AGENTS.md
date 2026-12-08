# SafeLoop — Antigravity Engineering Constitution

## Architecture & Scope Lock
- Platform: Atlassian Forge (Node.js 22.x, TypeScript, Native UI Kit ONLY).
- Forbidden: Custom UI iframe HTML/CSS bundles, `graph:connector`, LLM-computed risk scores, or any text claiming a bay/machine is "safe to operate". (Note: `@forge/bridge` `invoke()`, `rovo.open()`, and `rovo.isEnabled()` inside Native `@forge/react` UI Kit are required.)
- Target Track: Apps for Specialized Industries (Manufacturing EHS).
- Target Bonus: Best App with Atlassian MCP (`rovo:mcp` + open-source `mcp-client-skill/SKILL.md`).

## Sub-Agent Ownership Boundaries (Parallel Safe)
- Track A (Domain): `src/domain/**`, `tests/**`
- Track B (Backend): `src/services/**`, `src/actions/**`, `src/resolvers/**`
- Track C (UI Kit): `src/frontend/**`
- Track D (Rovo & MCP): `skills/**`, `mcp-client-skill/**`, `docs/**`
- Shared (Human Approval Required): `manifest.yml`, `package.json`

## Mandatory Verification Gates
1. `npm test` (Vitest) passes with 100% branch coverage on `src/domain/driftEngine.ts`.
2. `npm run typecheck` (`tsc --noEmit`) exits 0.
3. `forge lint` exits 0 with zero manifest errors.
4. No hardcoded bay scores anywhere outside test fixtures; all UI and Rovo actions invoke `evaluateWorkstationDrift()`.

## Safety & Standards Invariants
- Every UI panel, Rovo response, and MCP tool return must include `humanDecisionNotice`.
- Cite ISO 45001:2018 Clauses 8.1.2 (Hierarchy of Controls), 8.1.3 (Management of Change), and 10.2 (Corrective Action).
- Reference Heinrich's ratio (1:29:300) only as an "often-cited industrial safety heuristic", never as hard law.