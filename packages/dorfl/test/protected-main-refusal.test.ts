import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
	writeFileSync,
	readFileSync,
	mkdirSync,
	chmodSync,
	existsSync,
} from 'node:fs';
import {join} from 'node:path';
import {
	currentLedgerWrite,
	ledgerWrite,
	type ApplyTransitionInput,
} from '../src/ledger-write.js';
import {
	surfaceStuckToNeedsAttention,
	reconcileTerminalQuestionResidue,
} from '../src/needs-attention.js';
import {
	createItemThroughCas,
	runCasContentionLoop,
} from '../src/advancing-lock.js';
import {acquireItemLock} from '../src/item-lock.js';
import {performClaim} from '../src/claim-cas.js';
import {performIntegration} from '../src/integration-core.js';
import {pushTreelessResult} from '../src/advance-treeless-publish.js';
import {newSidecar, serialiseSidecar} from '../src/sidecar.js';
import {run} from '../src/git.js';
import {
	makeScratch,
	seedRepoWithArbiter,
	gitEnv,
	gitIn,
	fixtureFolderRel,
	rmrf,
	type Scratch,
} from './helpers/gitRepo.js';

/**
 * A write to the arbiter's `main` that the remote REFUSES (a protected branch: a
 * required status check, so every change must land through a pull request) is
 * not contention and must never be retried or reported as "main advanced under
 * us". Field report: wighawag/rocketh, whose `main` requires the `verify` check.
 *
 * The arbiter is a local `--bare` repo. Its `pre-receive` hook refuses every
 * update of `refs/heads/main` with the exact text GitHub sends for that rule, so
 * the client sees what it sees against GitHub (`remote: error: GH006: ...`, then
 * `! [remote rejected] ... (pre-receive hook declined)`; GitHub says
 * `protected branch hook declined` in the parenthesis). Lock refs and `work/*`
 * branches stay writable, exactly as on GitHub where the rule covers `main` only.
 * Every refused attempt is appended to a log so a test can count retries. No real
 * remote is touched.
 */

const ARBITER = 'arbiter';
const GH006 = 'GH006: Protected branch update failed for refs/heads/main.';
const REQUIRED_CHECK = 'Required status check "verify" is expected.';

let scratch: Scratch;
beforeEach(() => {
	scratch = makeScratch('dorfl-protected-main-');
});
afterEach(() => {
	vi.restoreAllMocks();
	scratch.cleanup();
});

/** The attempts log the protection hook appends to (one line per refused push). */
function attemptsLog(arbiter: string): string {
	return join(arbiter, 'refused-main-pushes.log');
}

/** Install a GitHub-shaped branch-protection `pre-receive` hook on the bare arbiter. */
function protectMain(arbiter: string): void {
	const hooks = join(arbiter, 'hooks');
	mkdirSync(hooks, {recursive: true});
	const hook = join(hooks, 'pre-receive');
	writeFileSync(
		hook,
		[
			'#!/bin/sh',
			'while read old new ref; do',
			'  if [ "$ref" = "refs/heads/main" ]; then',
			`    echo "$new" >> "${attemptsLog(arbiter)}"`,
			`    echo "error: ${GH006}" >&2`,
			`    echo 'error: ${REQUIRED_CHECK}' >&2`,
			'    exit 1',
			'  fi',
			'done',
			'exit 0',
			'',
		].join('\n'),
	);
	chmodSync(hook, 0o755);
}

/** How many `main` pushes the protection hook refused. */
function refusedAttempts(arbiter: string): number {
	const log = attemptsLog(arbiter);
	if (!existsSync(log)) return 0;
	return readFileSync(log, 'utf8')
		.split('\n')
		.filter((l) => l.trim() !== '').length;
}

