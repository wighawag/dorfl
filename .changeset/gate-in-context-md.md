---
'dorfl': minor
---

The acceptance gate can live in the repo's `CONTEXT.md` instead of `dorfl.json`. The contract now names a `## Gate` section of `CONTEXT.md` (one fenced `sh` block with a `# prepare` part and a `# verify` part) as the gate's home, so a repo needs no runner config to declare it. dorfl reads `verify` and `prepare` from `dorfl.json` first and fills whichever is unset from that section, in a checkout, on the hub mirror's `main` and for `do --remote`. The `setup` skill writes the gate there and writes `dorfl.json` only when the dorfl runner will drive the repo.

New skill `build-spec`: build one tasked spec on its own local branch with a Ralph loop, one fresh agent per task (build test-first, gate, one read-only review, commit, start the next). It needs no runner and never pushes. `one-shot` now builds each spec it tasks with `build-spec`.
