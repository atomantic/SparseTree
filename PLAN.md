# SparseTree Development Plan

Planned work lives in [GitHub Issues](https://github.com/atomantic/SparseTree/issues). This file no longer tracks tasks.

For project mission and milestones, see [GOALS.md](./GOALS.md).
For completed work, see [DONE.md](./DONE.md).
For phase-by-phase implementation history, see [docs/roadmap.md](./docs/roadmap.md).

## Architecture Reference

```
┌─────────────────────────────────────────────────────────────────┐
│  Layer 3: Local Overrides — user edits survive provider re-sync │
├─────────────────────────────────────────────────────────────────┤
│  Layer 2: Normalized Data — facts, relationships, events (SQL)  │
├─────────────────────────────────────────────────────────────────┤
│  Layer 1: Raw Provider Cache — immutable JSON from providers    │
└─────────────────────────────────────────────────────────────────┘
```

**Raw provider JSON is the source of truth for downloaded data.** PostgreSQL is a rebuildable query store, while local overrides remain authoritative during provider refresh. All providers (FamilySearch, Ancestry, WikiTree, etc.) are equal downstream sources.

See [docs/architecture.md](./docs/architecture.md) for full detail.
