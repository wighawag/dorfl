import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseContextGate} from '../src/context-gate.js';
import {loadRepoConfig, REPO_CONFIG_FILENAME} from '../src/repo-config.js';
import {
	ensureMirrorMain,
	loadRepoConfigFromMirrorMain,
	resolveRepoConfigFromMirror,
} from '../src/repo-mirror.js';
import {mergeConfig} from '../src/config.js';
import {
	makeScratch,
	seedRepoWithArbiter,
	gitEnv,
	gitIn,
	rmrf,
	type Scratch,
} from './helpers/gitRepo.js';

const CONTEXT = [
	'# CONTEXT',
	'',
	'## Gate',
	'',
	'The acceptance gate.',
	'',
	'```sh',
	'# prepare',
	'pnpm install --frozen-lockfile',
	'# verify',
	'pnpm format:check',
	'# a comment, not a command',
	'pnpm test',
	'```',
	'',
	'## Conventions',
	'',
	'```sh',
	'# verify',
	'not-the-gate',
	'```',
	'',
].join('\n');

describe('parseContextGate', () => {
	it('reads the prepare and verify parts of the first block under ## Gate', () => {
		expect(parseContextGate(CONTEXT)).toEqual({
			prepare: ['pnpm install --frozen-lockfile'],
			verify: ['pnpm format:check', 'pnpm test'],
		});
	});

	it('returns nothing when there is no ## Gate section', () => {
		expect(parseContextGate('# CONTEXT\n\n## Conventions\n')).toEqual({});
	});

	it('stops at the next section when the gate section has no block', () => {
		const text = '## Gate\n\nTODO\n\n## Other\n\n```sh\n# verify\nx\n```\n';
		expect(parseContextGate(text)).toEqual({});
	});

	it('reads CRLF line endings and ~~~ fences', () => {
		const text = '## Gate\r\n\r\n~~~sh\r\n# verify\r\ncargo test\r\n~~~\r\n';
		expect(parseContextGate(text)).toEqual({verify: ['cargo test']});
	});

	it('accepts trailing text after a marker word', () => {
		const text =
			'## Gate\n\n```sh\n# prepare (once)\nnpm ci\n# verify: cheapest first\nnpm test\n```\n';
		expect(parseContextGate(text)).toEqual({
			prepare: ['npm ci'],
			verify: ['npm test'],
		});
	});

	it('allows a verify-only gate', () => {
		const text = '## Gate\n\n```sh\n# verify\ncargo test\n```\n';
		expect(parseContextGate(text)).toEqual({verify: ['cargo test']});
	});
});

describe('loadRepoConfig: the CONTEXT.md gate fills what dorfl.json leaves unset', () => {
	let repo: string;
	beforeEach(() => {
		repo = mkdtempSync(join(tmpdir(), 'dorfl-context-gate-'));
	});
	afterEach(() => rmrf(repo));

	it('takes the gate from CONTEXT.md when there is no dorfl.json', () => {
		writeFileSync(join(repo, 'CONTEXT.md'), CONTEXT);
		const {config} = loadRepoConfig(repo);
		expect(config.verify).toEqual(['pnpm format:check', 'pnpm test']);
		expect(config.prepare).toBe('pnpm install --frozen-lockfile');
	});

	it('keeps a verify set in dorfl.json and fills only the missing prepare', () => {
		writeFileSync(join(repo, 'CONTEXT.md'), CONTEXT);
		writeFileSync(
			join(repo, REPO_CONFIG_FILENAME),
			JSON.stringify({verify: 'make check', harness: 'pi'}),
		);
		const {config} = loadRepoConfig(repo);
		expect(config.verify).toBe('make check');
		expect(config.prepare).toBe('pnpm install --frozen-lockfile');
	});

	it('ignores CONTEXT.md entirely when dorfl.json sets both keys', () => {
		writeFileSync(join(repo, 'CONTEXT.md'), CONTEXT);
		writeFileSync(
			join(repo, REPO_CONFIG_FILENAME),
			JSON.stringify({verify: 'make check', prepare: 'make deps'}),
		);
		const {config} = loadRepoConfig(repo);
		expect(config.verify).toBe('make check');
		expect(config.prepare).toBe('make deps');
	});

	it('leaves the gate unset when neither file declares one', () => {
		writeFileSync(join(repo, 'CONTEXT.md'), '# CONTEXT\n');
		const {config} = loadRepoConfig(repo);
		expect(config.verify).toBeUndefined();
		expect(config.prepare).toBeUndefined();
	});
});

describe('resolveRepoConfigFromMirror: the CONTEXT.md gate on main', () => {
	let scratch: Scratch;
	beforeEach(() => {
		scratch = makeScratch('dorfl-context-gate-mirror-');
	});
	afterEach(() => scratch.cleanup());

	it('reads the gate from main:CONTEXT.md when main has no dorfl.json verify', () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, []);
		writeFileSync(join(repo, 'CONTEXT.md'), CONTEXT);
		gitIn(['add', '-A'], repo);
		gitIn(['commit', '-q', '-m', 'gate in CONTEXT.md'], repo);
		gitIn(['push', '-q', 'arbiter', 'main'], repo);

		const env = gitEnv();
		const mirror = ensureMirrorMain({
			url: `file://${arbiter}`,
			workspacesDir: join(scratch.root, '.dorfl'),
			env,
		});
		const config = resolveRepoConfigFromMirror({
			mirrorPath: mirror.path,
			global: mergeConfig({}),
			env,
		});
		expect(config.verify).toEqual(['pnpm format:check', 'pnpm test']);
		expect(config.prepare).toBe('pnpm install --frozen-lockfile');
		// The same loader serves `do --remote` (cli.ts resolveRemoteRepoConfig).
		const loaded = loadRepoConfigFromMirrorMain(mirror.path, 'label', env);
		expect(loaded.config.verify).toEqual(['pnpm format:check', 'pnpm test']);
	});
});
