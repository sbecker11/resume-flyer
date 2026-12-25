import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const repo = process.cwd();

/** Runs start-dev.mjs from a throwaway checkout that holds only what it needs to begin. */
describe('start-dev.mjs startup checks', () => {
    let root;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-dev-'));
        for (const file of ['scripts/start-dev.mjs', 'scripts/devStartup.mjs', 'modules/server/gitCrypt.mjs']) {
            fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            fs.copyFileSync(path.join(repo, file), path.join(root, file));
        }
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    const start = () => spawnSync(process.execPath, ['scripts/start-dev.mjs'], { cwd: root, encoding: 'utf8', timeout: 20_000 });

    it('stops on a locked .env and says how to unlock it', () => {
        fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'));
        fs.writeFileSync(path.join(root, '.env'), Buffer.from('\0GITCRYPT\0\x01\x02', 'latin1'));
        const run = start();
        expect(run.status).toBe(1);
        expect(run.stderr).toContain('git-crypt unlock ~/.git-crypt-keys/resume-flyer.key');
        expect(run.stdout).not.toContain('Using backend port');
    });

    it('stops when dependencies are not installed and says to run npm install', () => {
        const run = start();
        expect(run.status).toBe(1);
        expect(run.stderr.trim()).toBe('Dependencies are not installed. Run `npm install` first.');
    });
});
