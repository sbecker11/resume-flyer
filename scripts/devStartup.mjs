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
