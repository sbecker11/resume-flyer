/**
 * Startup checks for scripts/start-dev.mjs. Uses only Node built-ins, so it still runs
 * when `npm install` has not.
 */
import path from 'path';
import { isGitCryptLocked, UNLOCK_ENV_REMEDY } from '../modules/server/gitCrypt.mjs';

/** Throws, with a message that says what to run, when `.env` is still git-crypt ciphertext. */
export function assertEnvUnlocked(root) {
    if (isGitCryptLocked(path.join(root, '.env'))) {
        throw new Error(`.env is still encrypted. ${UNLOCK_ENV_REMEDY}`);
    }
}

/** Load dotenv, the first package start-dev needs. A missing one means dependencies are not installed. */
export async function importDotenv() {
    try {
        return (await import('dotenv')).default;
    } catch (err) {
        if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
        throw new Error('Dependencies are not installed. Run `npm install` first.', { cause: err });
    }
}

/**
 * Wait until the backend answers, exits, or runs out of attempts.
 * @param {import('child_process').ChildProcess} proc
 * @param {string} url
 * @returns {Promise<{status: 'ready'|'timeout'} | {status: 'exited', code: number|null, signal: string|null}>}
 */
export function waitForBackend(proc, url, { maxAttempts = 30, intervalMs = 200, fetchFn = fetch } = {}) {
    return new Promise((resolve) => {
        let settled = false;
        const settle = (result) => {
            settled = true;
            proc.off('exit', onExit);
            resolve(result);
        };
        const onExit = (code, signal) => settle({ status: 'exited', code, signal });
        if (proc.exitCode != null || proc.signalCode != null) {
            onExit(proc.exitCode, proc.signalCode);
            return;
        }
        proc.once('exit', onExit);

        const attempt = (left) => {
            if (settled) return;
            fetchFn(url).then(
                () => { if (!settled) settle({ status: 'ready' }); },
                () => {
                    if (settled) return;
                    if (left <= 1) settle({ status: 'timeout' });
                    else setTimeout(attempt, intervalMs, left - 1);
                },
            );
        };
        attempt(maxAttempts);
    });
}
