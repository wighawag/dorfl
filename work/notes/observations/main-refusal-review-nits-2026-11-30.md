---
title: 'Protected-main refusal: review findings left open when it landed'
date: 2026-11-30
---

The protected-main refusal change (changeset `protected-main-refusal`, `packages/dorfl/src/main-refusal.ts`) was reviewed by a subagent before it was committed. Verdict: approve, no blocking finding. These non-blocking findings were not fixed in that commit:

1. **A transient push failure reads as a refusal.** `ledger-write.ts` (around line 536) and `integrator.ts` (around line 764) classify any failed push whose re-read `main` did not move as `refused`, including a connection reset or an HTTP 5xx. The message then says retrying cannot help, and ledger writes that used to retry such a glitch now stop. Suggested fix: when `verified` is true but the remote text has no `[remote rejected]`, `! [rejected]` or protection wording, word it neutrally ("the push failed and main did not move") or retry once.
2. **The refusal text is printed twice** on the promote and mint-ADR paths: `runCasContentionLoop` notes it (`advancing-lock.ts` around line 535), then `triage-persist.ts` (around line 549) and `mint-adr.ts` note it again, against the "report it once" comment. The remote text can be up to 2000 characters.
3. **A refusal is labelled `usage-error`** in `triage-persist.ts` (around lines 551 to 556) and `mint-adr.ts` (around line 260). The exit code is right; the label is misleading.
4. **One STOP path does not say the lock is still held.** The empty-diff STOP in `do.ts` (around lines 2051 to 2053) leaves it out when the surface fails, so the changeset's claim is only half delivered.
5. **Two doc comments sit above the wrong function:** `needs-attention.ts` (around lines 2248 to 2253, the old `runTreelessLedgerMove` comment above `refusedText`) and `integration-core.ts` (around lines 1976 to 1980, the "Race-1 needs-attention route" comment above `mergeRefusedRoute` instead of `mergeNonFastForwardRoute`).
6. **Missing tests:** the `verified: false` fallbacks (arbiter cannot be re-read), and a merge-mode push that a sibling advances in the new test file (existing Race-1 suites likely cover the latter).
7. **Ref-lock collision:** if two pushes collide on `cannot lock ref` and the other also fails, `main` stays put and the merge path reports a refusal instead of retrying. The work is kept (needs-attention), so nothing is lost.

Items 1 and 4 are the ones worth a follow-up task.