/** Advance the arbiter's `main` from a separate clone: real contention. */
function advanceMainFromElsewhere(arbiter: string, label: string): void {
	const dest = join(scratch.root, `racer-${label}`);
	const env = gitEnv();
	run('git', ['clone', '-q', `file://${arbiter}`, dest], scratch.root, {env});
	writeFileSync(join(dest, `${label}.txt`), `${label}\n`);
	run('git', ['add', '-A'], dest, {env});
	run('git', ['commit', '-q', '-m', `racer ${label}`], dest, {env});
	const pushed = run('git', ['push', '-q', 'origin', 'HEAD:main'], dest, {env});
	expect(pushed.status).toBe(0);
	rmrf(dest);
}

function arbiterMain(arbiter: string): string {
	return run('git', ['rev-parse', 'main'], arbiter, {
		env: gitEnv(),
	}).stdout.trim();
}

/** A one-commit transition on top of `base`, on a throwaway ref. */
function trivialTransition(repo: string): {base: string; head: string} {
	gitIn(['fetch', '-q', ARBITER], repo);
	const base = gitIn(['rev-parse', `${ARBITER}/main`], repo).trim();
	const head = run(
		'git',
		['commit-tree', `${base}^{tree}`, '-p', base, '-m', 'chore: noop'],
		repo,
		{env: gitEnv()},
	).stdout.trim();
	gitIn(['update-ref', 'refs/dorfl-test/publish', head], repo);
	return {base, head};
}

describe('the ledger write seam tells a refusal from contention (GitHub-shaped hook)', () => {
	it('a protected main is `refused`, says so, and carries the remote text', async () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, ['seam']);
		protectMain(arbiter);
		const {base, head} = trivialTransition(repo);

		const result = await currentLedgerWrite.applyTransition({
			kind: 'requeue',
			arbiter: ARBITER,
			localBranch: 'refs/dorfl-test/publish',
			expectedBase: base,
			head,
			cwd: repo,
			env: gitEnv(),
		});

		expect(result.kind).toBe('refused');
		expect(result.refusal?.protectedBranch).toBe(true);
		expect(result.refusal?.detail).toContain(GH006);
		expect(result.refusal?.detail).toContain(REQUIRED_CHECK);
		expect(result.message).toMatch(
			/arbiter\/main is protected; dorfl could not write/,
		);
		expect(result.message).not.toMatch(/advanced under us/);
	});

	it('a main that really moved is `rejected` (contention), not refused', async () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, ['seam']);
		const {base, head} = trivialTransition(repo);
		advanceMainFromElsewhere(arbiter, 'mover');

		const result = await currentLedgerWrite.applyTransition({
			kind: 'requeue',
			arbiter: ARBITER,
			localBranch: 'refs/dorfl-test/publish',
			expectedBase: base,
			head,
			cwd: repo,
			env: gitEnv(),
		});

		expect(result.kind).toBe('rejected');
		expect(result.refusal).toBeUndefined();
	});
});

async function claimedTask(slug: string) {
	const seeded = seedRepoWithArbiter(scratch.root, [slug]);
	const acquired = await acquireItemLock({
		item: `task:${slug}`,
		action: 'implement',
		cwd: seeded.repo,
		arbiter: ARBITER,
		env: gitEnv(),
	});
	expect(acquired.outcome).toBe('acquired');
	return seeded;
}

