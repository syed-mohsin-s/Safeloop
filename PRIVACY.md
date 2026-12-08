# SafeLoop Privacy Policy

**Effective Date:** December 8, 2026  
**Repository & Support:** [https://github.com/syed-mohsin-s/Safeloop](https://github.com/syed-mohsin-s/Safeloop)

## 1. Overview & Runs on Atlassian Architecture

SafeLoop is built natively on **Atlassian Forge** (`nodejs22.x`) and is eligible for Atlassian's **Runs on Atlassian** architecture:
- All application logic, deterministic scoring, UI rendering (`@forge/react`), and storage execute strictly inside **Atlassian Cloud infrastructure**.
- SafeLoop makes **zero external network calls** (`no external egress`), uses **no third-party analytics or tracking SDKs**, and transfers **no customer data outside Atlassian Cloud**.

## 2. Data Processed & Stored

SafeLoop processes only operational Environment, Health & Safety (EHS) workstation data required to compute deterministic SOP-drift evaluations:
- **Atlassian Cloud Products (`api.asUser()`):** Jira project metadata, caller permissions (`BROWSE_PROJECTS`, `EDIT_ISSUES`, and `ADMINISTER_PROJECTS` via `/rest/api/3/mypermissions`), issue summaries/labels/links, and Confluence SOP pages/revisions accessed strictly within the authenticated user's permissions using the scopes declared in `manifest.yml`. If Confluence returns `401` or `403`, SafeLoop withholds cached SOP content and returns an access-denied error.
- **Atlassian Forge Key-Value Storage (`@forge/kvs`):** Project-scoped workstation telemetry records (`workstationId`, Jira `projectKey`, near-miss hazard mechanism/timestamp/summary, Management of Change descriptions, SOP page IDs/version numbers/review dates, Confluence-unavailable fallback draft HTML, and qualified EHS sign-off audit entries).
- **EHS Sign-Off Audit Trail:** When a Jira Project Administrator records a qualified EHS SOP sign-off in the SafeLoop Safety Command Center, SafeLoop stores the reviewer's Atlassian `accountId`, sign-off timestamp, review note, and covered MoC change IDs inside site-scoped `@forge/kvs` for ISO 45001 audit traceability.

SafeLoop does **not** collect, index, or store user passwords, email addresses, or behavioral telemetry profiles. Users should avoid entering unrelated personally identifiable information (PII) into near-miss summary or sign-off note text fields.

## 3. External Atlassian MCP Access (`rovo:mcp`)

External access via Atlassian Forge MCP (`safeloop-ehs-mcp`) is **disabled by default** and can only be enabled by an Atlassian organization or site administrator. When enabled, it exposes only read-only (`GET`) tools (`evaluate-workstation-drift` and `fetch-active-sop`) gated by Atlassian OAuth 2.1 user consent and live Jira/Confluence permission checks.

## 4. Data Retention & Deletion

All stored workstation records and sign-off audit entries live inside Atlassian Forge storage (`@forge/kvs`) bound to your Atlassian site installation and are removed when the app is uninstalled or data is cleared per Atlassian Forge platform lifecycle policies.

## 5. Contact

For privacy or support inquiries, please open an issue at [https://github.com/syed-mohsin-s/Safeloop/issues](https://github.com/syed-mohsin-s/Safeloop/issues).
