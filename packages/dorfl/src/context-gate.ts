/**
 * The contract's acceptance gate, read from the `## Gate` section of a repo's
 * root `CONTEXT.md` (`work/protocol/WORK-CONTRACT.md`, "The acceptance gate").
 *
 * The section holds one fenced `sh` block with two marked parts:
 *
 * ```sh
 * # prepare
 * pnpm install --frozen-lockfile
 * # verify
 * pnpm format:check && pnpm test
 * ```
 *
 * Each non-empty, non-comment line under a marker is one command. `dorfl.json`
 * still wins: this section only fills a `verify` / `prepare` the repo config
 * leaves unset, so a repo that has both keeps today's behaviour, and a repo with
 * no `dorfl.json` at all gets its gate from the contract's own home.
 */
import type {PartialConfig} from './config.js';
import type {LoadedRepoConfig} from './repo-config.js';

/** The root file the gate section lives in. */
export const CONTEXT_FILENAME = 'CONTEXT.md';

/** The parsed gate: each part is the list of its command lines. */
export interface ContextGate {
	prepare?: string[];
	verify?: string[];
}

const HEADING = /^##\s+Gate\s*$/i;
const NEXT_SECTION = /^#{1,2}\s+\S/;
const FENCE = /^\s*(```|~~~)/;
// The marker word may carry trailing text (`# verify: cheapest first`).
const MARKER = /^#\s*(prepare|verify)\b/i;

/**
 * Parse the `## Gate` section of a `CONTEXT.md`. Returns `{}` when there is no
 * such section, no fenced block in it, or no marked part with a command. Only
 * the FIRST fenced block of the section is read.
 */
export function parseContextGate(content: string): ContextGate {
	const lines = content.split(/\r?\n/);
	const start = lines.findIndex((l) => HEADING.test(l));
	if (start < 0) {
		return {};
	}
	let inBlock = false;
	let part: 'prepare' | 'verify' | undefined;
	const gate: ContextGate = {};
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i];
		if (!inBlock) {
			if (NEXT_SECTION.test(line)) {
				break;
			}
			if (FENCE.test(line)) {
				inBlock = true;
			}
			continue;
		}
		if (FENCE.test(line)) {
			break;
		}
		const trimmed = line.trim();
		const marker = MARKER.exec(trimmed);
		if (marker) {
			part = marker[1].toLowerCase() as 'prepare' | 'verify';
			continue;
		}
		if (trimmed === '' || trimmed.startsWith('#') || part === undefined) {
			continue;
		}
		(gate[part] ??= []).push(trimmed);
	}
	return gate;
}

/** A gate part as the config expects it: one command stays a string. */
function asVerifyConfig(commands: string[]): string | string[] {
	return commands.length === 1 ? commands[0] : commands;
}

/**
 * Fill `verify` / `prepare` into an already-loaded repo config from a
 * `CONTEXT.md`'s gate section, for each key the repo config leaves unset.
 * `contextContent` undefined (no `CONTEXT.md`) returns `loaded` unchanged.
 */
export function withContextGate(
	loaded: LoadedRepoConfig,
	contextContent: string | undefined,
): LoadedRepoConfig {
	if (contextContent === undefined || !needsContextGate(loaded)) {
		return loaded;
	}
	const gate = parseContextGate(contextContent);
	const fill: PartialConfig = {};
	if (loaded.config.verify === undefined && gate.verify) {
		fill.verify = asVerifyConfig(gate.verify);
	}
	if (loaded.config.prepare === undefined && gate.prepare) {
		fill.prepare = asVerifyConfig(gate.prepare);
	}
	if (Object.keys(fill).length === 0) {
		return loaded;
	}
	return {...loaded, config: {...loaded.config, ...fill}};
}

/**
 * True when the loaded repo config leaves `verify` or `prepare` unset, so the
 * `CONTEXT.md` gate could fill something. Callers use it to skip reading
 * `CONTEXT.md` at all when `dorfl.json` already sets both.
 */
export function needsContextGate(loaded: LoadedRepoConfig): boolean {
	return (
		loaded.config.verify === undefined || loaded.config.prepare === undefined
	);
}
