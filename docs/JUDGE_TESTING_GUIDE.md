# SafeLoop — Codegeist 2026 Judge Testing Guide

- **Submission Track:** Apps for Specialized Industries (Manufacturing EHS)
- **Bonus Target:** Best App with Atlassian MCP (`rovo:mcp` + [mcp-client-skill/SKILL.md](../mcp-client-skill/SKILL.md))
- **Architecture:** Atlassian Forge (`nodejs22.x`), TypeScript, 100% Native UI Kit (`@forge/react` with `render: native`, zero Custom UI iframes, zero `graph:connector`), deterministic scoring via `evaluateWorkstationDrift()`

> [!IMPORTANT]
> **Mandatory EHS Advisory Notice (`humanDecisionNotice`):**
> `Advisory hazard signal only — qualified EHS human review and formal sign-off are required before authorizing production changes or operation (ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2).`
> SafeLoop never automates equipment clearance and never claims that any bay or machine is cleared for operation, authorized to run, or free of hazard.

---

## Installation via Forge Share Link

1. Open the SafeLoop **[Production Forge Share Link](https://developer.atlassian.com/console/install/f569e99d-8564-424d-bd84-2d99be311944?signature=AYABeNBUqm90gttROIoJjICqkIcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBgleVS59AAadLF9mlIauysgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDONlQZ8iLN7nqOM%2FCAIBEIA7N0%2Fuc0DA0Xf9NN5BGcNGH%2FxWcLfHhxGJPg9i%2BABR51qqmZ4zB3EXFFEjDegjjV%2FZURBKcmaKI624eKwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLTzZWjgAwRjw%2F2yDASM6%2FAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMZWqjVkKgPHnu94xIAgEQgDueQxyR%2FyWbyIiSi%2FQyQ27VE%2B5VR6wTMLqzqjTbPg%2FZfwsCR1HChcWxPlcdGNEov6tL6stuTFsSIAL93wAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAf1HnqwgZsWhSpVW1RjcuJ0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxaGseZCc9UXma6XIkCARCAOyqNnt47T7roP6J%2F5wMO7MOW4Cdh318tAf%2B3hhYJGonlWMRbpgoZxC%2Bo5APfdFE08%2F6xTsnI2nd0QGhAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFW09KZ1f0McGRVfGqbEHtv%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ2kul%2B6NPGgPkQ34AupQH%2FJposAFA77R0K9lA41PN9Bvig2n0g6YCtxr4tTjHw3Gjr1tOJPwAhhaV3XUhcjHgbT3Y%3D&product=jira&product=confluence)** on your Atlassian Cloud test site.
2. Install onto **Jira first**, then install onto **Confluence** on the same site (having at least one accessible Confluence space enables live SOP pages and child redline drafts in `CONFLUENCE` mode).
3. **Graceful Jira-Only Fallback:** If you install SafeLoop on Jira without Confluence, the app automatically operates in `KVS_FALLBACK_NO_CONFLUENCE` mode using Forge Key-Value Storage (`@forge/kvs`) and surfaces a clear storage-mode indicator across panels, command center, and Rovo actions.
4. **Rovo Note:** Testing Test 3's Rovo agent walkthrough requires Atlassian Rovo to be enabled on your site. If Rovo is unavailable on the site, SafeLoop displays a helpful fallback notice while all deterministic Jira/Confluence workflows continue functioning.

---

## Test 1 — 3-Bay Anti-Hardcoding Contrast

1. Open a Jira project where you have **Project Administrator (`ADMINISTER_PROJECTS`)** permission (required to seed/reset demo data and record EHS sign-off) and select **SafeLoop Safety Command Center** in the left project sidebar (`jira:projectPage`).
2. Confirm the top `SectionMessage` surfaces `humanDecisionNotice` and the current Confluence/KVS storage status.
3. Click **"Seed 3-Bay Demo Plant (AutoPress Mfg.)"** (safe and idempotent if clicked again; **"Reset Demo Data"** is available if you want to restore the baseline state later).
4. Inspect the `DynamicTable` scorecard and `StackBarChart` (30-day near-miss distribution stacked by normalized hazard mechanism) to confirm three distinct deterministic evaluations computed by `evaluateWorkstationDrift()` (zero hardcoded bay scores):

| Workstation ID | Score | Tier | `driftConfirmed` | Deterministic Signals & ISO 45001:2018 Context |
| --- | --- | --- | --- | --- |
| `BAY-04-PRESS` | **100** | `CRITICAL_DRIFT` | **Yes** (`true`) | 3 `fluid_leak` near-misses (including 1 high-energy line stop), unreviewed MoC `ENG-412` (`2,500 -> 3,200 PSI`), SOP age `425` days — triggers Clauses **10.2**, **8.1.3**, **8.1.2** |
| `BAY-07-ASSY` | **30** | `ELEVATED_WATCH` | **No** (`false`) | 3 unrelated near-misses (`housekeeping`, `lighting`, `ergonomic`), `0` unreviewed MoC changes, SOP age `210` days — false-positive guard prevents unnecessary SOP rewrites |
| `BAY-02-WELD` | **5** | `LOW_SIGNAL` | **No** (`false`) | 1 `housekeeping` near-miss, `0` unreviewed MoC changes, SOP age `45` days |

---

## Test 2 — Live External CMMS Intake

1. In **SafeLoop Safety Command Center**, click **"Import External CMMS Near-Miss"** to open the native UI Kit modal.
2. Fill in the form:
   - **Workstation ID:** `BAY-02-WELD`
   - **Hazard Mechanism:** `fluid_leak` (default — also triggers the advisory **Plant-Wide Hazard Recurrence** banner across `BAY-04-PRESS` and `BAY-02-WELD`)
   - **High-Energy / Line-Stop:** Leave off (or toggle on to observe the `+10` severity escalation points and Clause `8.1.2` trigger)
   - **Summary:** Enter a brief shop-floor observation (for example, `Coolant seal drip near weld fixture clamp`)
3. Submit the form and verify:
   - A real Jira issue (`[BAY-02-WELD] CMMS Near-Miss: ...`) is created in the project with labels `safeloop`, `external-cmms`, and `BAY-02-WELD`.
   - The `StackBarChart` updates immediately with the new mechanism segment on `BAY-02-WELD`.
   - `BAY-02-WELD`'s deterministic score recomputes live (`5` -> **`10`** with toggle off, or **`20`** with High-Energy / Line-Stop enabled; submitting a second matching `fluid_leak` event creates a 2-ticket mechanism cluster and transitions `BAY-02-WELD` to **`25`+** / `ELEVATED_WATCH` with `driftConfirmed: true` and Clauses `10.2`, `8.1.2`).
   - An advisory **Plant-Wide Hazard Recurrence** banner appears above the scorecard noting `Fluid / hydraulic leak` across `BAY-04-PRESS (3)` and `BAY-02-WELD (1)` without altering individual bay scores.

---

## Test 3 — Issue Panel & Rovo Human-in-the-Loop

1. Open any seeded **`BAY-04-PRESS`** Jira issue (such as a hydraulic `fluid_leak` near-miss or the `MoC ENG-412` ticket).
2. Inspect **SafeLoop Drift Radar** (`jira:issuePanel`):
   - Confirm score **`100 / 100`** (`CRITICAL_DRIFT`), `driftConfirmed` indicator, and 4-factor breakdown (`40` mechanism cluster + `35` unreviewed MoC + `15` SOP staleness + `10` severity escalation), `sopAgeDays: 425`, linked `ENG-412` detail, triggered ISO 45001:2018 Clauses (`10.2`, `8.1.3`, `8.1.2`), storage mode badge, and the mandatory `humanDecisionNotice` `SectionMessage`.
3. Click **"Open in Rovo EHS Officer"** to open `safeloop-ehs-agent` with the prefilled prompt `"Audit BAY-04-PRESS for SOP drift using evaluate-workstation-drift and fetch-active-sop."`.
4. Verify the agent audit behavior:
   - Invokes `evaluate-workstation-drift` and `fetch-active-sop` (`SOP-B04` rated at `2,500 PSI` vs unreviewed `ENG-412` operating pressure `3,200 PSI`).
   - Prioritizes **engineering controls** (Hierarchy of Controls) ahead of administrative edits per **ISO 45001:2018 Clause 8.1.2**, cites **Clause 8.1.3** (Management of Change) and **Clause 10.2** (Corrective Action), frames any reference to Heinrich's ratio (`1:29:300`) strictly as an **"often-cited industrial safety heuristic"**, and includes `humanDecisionNotice` verbatim.
   - Previews proposed changes and **waits for explicit human confirmation** before invoking write actions.
5. Reply with explicit confirmation (for example, *"Confirmed — draft the SOP revision and create the PM work order"*) and verify:
   - `draft-sop-revision` creates a `[DRAFT - Pending EHS Sign-Off] SOP Revision for BAY-04-PRESS` child page under the active Confluence SOP (or a `KVS-DRAFT-BAY-04-PRESS-*` record in Jira-only fallback mode).
   - `create-pm-work-order` creates a `[BAY-04-PRESS] PM Work Order: ...` Jira issue linked to the `fluid_leak` near-miss cluster and `ENG-412`.
6. *(Optional False-Positive Check)* Ask Rovo `"Why did BAY-07-ASSY not trigger Critical Drift?"` and verify it reports `30` (`ELEVATED_WATCH`, `driftConfirmed: false`), blocks SOP rewrites, and recommends a supervisor bay walkthrough.

---

## Test 4 — Atlassian MCP Bonus (Optional)

1. In **Atlassian Administration -> Apps -> Sites -> [Your Site] -> Connected apps**, open **`SafeLoop` -> Details -> TOOLS** and enable **`Expose tools to MCP-compatible apps`** (`safeloop-ehs-mcp`).
   - External access is **off by default** and exposes **only read-only (`GET`) actions**: `evaluate-workstation-drift` and `fetch-active-sop`.
2. Connect an external MCP client (Claude Code, Cursor, or another MCP-compatible host) to SafeLoop's live Forge MCP endpoint using the configuration snippets and rules in [mcp-client-skill/SKILL.md](../mcp-client-skill/SKILL.md):
   - **Endpoint:** `https://mcp.atlassian.com/forge/f569e99d-8564-424d-bd84-2d99be311944`
3. Run the three verification prompts in [mcp-client-skill/SKILL.md](../mcp-client-skill/SKILL.md) (`BAY-04-PRESS` audit, `BAY-07-ASSY` false-positive check, and cross-bay comparison) and confirm deterministic score parity and verbatim `humanDecisionNotice` output.

---

## Optional Live Verification — Manual Jira Tickets & Closed-Loop EHS Sign-Off

1. **Manual Jira Near-Miss or MoC Ticket:** Create any Jira issue in the project with label `BAY-02-WELD` and a mechanism label (for example, `fluid_leak`, `hydraulic-leak`, or `moc-change`), optionally adding `high-energy` or `line-stop`. Open the issue to see **SafeLoop Drift Radar** link automatically, and refresh **SafeLoop Safety Command Center** to see the score recompute live.
2. **Confluence SOP edit** — Edit the BAY-04-PRESS page and refresh the Command Center. The score should remain at 100 with ENG-412 pending and the same SOP review age. The `fetch-active-sop` tool should show the edit in `lastModifiedAt` while preserving `lastReviewedAt`.
3. **Closed-Loop Human-Only EHS Sign-Off:** As a Jira Project Administrator, click **Record Sign-Off** on `BAY-04-PRESS`, select `ENG-412`, enter a review note, and confirm — `BAY-04-PRESS` drops live from **100** (`Critical Drift`) to **50** (`Elevated Watch`) while recording your `accountId`, timestamp, and note for ISO 45001 traceability.
4. **Older changes** — In a test project with history, check a `moc-change` ticket resolved over 30 days ago but after the last formal SOP review. Confirm it remains pending until sign-off, even if more than 50 other tickets match. An open change shows its report date. Resolving it after sign-off should trigger another review.
