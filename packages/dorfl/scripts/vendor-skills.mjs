/**
 * Vendor the SET of hand-authored skill directories INTO the published package.
 *
 * Two sources: the contract's skills (`setup`, `to-spec`, `build-spec`, and
 * the rest), from the exact-pinned `work-contract` devDependency, and dorfl's
 * own runner skills at the monorepo root (`drive-tasks`, `merge-prs`). An
 * installed npm package cannot reference files outside itself, and `dorfl
 * skills add` needs a bundled copy on a machine with no dorfl checkout, so the
 * package ships its OWN copy of both.
 *
 * This step (part of `pnpm build`, sibling of `vendor-protocol.mjs`) mirrors
 * every top-level directory of both sources that contains a `SKILL.md` into
 * `dist/skills/<name>/` (recursively), and fails on a name present in both.
 * The runtime resolver (`resolveSkillsSourceDir` in `install-skills.ts`) reads
 * `dist/skills/` first.
 *
 * Kept as a sibling (not appended to `vendor-protocol.mjs`) because the two
 * copy DIFFERENT concept sets — the CONTRACT DOCS versus the SKILLS — into
 * DIFFERENT dest subtrees, and each has its own DOC set / SKILL set that
 * evolves independently. One skill added upstream should not require touching
 * a script whose top-of-file comment is about protocol docs.
 */
import {cpSync, existsSync, mkdirSync, readdirSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Two sources: the contract's skills, from the `work-contract` package (an
// exact-pinned devDependency), and dorfl's own runner skills at the monorepo
// root (`drive-tasks`, `merge-prs`).
const contractRoot = dirname(
	createRequire(import.meta.url).resolve('work-contract/package.json'),
);
const srcDirs = [
	join(contractRoot, 'skills'),
	resolve(here, '..', '..', '..', 'skills'),
];
const destDir = resolve(here, '..', 'dist', 'skills');

// Clean-slate the dest so a skill removed upstream is removed here too.
rmSync(destDir, {recursive: true, force: true});
mkdirSync(destDir, {recursive: true});

const seen = new Map();
for (const srcDir of srcDirs) {
	for (const entry of readdirSync(srcDir, {withFileTypes: true})) {
		if (!entry.isDirectory()) continue;
		const from = join(srcDir, entry.name);
		// Only vendor directories that carry a `SKILL.md` (the shape the vendored
		// harness map's `discoverSkills` expects). Silently skip anything else so
		// a stray dir under `skills/` never surfaces as a broken install target.
		if (!existsSync(join(from, 'SKILL.md'))) continue;
		if (seen.has(entry.name)) {
			throw new Error(
				`skill "${entry.name}" exists in both ${seen.get(entry.name)} and ${srcDir}`,
			);
		}
		seen.set(entry.name, srcDir);
		cpSync(from, join(destDir, entry.name), {recursive: true});
	}
}
