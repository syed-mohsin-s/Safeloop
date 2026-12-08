# SafeLoop `app.rovo` Metadata Archive

Temporarily removed from [manifest.yml](../manifest.yml) because `@forge/cli@16.1.0` (`@forge/manifest@13.10.0`) rejects `app.rovo` in `SchemaValidator` (`app should NOT have additional property 'rovo'`).

**Phase 5 Reminder:** Before the **December 19** code freeze, run `npm install -g @forge/cli@latest` to re-check whether `@forge/manifest` supports `app.rovo`, and restore this block under `app:` in `manifest.yml` prior to Atlassian's **January 5, 2027** enforcement for `rovo:skill` and `rovo:mcp` apps:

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
