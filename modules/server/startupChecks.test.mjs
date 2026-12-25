import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { StartupError, checkPaletteCatalogConfig, checkResumeParser } from './startupChecks.mjs';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** Stand in for the venv's python with a shell script. */
function installPython(body) {
    const bin = path.join(dir, 'venv', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'python3'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

describe('checkResumeParser', () => {
    const failure = (target = dir, options) => checkResumeParser(target, options).then(() => null, (err) => err);

    it('names a missing folder and how to get it', async () => {
        const missing = path.join(dir, 'nope');
        const err = await failure(missing);
        expect(err).toBeInstanceOf(StartupError);
        expect(err.message).toContain(missing);
        expect(err.remedy).toMatch(/git clone .*RESUME_PARSER_PROJECT_PATH/);
    });

    it('names a missing venv and how to create it', async () => {
        const err = await failure();
        expect(err.message).toContain(path.join(dir, 'venv', 'bin', 'python3'));
        expect(err.remedy).toContain('python3 -m venv venv');
    });

    it('says to install the package when the import fails, and shows why', async () => {
        installPython('echo "No module named resume_parser" >&2; exit 1');
        const err = await failure();
        expect(err.message).toContain('No module named resume_parser');
        expect(err.remedy).toContain('venv/bin/pip install -e .');
    });

    it('reports an import that hangs', async () => {
        installPython('exec sleep 5');
        expect((await failure(dir, { timeoutMs: 50 })).message).toContain('timed out');
    });

    it('reports a python that cannot be run', async () => {
        installPython('exit 0');
        fs.chmodSync(path.join(dir, 'venv', 'bin', 'python3'), 0o644);
        expect((await failure()).message).toContain('EACCES');
    });

    it('passes when the package imports', async () => {
        installPython('exit 0');
        expect(await failure()).toBeNull();
    });
});

describe('checkPaletteCatalogConfig', () => {
    const remedy = (env) => {
        try {
            checkPaletteCatalogConfig(env, path.join(dir, '.env'));
            return null;
        } catch (err) {
            return err.remedy;
        }
    };

    it('passes when a catalog URL is set', () => {
        expect(remedy({ S3_COLOR_PALETTES_JSON_URL: 'https://example.com/p.jsonl' })).toBeNull();
    });

    it('names the variables when .env is readable', () => {
        fs.writeFileSync(path.join(dir, '.env'), 'EXPRESS_PORT=3001\n');
        expect(remedy({})).toMatch(/S3_COLOR_PALETTES_JSON_URL.*S3_IMAGES_BUCKET/);
    });

    it('blames a locked .env when that is the cause', () => {
        fs.writeFileSync(path.join(dir, '.env'), Buffer.from('\0GITCRYPT\0x', 'latin1'));
        expect(remedy({})).toContain('git-crypt unlock');
    });
});
