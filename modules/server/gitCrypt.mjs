/**
 * Detect a file that git-crypt has not decrypted (see docs/SECRETS.md).
 * Uses only Node built-ins: scripts/devStartup.mjs imports it before node_modules is known to exist.
 */
import fs from 'fs';

const GIT_CRYPT_HEADER = Buffer.from('\0GITCRYPT\0', 'latin1');

export const UNLOCK_ENV_REMEDY =
    'Run `git-crypt unlock ~/.git-crypt-keys/resume-flyer.key` in this repo (see docs/SECRETS.md).';

/** True when the file starts with the git-crypt header. A missing file is not locked. */
export function isGitCryptLocked(filePath) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
    } catch (err) {
        if (err.code === 'ENOENT') return false;
        throw err;
    }
    try {
        const head = Buffer.alloc(GIT_CRYPT_HEADER.length);
        fs.readSync(fd, head, 0, head.length, 0);
        return head.equals(GIT_CRYPT_HEADER);
    } finally {
        fs.closeSync(fd);
    }
}