describe('surface (the agent STOPPED) on a protected main', () => {
	it('tries once, never says "main advanced under us", and names what it could not write', async () => {
		const {repo, arbiter} = await claimedTask('alpha');
		protectMain(arbiter);
		const before = arbiterMain(arbiter);

		const notes: string[] = [];
		const result = await surfaceStuckToNeedsAttention({
			cwd: repo,
			slug: 'alpha',
			itemPath: 'work/tasks/ready/alpha.md',
			reason: 'the precondition is not met yet',
			arbiter: ARBITER,
			env: gitEnv(),
			note: (m) => notes.push(m),
		});

		expect(result.surfaced).toBe(false);
		expect(refusedAttempts(arbiter)).toBe(1);
		expect(arbiterMain(arbiter)).toBe(before);
		expect(notes.join('\n')).not.toMatch(/advanced under us/);
		expect(result.reasonNotSurfaced).toMatch(
			/arbiter\/main is protected; dorfl could not write the stuck surface for 'task:alpha' to it/,
		);
		expect(result.reasonNotSurfaced).toContain(GH006);
		expect(result.reasonNotSurfaced).not.toMatch(
			/contention exhausted|after retries|advanced under us/,
		);
	});

	it('real contention still refetches and retries, then lands', async () => {
		const {repo, arbiter} = await claimedTask('beta');
		const original =
			currentLedgerWrite.applyTransition.bind(currentLedgerWrite);
		let calls = 0;
		vi.spyOn(ledgerWrite, 'applyTransition').mockImplementation(
			async (input: ApplyTransitionInput) => {
				calls += 1;
				// Someone else lands on main between our read and our push, once.
				if (calls === 1) advanceMainFromElsewhere(arbiter, 'sibling');
				return original(input);
			},
		);

		const notes: string[] = [];
		const result = await surfaceStuckToNeedsAttention({
			cwd: repo,
			slug: 'beta',
			itemPath: 'work/tasks/ready/beta.md',
			reason: 'red gate',
			arbiter: ARBITER,
			env: gitEnv(),
			note: (m) => notes.push(m),
		});

		expect(result.surfaced).toBe(true);
		expect(calls).toBe(2);
		expect(notes.filter((n) => /main advanced under us/.test(n))).toHaveLength(
			1,
		);
	});
});

describe('advance create (createItemThroughCas) on a protected main', () => {
	it('is refused after ONE attempt, with no contention chatter', async () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, ['keeper']);
		protectMain(arbiter);
		const notes: string[] = [];

		const result = await createItemThroughCas({
			path: 'work/tasks/backlog/new-thing.md',
			content: '---\ntitle: new\n---\n',
			cwd: repo,
			arbiter: ARBITER,
			retries: 3,
			env: gitEnv(),
			note: (m) => notes.push(m),
		});

		expect(result.outcome).toBe('refused');
		expect(result.exitCode).toBe(1);
		expect(refusedAttempts(arbiter)).toBe(1);
		expect(notes.join('\n')).not.toMatch(/advanced under us|contended/);
		expect(result.message).toMatch(
			/arbiter\/main is protected; dorfl could not write the new item 'work\/tasks\/backlog\/new-thing.md' to it/,
		);
	});

	it('the contention loop stops on a refused attempt', async () => {
		let attempts = 0;
		const loop = await runCasContentionLoop({
			attempt: async () => {
				attempts += 1;
				return {kind: 'refused', message: 'main is protected'};
			},
			budget: {retries: 5},
		});
		expect(loop.kind).toBe('refused');
		expect(attempts).toBe(1);
	});
});

describe('merge-mode done-move on a protected main', () => {
	it('does not re-rebase and re-push as if a sibling advanced main', async () => {
		const seeded = seedRepoWithArbiter(scratch.root, ['gamma']);
		const cwd = seeded.repo;
		const claim = await performClaim({
			slug: 'gamma',
			cwd,
			arbiter: ARBITER,
			env: gitEnv(),
		});
		expect(claim.exitCode).toBe(0);
		gitIn(['fetch', '-q', ARBITER], cwd);
		gitIn(['switch', '-q', '-c', 'work/task-gamma', `${ARBITER}/main`], cwd);
		writeFileSync(join(cwd, 'gamma.txt'), 'work\n');
		protectMain(seeded.arbiter);

		const result = await performIntegration({
			cwd,
			arbiter: ARBITER,
			slug: 'gamma',
			source: 'tasks-ready',
			recovering: false,
			verify: 'exit 0',
			mode: 'merge',
			surfaceArbiter: ARBITER,
			mergeRetries: 5,
			mergeJitterMs: 0,
			env: gitEnv(),
		});

		expect(result.outcome).not.toBe('completed');
		// One refused done-move push, then (at most) one refused surface push.
		// Never the five re-pushes of a contention loop.
		expect(refusedAttempts(seeded.arbiter)).toBeLessThanOrEqual(2);
		expect(result.reason ?? '').toMatch(
			/arbiter\/main is protected; dorfl could not write the done-move of 'gamma' to it/,
		);
		expect(result.reason ?? '').not.toMatch(/sibling advanced main/);
	}, 30_000);
});

