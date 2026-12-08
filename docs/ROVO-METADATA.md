# SafeLoop `app.rovo` Metadata Archive

Temporarily omitted from [manifest.yml](../manifest.yml) because `@forge/cli@16.1.0` (`@forge/manifest@13.10.0` / `13.11.0-next.2`) currently rejects `app.rovo` in `SchemaValidator` (`app should NOT have additional property 'rovo'`).

**Daily Pre-Judging Re-Check Plan:** Atlassian begins enforcing `app.rovo` for `rovo:skill` and `rovo:mcp` apps on **January 5, 2027** (the same day Codegeist 2026 judging opens). Run `npm install -g @forge/cli@latest && forge lint` daily, and as soon as `@forge/manifest` accepts `app.rovo`, restore this block under `app:` in `manifest.yml` and redeploy `production` (`forge deploy -e production`) prior to **January 5, 2027**:

```yaml
  rovo:
    tag: safeloop
    description: Deterministic manufacturing SOP drift auditor and ISO 45001 EHS assistant.
    keywords:
      - ehs
      - safety
      - sop
      - iso45001
      - manufacturing
```
