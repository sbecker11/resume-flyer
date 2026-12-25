import { describe, expect, it, vi } from 'vitest';
import { parseArgs, runCli } from './wait-for-pages-deploy.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const ok = (body) => ({ ok: true, json: async () => body });
const notFound = { ok: false, json: async () => ({}) };

/** Fake clock; `versions` is what version.json answers on each check (the last one repeats). */
function harness({ versions, run = null, pushedSha = SHA, included = [] }) {
    let time = 0;
    let check = 0;
    const lines = [];
    const io = {
        log: (line) => lines.push(line),
        env: {},
        now: () => time,
        sleep: vi.fn(async (ms) => { time += ms; }),
        notify: vi.fn(),
        open: vi.fn(),
        isIncluded: (sha, other) => included.includes(other),
        readGit: () => ({ sha: SHA, subject: 'Fix it', pushedSha, remoteUrl: 'git@github.com:me/site.git' }),
        fetchImpl: vi.fn(async (url) => {
            if (url.startsWith('https://api.github.com/')) return ok({ workflow_runs: run ? [run] : [] });
            const v = versions[Math.min(check++, versions.length - 1)];
            if (v instanceof Error) throw v;
            return v ? ok({ commit: v }) : notFound;
        }),
    };
    return { io, lines };
}

describe('wait-for-pages-deploy', () => {
    it('checks every 15 seconds until the live commit is the local one, then notifies', async () => {
        const { io, lines } = harness({ versions: [null, new Error('offline'), OLD, SHA] });
        expect(await runCli(['--open'], io)).toBe(0);
        expect(io.sleep.mock.calls).toEqual([[15000], [15000], [15000]]);
        expect(io.fetchImpl.mock.calls[0][0]).toMatch(/^https:\/\/me\.github\.io\/site\/version\.json\?t=/);
        expect(io.notify).toHaveBeenCalledExactlyOnceWith('site is live', 'aaaaaaa Fix it', true);
        expect(io.open).toHaveBeenCalledWith('https://me.github.io/site/');
        expect(lines[1]).toBe('  0m 00s  deployment in progress');
        expect(lines[3]).toBe('  0m 30s  deployment in progress');
        expect(lines.slice(-2)).toEqual(['  0m 45s  deployment complete', 'opening https://me.github.io/site/']);
    });

    it('accepts a later deploy that includes the commit', async () => {
        const later = 'c'.repeat(40);
        const { io, lines } = harness({ versions: [later], included: [later] });
        expect(await runCli([], io)).toBe(0);
        expect(lines.at(-1)).toBe('https://me.github.io/site/');
        expect(io.open).not.toHaveBeenCalled();
    });

    it('stops within about a minute when the workflow failed', async () => {
        const { io, lines } = harness({ versions: [OLD], run: { conclusion: 'failure', html_url: 'https://run' } });
        expect(await runCli([], io)).toBe(1);
        expect(io.sleep).toHaveBeenCalledTimes(4);
        expect(lines.at(-1)).toContain('https://run');
        expect(io.notify).toHaveBeenCalledWith('site deploy failed', expect.any(String), false);
    });

    it('gives up at the timeout', async () => {
        const { io, lines } = harness({ versions: [OLD] });
        expect(await runCli(['--timeout', '2', '--interval', '30'], io)).toBe(1);
        expect(lines.at(-1)).toContain('Not live after 2 minutes');
    });

    it('refuses to wait for a commit that was not pushed', async () => {
        const { io, lines } = harness({ versions: [SHA], pushedSha: OLD });
        expect(await runCli([], io)).toBe(2);
        expect(lines[0]).toContain('git push origin master');
        expect(io.fetchImpl).not.toHaveBeenCalled();
    });

    it('rejects bad arguments', async () => {
        expect(() => parseArgs(['--interval', '0'])).toThrow(/positive/);
        const { io } = harness({ versions: [SHA] });
        expect(await runCli(['--nope'], io)).toBe(2);
    });

    it('the build publishes the version.json this script reads', async () => {
        vi.stubEnv('GITHUB_SHA', SHA);
        const { default: configure } = await import('../vite.config.js');
        const plugin = configure({ mode: 'production' }).plugins.flat().find((p) => p.name === 'publish-commit');
        const emitFile = vi.fn();
        plugin.generateBundle.call({ emitFile });
        vi.unstubAllEnvs();
        expect(emitFile.mock.calls[0][0].fileName).toBe('version.json');
        expect(JSON.parse(emitFile.mock.calls[0][0].source)).toEqual({ commit: SHA });
    });
});
