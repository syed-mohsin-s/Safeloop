# SafeLoop

**Deterministic Procedure-Drift Early Warning & ISO 45001:2018 Corrective Action Copilot for Manufacturing EHS**

Built natively on **Atlassian Forge** (`nodejs22.x`, TypeScript, 100% Native `@forge/react` UI Kit, Jira Cloud, Confluence Cloud, **Rovo Agent + Rovo Skill**, and **Atlassian Forge MCP (`rovo:mcp`)**) for **Codegeist** under **Apps for Specialized Industries (Manufacturing EHS)** and **Best App with Atlassian MCP**.

> **Mandatory EHS Advisory Notice (`humanDecisionNotice`):**
> `Advisory hazard signal only — qualified EHS human review and formal sign-off are required before authorizing production changes or operation (ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2).`
> SafeLoop never automates equipment clearance and never certifies any workstation, machine, or bay as safe to operate, cleared for production, or free of hazard. Physical Lockout/Tagout (LOTO) verification and qualified human EHS/engineering sign-off remain mandatory before any return-to-service or SOP approval decision.

---

## The Problem SafeLoop Solves

In high-hazard manufacturing, minor near-misses rarely happen at random—an often-cited industrial safety heuristic (Heinrich's `1:29:300` ratio) illustrates how recurring minor hazard signals frequently precede serious incidents. Yet on plant floors, safety-critical **Standard Operating Procedures (SOPs)** stored in Confluence silently diverge from live **Management of Change (MoC)** modifications and **near-miss reports** logged in Jira or external CMMS systems.

SafeLoop closes that procedure-drift loop inside Atlassian Cloud **without delegating risk math to an LLM**:

```mermaid
flowchart LR
  Signals["Jira Near-Misses + External CMMS + MoC Tickets"] --> Engine["evaluateWorkstationDrift()\nDeterministic 0-100 Score"]
  SOP["Confluence SOP v2\n(or KVS Fallback)"] --> Engine
  Engine --> UI["Native UI Kit\nSafeLoop Safety Command Center\n& SafeLoop Drift Radar"]
  Engine --> Rovo["Rovo Agent: SafeLoop EHS Officer\n(sop-drift-auditor skill)"]
  Engine --> MCP["External rovo:mcp (Read-Only GET)\n+ mcp-client-skill/SKILL.md"]
  Rovo -- "Explicit Human Confirmation Required" --> Actions["Draft Confluence SOP Redline\n+ Linked Jira PM Work Order"]
  Actions --> SignOff["Qualified EHS Review &\nPhysical LOTO Verification"]
```

---

## Key Capabilities

### 1. Deterministic 4-Factor Scoring Engine (`src/domain/driftEngine.ts`)
Every workstation drift evaluation is computed deterministically by `evaluateWorkstationDrift()` across a bounded **0–100** scale (strictly enforced with **100% test branch coverage**):

| Factor | Field | Max Pts | Deterministic Rule |
| --- | --- | --- | --- |
| **Mechanism Cluster** | `mechanismClusterPts` | **40** | `40` pts for `>= 3` matching-mechanism tickets in 30 days; `25` for `2` matching; `20` / `10` / `5` for heterogeneous counts (`3+` / `2` / `1`); `0` for none |
| **Unreviewed MoC** | `unreviewedChangePts` | **35** | `35` pts for any unreviewed change after `sop.lastReviewedAt`. Use the resolution date when available and the report date for open Jira tickets. |
| **SOP Staleness** | `sopStalenessPts` | **15** | `15` pts (`> 365` days since review), `10` pts (`181–365` days), `5` pts (`91–180` days), `0` pts (`0–90` days) |
| **Severity Escalation** | `severityEscalationPts` | **10** | `10` pts if any 30-day near-miss involves high-energy release or emergency line stop |

- **Drift Tiers:** `>= 70` -> `CRITICAL_DRIFT` | `25–69` -> `ELEVATED_WATCH` | `< 25` -> `LOW_SIGNAL`.
- **Anti-False-Positive Gate:** `driftConfirmed` becomes `true` **only** when a hazard mechanism repeats (`dominantClusterCount >= 2`) **or** an unreviewed post-SOP MoC exists—preventing isolated noise from triggering unnecessary SOP rewrites.
- **ISO 45001:2018 Mapping:** Triggers Clause **`10.2`** (recurring cluster `>= 2`), Clause **`8.1.3`** (unreviewed Management of Change), and Clause **`8.1.2`** (Hierarchy of Controls escalation when drift is confirmed or high-energy/line-stop signals occur).

### 2. Native Atlassian Forge UI Kit (`render: native`)
Zero Custom UI iframes and zero `graph:connector` dependencies—built entirely with `@forge/react` components and `@forge/bridge` (`invoke()`, `rovo.open()`, `rovo.isEnabled()`):

- **`SafeLoop Safety Command Center`** (`jira:projectPage` / `safeloop-command-center`):
  - Plant-wide **30-day hazard `StackBarChart`** and bay-by-bay **`DynamicTable`** scorecard.
  - Idempotent **`Seed 3-Bay Demo Plant (AutoPress Mfg.)`** and **`Reset Demo Data`** controls.
  - **`Import External CMMS Near-Miss`** modal that creates a tracked Jira issue, updates workstation telemetry, and recomputes scores live.
- **`SafeLoop Drift Radar`** (`jira:issuePanel` / `safeloop-drift-radar`):
  - Displays workstation score, tier lozenge, `Drift Confirmed` status, storage mode badge (`CONFLUENCE` or `KVS_FALLBACK_NO_CONFLUENCE`), 4-factor point breakdown, active SOP link/age, unreviewed MoC changes, ISO 45001:2018 clauses, verbatim `humanDecisionNotice`, and one-click **`Open in Rovo EHS Officer`**.

### 3. Human-in-the-Loop Rovo Agent & Skill (`safeloop-ehs-agent`)
- Guided by [`skills/sop-drift-auditor/SKILL.md`](skills/sop-drift-auditor/SKILL.md), **`SafeLoop EHS Officer`** always runs read-only actions first (`evaluate-workstation-drift` + `fetch-active-sop`), prioritizes **engineering controls** ahead of administrative SOP edits per **ISO 45001:2018 Clause 8.1.2**, cites **Clauses 8.1.3 and 10.2**, includes `humanDecisionNotice` verbatim, and **waits for explicit user confirmation** before invoking:
  - `draft-sop-revision` — creates a `[DRAFT - Pending EHS Sign-Off]` child page in Confluence (or KVS draft fallback).
  - `create-pm-work-order` — creates a Jira Preventive Maintenance work order linked to the recurring near-miss cluster and unreviewed MoC ticket.

### 4. Read-Only Atlassian Forge MCP + Open-Source Client Skill
- **`rovo:mcp` (`safeloop-ehs-mcp` — `SafeLoop Plant Safety MCP`)** publishes **only read-only (`GET`) tools** (`evaluate-workstation-drift` and `fetch-active-sop`) externally at `https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944` over Atlassian OAuth 2.1. Write operations stay isolated behind interactive human confirmation in Forge UI/Rovo.
- Paired with an open-source MIT-licensed client skill at [`mcp-client-skill/SKILL.md`](mcp-client-skill/SKILL.md) for Claude Code, Cursor, and any MCP-compatible host.

### 5. Live Jira Ingestion, Confluence Version Tracking & Closed-Loop Sign-Off
- **Live Jira Near-Miss & MoC Ingestion:** Any Jira issue created in the project with a bay label (e.g., `BAY-04-PRESS`) is ingested live via JQL (`source: 'JIRA'`). Add a mechanism label (`fluid_leak`, `pneumatic_leak`, `pinch_point`, `electrical`, `ergonomic`, `lighting`, `housekeeping`), optional severity labels (`high-energy`, `line-stop`, `e-stop`), or `moc-change` for post-SOP equipment modifications.
- **Jira history** — SafeLoop follows every page of both searches. Near-misses use a 30-day window. Equipment changes use the last formal SOP review as their baseline, even for older tickets. A Jira resolution after sign-off triggers a fresh review. Open issues have a `reportedAt` date and `completedAt: null`. An incomplete search blocks evaluation and sign-off until the search succeeds.
- **Confluence edits and formal review** — Edits refresh the title, content, version and `lastModifiedAt`. Only a full EHS sign-off advances `lastReviewedAt`. Partial sign-off covers only the selected changes. The SOP lookup withholds cached content on a Confluence `401` or `403` and uses Forge storage on `404`.
- **Human-Only EHS Sign-Off:** Jira Project Administrators (`ADMINISTER_PROJECTS`) can close the loop in the Command Center via **Record Sign-Off**, selecting covered MoC items and entering a mandatory review note stored with their `accountId` and timestamp.

---

## Seeded 3-Bay Calibration (AutoPress Mfg. Baseline)

| Workstation ID | Score | Tier | `driftConfirmed` | SOP Age | Live Demo Signals & Calibration Purpose |
| --- | --- | --- | --- | --- | --- |
| `BAY-04-PRESS` | **100** | `CRITICAL_DRIFT` | **Yes** (`true`) | `425` days | `3` `fluid_leak` near-misses (1 high-energy line stop) + unreviewed MoC **`ENG-412`** (`hydraulic pump pressure raised 2,500 to 3,200 PSI`) -> triggers Clauses `10.2`, `8.1.3`, `8.1.2` |
| `BAY-07-ASSY` | **30** | `ELEVATED_WATCH` | **No** (`false`) | `210` days | `3` unrelated mechanisms (`housekeeping`, `lighting`, `ergonomic`) + `0` unreviewed MoCs -> demonstrates anti-false-positive gating against premature SOP rewrites |
| `BAY-02-WELD` | **5** | `LOW_SIGNAL` | **No** (`false`) | `45` days | `1` `housekeeping` baseline -> live target for **Import External CMMS Near-Miss** score escalation |

---

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`manifest.yml`](manifest.yml) | Forge app manifest (`nodejs22.x`, `jira:issuePanel`, `jira:projectPage`, `rovo:agent`, `rovo:skill`, `rovo:mcp`, 4 actions, 6 functions, least-privilege scopes) |
| [`src/domain/`](src/domain/) | [`types.ts`](src/domain/types.ts) & [`driftEngine.ts`](src/domain/driftEngine.ts) deterministic scoring engine + `HUMAN_DECISION_NOTICE` |
| [`src/services/`](src/services/) | [`storage.ts`](src/services/storage.ts), [`atlassianClient.ts`](src/services/atlassianClient.ts) (Jira REST v3 + Confluence REST v2), [`seeder.ts`](src/services/seeder.ts), [`cmmsIntake.ts`](src/services/cmmsIntake.ts), [`workstationService.ts`](src/services/workstationService.ts) |
| [`src/actions/`](src/actions/) | Rovo/MCP action handlers: [`drift.ts`](src/actions/drift.ts), [`sop.ts`](src/actions/sop.ts), [`maintenance.ts`](src/actions/maintenance.ts) |
| [`src/resolvers/`](src/resolvers/) | Forge UI Kit resolvers: [`shared.ts`](src/resolvers/shared.ts), [`panel.ts`](src/resolvers/panel.ts), [`dashboard.ts`](src/resolvers/dashboard.ts) |
| [`src/frontend/`](src/frontend/) | Native `@forge/react` UI Kit components: [`shared.ts`](src/frontend/shared.ts), [`panel.tsx`](src/frontend/panel.tsx), [`dashboard.tsx`](src/frontend/dashboard.tsx) |
| [`skills/sop-drift-auditor/SKILL.md`](skills/sop-drift-auditor/SKILL.md) | Forge `rovo:skill` safety engineering instructions |
| [`mcp-client-skill/SKILL.md`](mcp-client-skill/SKILL.md) | Open-source MIT MCP client skill & external host config snippets |
| [`docs/`](docs/) | [`JUDGE_TESTING_GUIDE.md`](docs/JUDGE_TESTING_GUIDE.md) walkthrough & [`ROVO-METADATA.md`](docs/ROVO-METADATA.md) manifest migration note |
| [`tests/`](tests/) | Vitest suites ([`driftEngine.test.ts`](tests/driftEngine.test.ts), [`seeder.test.ts`](tests/seeder.test.ts), [`actions.test.ts`](tests/actions.test.ts), [`resolvers.test.ts`](tests/resolvers.test.ts)) |

