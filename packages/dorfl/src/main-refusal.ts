/**
 * A write to the arbiter's `main` that the remote REFUSED, as opposed to one that
 * lost a race.
 *
 * dorfl writes `main` from several places (the tree-less ledger moves: surface,
 * requeue note, promote, the stranded-question drain; the advance create; the
 * merge-mode done-move; the tree-less advance publish). Every one of them retries
 * when `main` moved under it, because a refetch and replay can succeed. A REFUSAL
 * is different: the remote declined the push while `main` stayed where it was (a
 * protected branch with a required status check, a ruleset, a hook, a missing
 * permission). The same push will be refused again, so it is never retried, and
 * the operator is told exactly that rather than "main advanced under us".
 *
 * The authoritative test is the arbiter itself: after a failed push, ask it where
 * `main` is. If it is still the base the push was built on, nothing moved and the
 * failure is a refusal. Only when the arbiter cannot be read is the push's stderr
 * consulted ({@link stderrLooksLikeRace}). Whether the refusal is a PROTECTED
 * BRANCH (rather than some other policy) is read from the remote's own text
 * ({@link PROTECTED_BRANCH_REFUSAL}), only to word the message.
 */

/** What a refused `main` push looked like, for the caller to report. */
export interface MainRefusal {
	/** The arbiter remote name the push went to. */
	arbiter: string;
	/** The remote's own error text, condensed ({@link pushRefusalDetail}). */
	detail: string;
	/** True iff the remote's text names a branch-protection rule. */
	protectedBranch: boolean;
	/**
	 * True iff the arbiter was re-read and `main` was confirmed unmoved. False when
	 * the arbiter could not be read and the stderr shape decided it.
	 */
	verified: boolean;
}

/**
 * The remote text of a branch-protection refusal: GitHub (`GH006: Protected
 * branch update failed`, `Required status check ... is expected`, `protected
 * branch hook declined`, repository rulesets), GitLab (`You are not allowed to
 * push code to protected branches`) and Bitbucket (`branch permissions`).
 */
export const PROTECTED_BRANCH_REFUSAL =
	/GH006|GH013|protected branch|required status check|repository rule violations|ruleset|not allowed to push code to protected branches|branch permissions/i;

/**
 * True iff a failed push's stderr names a git-level RACE (the ref moved under us):
 * a stale lease, a non-fast-forward, `fetch first`, or a ref the remote could not
 * lock or update because a concurrent update held it. A bare `[remote rejected]`
 * or `failed to push some refs` is NOT a race: every failed push says the latter,
 * and the former is how a hook or a protection rule declines.
 */
export function stderrLooksLikeRace(stderr: string): boolean {
	return /stale info|non-fast-forward|fetch first|cannot lock ref|failed to update ref|incorrect old value/i.test(
		stderr,
	);
}

/**
 * The remote's error text from a failed `git push`, condensed for a note: the
 * non-empty stderr lines minus git's `To <url>` header, capped so a chatty hook
 * cannot flood the output.
 */
export function pushRefusalDetail(stderr: string): string {
	const text = stderr
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => line.trim() !== '' && !/^To\s/.test(line))
		.join('\n')
		.trim();
	const cap = 2000;
	return text.length > cap ? `${text.slice(0, cap)}...` : text;
}

/** Build a {@link MainRefusal} from a failed push's stderr. */
export function mainRefusalFrom(params: {
	arbiter: string;
	stderr: string;
	verified: boolean;
}): MainRefusal {
	return {
		arbiter: params.arbiter,
		detail:
			pushRefusalDetail(params.stderr) || '(the remote gave no error text)',
		protectedBranch: PROTECTED_BRANCH_REFUSAL.test(params.stderr),
		verified: params.verified,
	};
}

/**
 * Say exactly what happened: `<arbiter>/main is protected; dorfl could not write
 * <what> to it.`, why that is not contention, and the remote's own words. `what`
 * names the write (e.g. "the stuck surface for 'task:x'").
 */
export function describeMainRefusal(
	refusal: MainRefusal,
	what: string,
): string {
	const {arbiter} = refusal;
	if (!refusal.verified) {
		return (
			`dorfl could not write ${what} to ${arbiter}/main: the push failed and ` +
			`${arbiter} could not be re-read to tell a refusal from a race. The error ` +
			`is not race-shaped, so it was not retried. Remote said:\n${refusal.detail}`
		);
	}
	const head = refusal.protectedBranch
		? `${arbiter}/main is protected; dorfl could not write ${what} to it.`
		: `${arbiter}/main refused the push; dorfl could not write ${what} to it.`;
	const protectedHint = refusal.protectedBranch
		? ' A protected main only takes changes through a pull request.'
		: '';
	return (
		`${head} The remote refused the push and main did not move, so this is ` +
		`not contention and retrying cannot help.${protectedHint} Remote said:\n` +
		refusal.detail
	);
}