describe('tree-less publish (advance rungs) on a refused main', () => {
	it('does not treat a non-protection `[remote rejected]` as contention', async () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, ['keeper']);
		// A hook refusal that names no protection rule (e.g. a workflow-scope or
		// policy hook): still a refusal, never a race.
		const hook = join(arbiter, 'hooks', 'pre-receive');
		mkdirSync(join(arbiter, 'hooks'), {recursive: true});
		writeFileSync(
			hook,
			[
				'#!/bin/sh',
				`echo x >> "${attemptsLog(arbiter)}"`,
				'echo "error: refusing to allow an OAuth App to create or update workflow" >&2',
				'exit 1',
				'',
			].join('\n'),
		);
		chmodSync(hook, 0o755);
		gitIn(['fetch', '-q', ARBITER], repo);
		gitIn(['checkout', '-q', '-B', 'main', `${ARBITER}/main`], repo);
		writeFileSync(join(repo, 'rung.txt'), 'x\n');
		gitIn(['add', '-A'], repo);
		gitIn(['commit', '-q', '-m', 'rung'], repo);

		const notes: string[] = [];
		await pushTreelessResult({
			cwd: repo,
			arbiter: ARBITER,
			retries: 3,
			jitterMs: 0,
			env: gitEnv(),
			note: (m) => notes.push(m),
		});
		expect(refusedAttempts(arbiter)).toBe(1);
		expect(notes.join('\n')).toMatch(/refused/);
	});
});

const q = (name: string) => `work/questions/${name}`;
const at = (folder: string, slug: string) =>
	`work/${fixtureFolderRel(folder)}/${slug}.md`;

function seedOnMain(arbiter: string, files: Record<string, string>): void {
	const dest = join(
		scratch.root,
		`seed-${Math.random().toString(36).slice(2)}`,
	);
	const env = gitEnv();
	run('git', ['clone', '-q', `file://${arbiter}`, dest], scratch.root, {env});
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(dest, rel);
		mkdirSync(join(abs, '..'), {recursive: true});
		writeFileSync(abs, content);
	}
	run('git', ['add', '-A'], dest, {env});
	run('git', ['commit', '-q', '-m', 'seed'], dest, {env});
	run('git', ['push', '-q', 'origin', 'HEAD:main'], dest, {env});
	rmrf(dest);
}

describe('the stranded-question drain on a protected main', () => {
	it('names the items it could not drain and why, and does not claim nothing changed', async () => {
		const {repo, arbiter} = seedRepoWithArbiter(scratch.root, ['keeper']);
		seedOnMain(arbiter, {
			[at('done', 'rebuilt')]:
				'---\ntitle: rebuilt\nslug: rebuilt\nneedsAnswers: true\nblockedBy: []\n---\n',
			[q('task-rebuilt.md')]: serialiseSidecar(
				newSidecar('task:rebuilt', [
					{question: 'Cancel?', context: 'empty diff', kind: 'stuck'},
				]),
			),
		});
		protectMain(arbiter);
		gitIn(['fetch', '-q', ARBITER], repo);
		const notes: string[] = [];

		const res = await reconcileTerminalQuestionResidue({
			cwd: repo,
			arbiter: ARBITER,
			mainRef: `${ARBITER}/main`,
			env: gitEnv(),
			note: (m) => notes.push(m),
		});

		expect(res.drained).toEqual([]);
		expect(refusedAttempts(arbiter)).toBe(1);
		expect(notes.join('\n')).not.toMatch(/advanced under us/);
		expect(res.errors).toHaveLength(1);
		const message = res.errors[0].message;
		expect(message).toMatch(
			/arbiter\/main is protected; dorfl could not write the stranded-question drain \(task:rebuilt\) to it/,
		);
		expect(message).not.toMatch(/state left untouched|nothing to do/i);
	});
});
