---
name: codegeist-submission-auditor
description: >-
  Use this skill when preparing or auditing SafeLoop for Atlassian Codegeist submission under Apps for Specialized Industries (Manufacturing EHS) and Best App with Atlassian MCP bonus criteria.
---

# Codegeist Submission Auditor

Evaluate SafeLoop readiness against the Codegeist Manufacturing EHS track and Best App with Atlassian MCP bonus criteria.

## Submission Audit Checklist

1. **Track Fit — Apps for Specialized Industries (Manufacturing EHS)**:
   - Confirm Jira issue panel (`safeloop-drift-radar`), Jira project page (`safeloop-command-center`), Confluence SOP workflows, and Rovo EHS Officer (`safeloop-ehs-agent`) form a cohesive industrial EHS workflow.
   - Verify Native UI Kit (`@forge/react` with `render: native`) is used exclusively with no Custom UI workarounds.
2. **Bonus Fit — Best App with Atlassian MCP**:
   - Confirm `manifest.yml` declares `rovo:mcp` (`safeloop-ehs-mcp`) exposing scoped tools (`evaluate-workstation-drift`, `fetch-active-sop`).
   - Confirm `mcp-client-skill/SKILL.md` is open-source, self-contained, accurate to `manifest.yml`, and preserves `humanDecisionNotice` and ISO 45001:2018 invariants.
3. **Rovo Skill & Metadata Readiness**:
   - Confirm `skills/sop-drift-auditor/SKILL.md` aligns with `manifest.yml` `rovo:skill` dependencies and enforces deterministic tool usage.
   - Before the **December 19** code freeze, run `npm i -g @forge/cli@latest` and check whether `@forge/manifest` supports `app.rovo`; restore the saved `app.rovo` YAML block from `docs/ROVO-METADATA.md` into `manifest.yml` prior to Atlassian's **January 5, 2027** enforcement for `rovo:skill` and `rovo:mcp`.
4. **Reproducibility & Verification**:
   - Verify clean `npm test` (100% branch coverage on `src/domain/driftEngine.ts`), `npm run typecheck`, and `forge lint`.
   - Ensure no secrets, tenant credentials, or hardcoded environment UUIDs leak into source or docs (only clearly marked placeholders like `REPLACE-WITH-YOUR-APP-UUID` before `forge register`).