---

## Local Verification & Deployment

- **Runtime:** Node.js `22.x` in [`manifest.yml`](manifest.yml) (local Forge CLI `16.1.0` tested with Node `v24.23.0`).

```bash
# 1. Install dependencies
npm install

# 2. Run Vitest unit & branch-coverage suite (requires 100% branch coverage on driftEngine.ts)
npm test

# 3. Run strict TypeScript typecheck
npm run typecheck

# 4. Validate Forge manifest & code references
forge lint --verbose

# 5. Deploy & install to your Atlassian Cloud development site
forge deploy -e development
forge install -e development
```

> **Note on `app.rovo` manifest metadata:** Atlassian enforces `app.rovo` for `rovo:skill`/`rovo:mcp` apps starting **January 5, 2027** (the Codegeist judging start date). Current `@forge/cli@16.1.0` / `@forge/manifest` schema validation still rejects `app.rovo`, so the block is archived in [`docs/ROVO-METADATA.md`](docs/ROVO-METADATA.md). We re-check `@forge/cli@latest` daily and will restore `app.rovo` and redeploy `production` before January 5, 2027 as soon as CLI validation accepts it.

---

## Judge Evaluation & External MCP Setup

- **Install on Your Atlassian Cloud Test Site (Production Share Link — Jira + Confluence):** [Install SafeLoop via Atlassian Developer Console](https://developer.atlassian.com/console/install/f569e99d-8564-424d-bd84-2d99be311944?signature=AYABeNBUqm90gttROIoJjICqkIcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBgleVS59AAadLF9mlIauysgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDONlQZ8iLN7nqOM%2FCAIBEIA7N0%2Fuc0DA0Xf9NN5BGcNGH%2FxWcLfHhxGJPg9i%2BABR51qqmZ4zB3EXFFEjDegjjV%2FZURBKcmaKI624eKwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLTzZWjgAwRjw%2F2yDASM6%2FAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMZWqjVkKgPHnu94xIAgEQgDueQxyR%2FyWbyIiSi%2FQyQ27VE%2B5VR6wTMLqzqjTbPg%2FZfwsCR1HChcWxPlcdGNEov6tL6stuTFsSIAL93wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAf1HnqwgZsWhSpVW1RjcuJ0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxaGseZCc9UXma6XIkCARCAOyqNnt47T7roP6J%2F5wMO7MOW4Cdh318tAf%2B3hhYJGonlWMRbpgoZxC%2Bo5APfdFE08%2F6xTsnI2nd0QGhAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFW09KZ1f0McGRVfGqbEHtv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ2kul%2B6NPGgPkQ34AupQH%2FJposAFA77R0K9lA41PN9Bvig2n0g6YCtxr4tTjHw3Gjr1tOJPwAhhaV3XUhcjHgbT3Y%3D&product=jira&product=confluence)
- **Step-by-Step Evaluation Script:** Follow [`docs/JUDGE_TESTING_GUIDE.md`](docs/JUDGE_TESTING_GUIDE.md) for the complete 4-part evaluation walkthrough:

1. **Test 1 — 3-Bay Anti-Hardcoding Contrast:** Open a Jira project where you have **Project Administrator (`ADMINISTER_PROJECTS`)** permission (required for seeding, resetting, and recording EHS sign-off) -> **`SafeLoop Safety Command Center`** -> click **`Seed 3-Bay Demo Plant (AutoPress Mfg.)`** and inspect the `100` / `30` / `5` scorecard and `StackBarChart`.
2. **Test 2 — Live External CMMS Intake & Plant-Wide Recurrence:** Click **`Import External CMMS Near-Miss`** for `BAY-02-WELD` with `fluid_leak` (default), submit, and watch the Jira ticket creation, stacked bar chart, deterministic score, and advisory **Plant-Wide Hazard Recurrence** banner (`BAY-04-PRESS (3)` and `BAY-02-WELD (1)`) update live.
3. **Test 3 — Issue Panel & Rovo Human-in-the-Loop:** Open any seeded `BAY-04-PRESS` Jira ticket -> inspect **`SafeLoop Drift Radar`** -> click **`Open in Rovo EHS Officer`** -> verify `ENG-412` (`2,500 -> 3,200 PSI`), ISO 45001:2018 hierarchy-of-controls guidance, and explicit confirmation gating before draft/PM writes.
4. **Test 4 — Atlassian MCP Bonus:** In **Atlassian Administration (`admin.atlassian.com`) -> Apps -> Sites -> [Your Site] -> Connected apps**, open **`SafeLoop` -> Details -> TOOLS** and enable **`Expose tools to MCP-compatible apps`**, then connect any OAuth 2.1 MCP client to `https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944` using [`mcp-client-skill/SKILL.md`](mcp-client-skill/SKILL.md).

---

## License

Released under the [MIT License](LICENSE).
