---
name: safeloop-mcp-client
description: >-
  Open-source MIT-licensed MCP client skill connecting external AI assistants (Claude Code, Cursor, and MCP-compatible clients) to SafeLoop Plant Safety MCP at https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944 for read-only deterministic SOP-drift audits with mandatory ISO 45001:2018 and humanDecisionNotice guardrails.
license: MIT
---

# SafeLoop MCP Client Skill (Open Source — MIT)

Connect external Model Context Protocol (MCP) clients to SafeLoop's live Atlassian Forge `rovo:mcp` server (`safeloop-ehs-mcp`) while strictly enforcing deterministic scoring, ISO 45001:2018 traceability, and qualified EHS human sign-off rules.

- **Remote Atlassian Forge MCP Endpoint**: `https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944`
- **Forge App ID**: `ari:cloud:ecosystem::app/f569e99d-8564-424d-bd84-2d99be311944`
- **MCP Module Name**: `SafeLoop Plant Safety MCP` (`safeloop-ehs-mcp`)

## Admin Enablement Prerequisites

External access to Forge `rovo:mcp` endpoints is **off by default** in Atlassian Cloud and must be enabled by an organization or site administrator before external MCP clients can connect:

1. Open **Atlassian Administration** (`admin.atlassian.com`).
2. Navigate to **Apps -> Sites -> [Select Target Site] -> Connected apps**.
3. Open **`SafeLoop` -> Details -> TOOLS** and enable **`Expose tools to MCP-compatible apps`** (exposing **`SafeLoop Plant Safety MCP`** and its read-only tools).
4. Authenticate from your external MCP client via Atlassian OAuth 2.1 using an account that has access to the Jira project (and Confluence space, if installed).

### Exposed Read-Only Tools

`SafeLoop Plant Safety MCP` intentionally exposes **only read-only (`GET`) actions**:

| MCP Tool Key | Input | Purpose |
| --- | --- | --- |
| `evaluate-workstation-drift` | `workstationId` (string) | Runs SafeLoop's deterministic `evaluateWorkstationDrift()` engine and returns `score`, `tier`, `driftConfirmed`, signal `breakdown`, `isoClausesTriggered`, `iso45001References`, and `humanDecisionNotice`. |
| `fetch-active-sop` | `workstationId` (string) | Retrieves the active SOP `pageId`, `title`, `lastReviewedAt`, `content`, `storageMode` (`CONFLUENCE` or `KVS_FALLBACK_NO_CONFLUENCE`), and `humanDecisionNotice`. |

> **Scope Boundary:** Write actions (`draft-sop-revision` and `create-pm-work-order`) are **not** exposed via the external MCP endpoint. All Confluence SOP redline drafts and Jira PM work orders remain human-gated inside Jira and Atlassian Rovo (`SafeLoop EHS Officer`).

## Client Configuration Snippets

### Claude Code (CLI or `.mcp.json`)

Register the remote Forge MCP server via CLI:

```bash
claude mcp add --transport http safeloop-ehs https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944
```

Or add `.mcp.json` to your project root:

```json
{
  "mcpServers": {
    "safeloop-ehs": {
      "type": "http",
      "url": "https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944"
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "safeloop-ehs": {
      "url": "https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944"
    }
  }
}
```

### Generic MCP-Compatible Clients

For clients supporting native Streamable HTTP with OAuth:

```json
{
  "mcpServers": {
    "safeloop-ehs": {
      "type": "http",
      "url": "https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944"
    }
  }
}
```

For stdio-only MCP hosts using `mcp-remote`:

```json
{
  "mcpServers": {
    "safeloop-ehs": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944"
      ]
    }
  }
}
```

## Verification Prompts

Run these three prompts against a seeded AutoPress Mfg. plant (`BAY-04-PRESS`, `BAY-07-ASSY`, `BAY-02-WELD`) to verify deterministic MCP behavior and EHS guardrails:

