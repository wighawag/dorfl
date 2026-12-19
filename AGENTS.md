# Working in this repo (agent guidance)

Repo-specific etiquette for any agent working in `dorfl`. This is local convenience guidance read by the harness; it is NOT part of the dorfl protocol and the protocol must not depend on it (see the note on git below).

## Formatting — run the writer, not the checker first

To fix formatting, run the **writer** directly:

```sh
pnpm format            # prettier --write . (fixes formatting)
```

Do NOT run `pnpm format:check` first expecting to hand-fix the diff — just run `pnpm format`, then the check passes. (`format:check` is the read-only gate used for verification, not the way to fix things.)

## Acceptance gate

A task is "green" / done-eligible when this passes (equivalent to `dorfl verify`):

```sh
pnpm -r build && pnpm -r test && pnpm format:check
```

Note: `format:check` is a ROOT-only script (`prettier --check .`), so it is `pnpm format:check`, NOT `pnpm -r format:check`. The `-r` form errors `ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT` because no package has that script, whereas `build`/`test` DO exist per-package so the `-r` form is correct for those. This matches the `verify` command in `dorfl.json`.

So a normal finish is: `pnpm format` → confirm `pnpm -r build && pnpm -r test && pnpm format:check` is green.

## Protocol docs and contract skills live in work-contract

The `work/` contract (the protocol docs in `skills/setup/protocol/` and every skill except dorfl's own `drive-tasks` and `merge-prs`) lives in its own repo, `~/dev/github/wighawag/work-contract` (`github.com/wighawag/work-contract`). dorfl depends on the `work-contract` npm package at an EXACT version (`packages/dorfl/package.json` devDependencies) and its build vendors the package's protocol docs into `dist/protocol/` and its skills, plus dorfl's own, into `dist/skills/`.

- **To change a protocol doc or a contract skill:** change it in work-contract and ship it there (its own `AGENTS.md` Shipping section), then bump the exact pin here, rebuild (`pnpm -r build`) and run this checkout's CLI, `node packages/dorfl/dist/cli.js sync`, so this repo's `work/protocol/` copy follows (a globally installed `dorfl` would copy its own bundled docs).
- **`work/protocol/` here is a propagated COPY**, like in any other repo on the contract: never edit it directly.
- **While editing both repos together**, point the pin at the checkout (`pnpm add -D work-contract@link:../../../work-contract` in `packages/dorfl` of the main checkout), and put the exact version back before committing.

## Website (`website/`)

The `website/` folder holds the **Dorfl** marketing/landing site (Dorfl is the new name for this tool) plus the brand assets in `website/branding/`. It has its own scoped guidance in **`website/AGENTS.md`** — read it before working there.

The key rule, repeated here in case nested `AGENTS.md` files are not auto-loaded: the site is scaffolded from our house template `~/dev/github/wighawag/template-svelte-tailwind`, and **any decision/fix/dependency/config choice made while building it may be a general improvement worth backporting to that template.** Record every such deviation in `website/TEMPLATE-NOTES.md` (Dorfl-specific vs. backport-candidate) so template improvements are never silently lost. The site living directly under `website/` (not `website/web/`) is NOT a deviation — it is just a workspace member of this already-existing monorepo.

## Git transitions (reminder only — not the source of truth)

When you are dispatched to build a work task, you do NOT perform git operations on this repo: no stage/commit/push, and do not move files between `work/` folders. The runner/human owns every git-state transition (claim, done-move, commit, integration). Your tests MAY use their own throwaway git repos.

> This is only a local reminder. The authoritative statement is **in-band in the prompt** the runner hands you (and in `work/findings/execution-substrate-decisions.md` §9 + the SPEC): the dorfl protocol states it in the prompt precisely so it does not rely on this file existing. Do not treat this `AGENTS.md` as the protocol's source of truth for the git rule.

## Shipping

1. Commit with a changeset (`.changeset/*.md`) and push to `main`.
2. Release: the `release` workflow opens or updates a "Version Packages" PR. Merging it is the release: the workflow publishes to npm through OIDC trusted publishing, with no token. If npm stages the publish instead of making it public, the human approves it (`npm stage approve`).
3. Downstream, once the version is public on npm: `my-boxes/packages/dorfl.nix` (version, lockfile, `src.hash`, `npmDepsHash`, and `passthru.skills` when a dorfl skill is added or removed; the contract skills come from `work-contract.nix`). Converging a host restarts wherever there, so it stays the human's command.
4. A change to the contract itself ships from work-contract first (its own Shipping section); dorfl then bumps its exact `work-contract` pin and ships as above.
