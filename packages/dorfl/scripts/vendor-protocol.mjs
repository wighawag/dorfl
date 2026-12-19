/**
 * Vendor the SET of runtime-read protocol docs INTO the published package.
 *
 * `resolveProtocolDoc` reads these docs at runtime to assemble spawned-agent
 * prompts (the work-agent prompt + the runner-invoked discipline prompts), AND
 * `dorfl prd-to-spec` re-syncs them into a target repo's `work/protocol/` (the
 * deterministic slice of `setup`). The docs are OWNED by the work-contract repo
 * (`skills/setup/protocol/` there) and reach dorfl through the exact-pinned
 * `work-contract` devDependency. An installed npm CLI has no such dependency
 * and may run against a not-yet-set-up repo (no `work/protocol/`), so the
 * package ships its OWN copies.
 *
 * This step (part of `pnpm build`) copies each doc in {@link DOCS} from the
 * `work-contract` package into `dist/protocol/<name>`, the published-CLI
 * fallback the resolver checks after the target-repo copy.
 *
 * To add a new runtime-read protocol doc: add it in work-contract and ship it
 * there, bump the pin here, append its BASENAME to {@link DOCS}, and have the
 * runner read it via `resolveProtocolDoc('<NAME>.md', cwd)`.
 */
import {copyFileSync, mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * The SET of protocol docs the package vendors. This is the FULL `setup`
 * contract set (kept in lockstep with `PROTOCOL_DOCS` in `src/prd-to-spec.ts`),
 * NOT just the runtime-read subset: `dorfl prd-to-spec` re-syncs ALL of them
 * into a target repo, and the published CLI has no sibling `skills/` tree to
 * read the non-runtime docs (`WORK-CONTRACT.md`, `ADR-FORMAT.md`, the
 * templates) from — so it must ship its own copies of each. The runtime
 * resolver (`resolveProtocolDoc`) reads whichever subset it needs from the same
 * `dist/protocol/` dir. Adding a new protocol doc appends its BASENAME here.
 */
const DOCS = [
	'WORK-CONTRACT.md',
	'CLAIM-PROTOCOL.md',
	'REVIEW-PROTOCOL.md',
	'SURFACE-PROTOCOL.md',
	'TASKING-PROTOCOL.md',
	'ADR-FORMAT.md',
	'task-template.md',
	'spec-template.md',
];

const here = dirname(fileURLToPath(import.meta.url));
// The source is the `work-contract` package (an exact-pinned devDependency):
// the contract's own repo owns `skills/setup/protocol/`.
const contractRoot = dirname(
	createRequire(import.meta.url).resolve('work-contract/package.json'),
);
const srcDir = resolve(contractRoot, 'skills', 'setup', 'protocol');
const destDir = resolve(here, '..', 'dist', 'protocol');

mkdirSync(destDir, {recursive: true});
for (const name of DOCS) {
	copyFileSync(resolve(srcDir, name), resolve(destDir, name));
}
