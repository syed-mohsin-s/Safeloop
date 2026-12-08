# SafeLoop Privacy Policy

**Effective Date:** December 8, 2026  
**Repository & Support:** [https://github.com/syed-mohsin-s/Safeloop](https://github.com/syed-mohsin-s/Safeloop)

## 1. Overview & Runs on Atlassian Architecture

SafeLoop is built natively on **Atlassian Forge** (`nodejs22.x`) and is eligible for Atlassian's **Runs on Atlassian** architecture:
- All application logic, deterministic scoring, UI rendering (`@forge/react`), and storage execute strictly inside **Atlassian Cloud infrastructure**.
- SafeLoop makes **zero external network calls** (`no external egress`), uses **no third-party analytics or tracking SDKs**, and transfers **no customer data outside Atlassian Cloud**.

## 2. Data Processed & Stored

SafeLoop processes only operational Environment, Health & Safety (EHS) workstation data required to compute deterministic SOP-drift evaluations:
- **Atlassian Cloud Products (`api.asUser()`):** Jira project metadata, issue summaries/labels/links, and Confluence SOP pages/drafts accessed strictly within the authenticated user's permissions using the scopes declared in `manifest.yml`.
- **Atlassian Forge Key-Value Storage (`@forge/kvs`):** Tenant-scoped workstation telemetry records (`workstationId`, Jira `projectKey`, near-miss hazard mechanism/timestamp/summary, Management of Change `ENG-*` descriptions, SOP page IDs/review dates, and Confluence-unavailable fallback draft HTML).

SafeLoop does **not** collect, index, or store user passwords, email addresses, Atlassian `accountId` records, or behavioral telemetry profiles. Users should avoid entering unrelated personally identifiable information (PII) into near-miss summary text fields.

## 3. External Atlassian MCP Access (`rovo:mcp`)

External access via Atlassian Forge MCP (`safeloop-ehs-mcp`) is **disabled by default** and can only be enabled by an Atlassian organization or site administrator. When enabled, it exposes only read-only (`GET`) tools (`evaluate-workstation-drift` and `fetch-active-sop`) gated by Atlassian OAuth 2.1 user consent.

## 4. Data Retention & Deletion

All stored workstation records live inside Atlassian Forge storage (`@forge/kvs`) bound to your Atlassian site installation and are removed when the app is uninstalled or data is cleared per Atlassian Forge platform lifecycle policies.

## 5. Contact

For privacy or support inquiries, please open an issue at [https://github.com/syed-mohsin-s/Safeloop/issues](https://github.com/syed-mohsin-s/Safeloop/issues).
