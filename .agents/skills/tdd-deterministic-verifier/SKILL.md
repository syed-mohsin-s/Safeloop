---
name: tdd-deterministic-verifier
description: >-
  Use this skill when implementing or testing src/domain/driftEngine.ts, domain scoring rules, or backend/UI integrations to enforce TDD, 100% branch coverage, TypeScript strictness, and zero hardcoded bay scores.
---

# TDD Deterministic Verifier

Guarantee SafeLoop's scoring engine is 100% deterministic, strictly typed, and verified by test-first discipline.

## Verification Protocol

1. **Red-Green-Refactor Discipline**:
   - Write or update failing unit tests in `tests/` before implementing scoring formulas or threshold logic in `src/domain/driftEngine.ts`.
   - Keep `src/domain/**` pure and side-effect-free (no Forge API calls, network I/O, randomness, or `Date.now()` without injected clock).
2. **100% Branch Coverage Gate**:
   - Run `npm test` and confirm 100% branch, function, line, and statement coverage on `src/domain/driftEngine.ts`.
   - Explicitly test boundary values, clamping (negative/overflow), tie-breakers, and every `DriftTier` transition.
3. **No Hardcoded Bay Scores or LLM Risk Scoring**:
   - Grep `src/` for bay identifiers or hardcoded numeric risk overrides; bay identifiers may only appear in test fixtures (`tests/**`) or seed definitions without precomputed scores.
   - Confirm every resolver (`src/resolvers/**`) and Rovo/MCP action (`src/actions/**`) delegates risk calculation to `evaluateWorkstationDrift()`.
4. **Typecheck Gate**:
   - Run `npm run typecheck` (`tsc --noEmit`) with `strict: true` and `noUncheckedIndexedAccess: true` and verify exit code `0`.
