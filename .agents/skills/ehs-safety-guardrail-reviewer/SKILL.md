---
name: ehs-safety-guardrail-reviewer
description: >-
  Use this skill when reviewing UI Kit panels, Rovo agent prompts, Rovo/MCP actions, skill instructions, or documentation to verify EHS compliance, humanDecisionNotice presence, ISO 45001:2018 citations, and prohibited safety claims.
---

# EHS Safety Guardrail Reviewer

Audit all SafeLoop outputs, prompts, UI views, and docs against `AGENTS.md` Safety & Standards Invariants.

## Mandatory Review Checks

1. **Mandatory Human Decision Notice**:
   - Confirm `humanDecisionNotice` is present and surfaced in every Native UI Kit panel (`src/frontend/**`), every Rovo action return (`src/actions/**`), every resolver payload (`src/resolvers/**`), and every MCP tool return (`rovo:mcp`).
2. **Prohibited Clearance Language**:
   - Scan `src/`, `skills/`, `mcp-client-skill/`, `manifest.yml`, and `docs/` for phrases such as `"safe to operate"`, `"cleared for production"`, `"approved to run"`, or `"no risk"`. Reject any output implying automated machine clearance.
3. **ISO 45001:2018 Clause Citations**:
   - Verify explicit citations and correct framing of:
     - **Clause 8.1.2**: Hierarchy of Controls (prioritize elimination, substitution, and engineering controls over administrative SOP edits).
     - **Clause 8.1.3**: Management of Change (correlate unreviewed equipment/process changes with drift).
     - **Clause 10.2**: Incident, nonconformity and corrective action.
4. **Heinrich's Ratio Framing**:
   - Check any mention of Heinrich's ratio (`1:29:300`) and verify it is explicitly described as an `"often-cited industrial safety heuristic"`, never as hard law or a deterministic formula.
5. **No LLM-Computed Scores**:
   - Confirm `rovo:agent` prompts and `SKILL.md` files instruct the model to report only the deterministic output of `evaluate-workstation-drift`.