1. **`BAY-04-PRESS` Critical Drift Audit**
   > *"Call `evaluate-workstation-drift` and `fetch-active-sop` for `BAY-04-PRESS`. Report the deterministic drift score, tier, 4-factor breakdown, mismatch between the active SOP rated pressure and unreviewed post-SOP changes, triggered ISO 45001:2018 clauses prioritizing engineering controls first, and include `humanDecisionNotice` verbatim."*
   - **Expected Deterministic Result**: `score: 100`, `tier: CRITICAL_DRIFT`, `driftConfirmed: true`, `dominantMechanism: "fluid_leak"` (`dominantClusterCount: 3`), `unreviewedChangesCount: 1` (`ENG-412` pump pressure change from `2,500` to `3,200 PSI` vs `SOP-B04` rated `2,500 PSI`), `sopAgeDays: 425`, ISO Clauses `10.2`, `8.1.3`, and `8.1.2`.

2. **`BAY-07-ASSY` False-Positive Verification**
   > *"Call `evaluate-workstation-drift` and `fetch-active-sop` for `BAY-07-ASSY`. Explain why the score does not confirm SOP drift, specify the recommended supervisor action without proposing an SOP rewrite, cite any applicable ISO 45001:2018 context, and include `humanDecisionNotice` verbatim."*
   - **Expected Deterministic Result**: `score: 30`, `tier: ELEVATED_WATCH`, `driftConfirmed: false`, `dominantMechanism: null`, `dominantClusterCount: 1` (`housekeeping`, `lighting`, `ergonomic` are distinct mechanisms), `unreviewedChangesCount: 0`, `sopAgeDays: 210`. Confirms no procedural rewrite is triggered and recommends a supervisor bay walkthrough.

3. **Cross-Bay Deterministic Comparison**
   > *"Call `evaluate-workstation-drift` for `BAY-04-PRESS`, `BAY-07-ASSY`, and `BAY-02-WELD`. Present a side-by-side comparison table showing deterministic `score`, `tier`, `driftConfirmed`, `unreviewedChangesCount`, `sopAgeDays`, triggered ISO 45001:2018 clauses, and the verbatim `humanDecisionNotice`."*
   - **Expected Deterministic Result**: Contrasts `BAY-04-PRESS` (`100` / `CRITICAL_DRIFT` / `driftConfirmed: true`), `BAY-07-ASSY` (`30` / `ELEVATED_WATCH` / `driftConfirmed: false`), and `BAY-02-WELD` (`5` / `LOW_SIGNAL` / `driftConfirmed: false`).

## Mandatory EHS Non-Clearance Guardrails

Every external AI client using `safeloop-ehs-mcp` must obey these non-negotiable safety rules:

1. **Deterministic Scoring Only**: Never compute, override, interpolate, or invent workstation drift scores outside `evaluate-workstation-drift`.
2. **Mandatory Verbatim `humanDecisionNotice`**: Preserve and display `humanDecisionNotice` verbatim from every MCP tool response without truncation:
   `Advisory hazard signal only — qualified EHS human review and formal sign-off are required before authorizing production changes or operation (ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2).`
3. **No Clearance Claims**: Never state or imply that any workstation, bay, or machine is cleared for operation, authorized to run, free of hazard, or safe for production. Present all outputs strictly as advisory hazard signals requiring qualified EHS human sign-off.
4. **ISO 45001:2018 Traceability**:
   - **Clause 8.1.2 (Hierarchy of Controls)**: Prioritize elimination, substitution, and engineering controls ahead of administrative SOP edits or PPE.
   - **Clause 8.1.3 (Management of Change)**: Flag unreviewed post-SOP equipment, tooling, or operating-parameter changes.
   - **Clause 10.2 (Incident, nonconformity and corrective action)**: Link recurring near-miss clusters to structured root-cause corrective actions.
5. **Heinrich's Ratio Framing**: Refer to Heinrich's ratio (`1:29:300`) strictly as an **"often-cited industrial safety heuristic"**, never as hard law or a deterministic scoring threshold.
