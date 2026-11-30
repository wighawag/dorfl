---
'dorfl': patch
---

A push to a protected `main` is reported as a refusal everywhere dorfl writes `main`, not only in `requeue -m`. On a protected `main`, the merge-mode done-move used to be read as a sibling advancing `main`, because every failed push prints `failed to push some refs`. It then re-rebased and re-pushed up to the `mergeRetries` ceiling (1000 by default). The `advance` create path (promote an observation, mint an ADR) retried a refusal as "main advanced under us" and ended with "main is contended. Try again shortly." Both now stop after the first refused push. The tree-less advance publish no longer treats a bare `[remote rejected]` from a non-protection hook as contention.

Every such message now says what happened, in the form `<arbiter>/main is protected; dorfl could not write <what> to it`, followed by the remote's own text. When the agent STOPS and the stuck surface cannot be written to `main`, dorfl now says that the lock is still held and that nothing on the arbiter records the reason. `status --reconcile-locks` now lists the locks it released next to the stranded questions it could not drain, and no longer says "state left untouched" when it released locks. The `requeue -m` help now explains what happens on a protected `main`.
