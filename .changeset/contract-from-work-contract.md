---
'dorfl': minor
---

The `work/` contract moved to its own repo and npm package, `work-contract`. dorfl depends on it at an exact version and bundles its protocol docs and skills, so `dorfl sync`, `dorfl skills add` and the in-band prompt behave as before. dorfl's own repo now keeps only its runner skills, `drive-tasks` and `merge-prs`.
