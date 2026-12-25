import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { isGitCryptLocked } from './gitCrypt.mjs';

describe('isGitCryptLocked', () => {
    let dir;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-crypt-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    const write = (content) => {
        const file = path.join(dir, '.env');
        fs.writeFileSync(file, content);
        return file;
    };

    it('is true for git-crypt ciphertext', () => {
        expect(isGitCryptLocked(write(Buffer.from('\0GITCRYPT\0\x9f\x01\xfe', 'latin1')))).toBe(true);
    });

    it('is false for plaintext, an empty file, and text that only mentions the header', () => {
        expect(isGitCryptLocked(write('EXPRESS_PORT=3001\n'))).toBe(false);
        expect(isGitCryptLocked(write(''))).toBe(false);
        expect(isGitCryptLocked(write('GITCRYPT=1\n'))).toBe(false);
    });

    it('is false when the file does not exist', () => {
        expect(isGitCryptLocked(path.join(dir, 'missing'))).toBe(false);
    });

    it('reports any other read failure', () => {
        expect(() => isGitCryptLocked(dir)).toThrow(/EISDIR/);
    });
});
