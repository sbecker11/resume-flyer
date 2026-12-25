import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { waitForBackend } from './devStartup.mjs';

const refused = () => Promise.reject(new Error('ECONNREFUSED'));
const newProc = () => Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });

describe('waitForBackend', () => {
    it('is ready once the backend answers', async () => {
        const fetchFn = vi.fn().mockImplementationOnce(refused).mockResolvedValue({});
        const proc = newProc();
        expect(await waitForBackend(proc, 'http://x', { intervalMs: 1, fetchFn })).toEqual({ status: 'ready' });
        expect(fetchFn).toHaveBeenCalledTimes(2);
        expect(proc.listenerCount('exit')).toBe(0);
    });

    it('reports the exit code as soon as the backend dies, and stops polling', async () => {
        const proc = newProc();
        const fetchFn = vi.fn(refused);
        const waiting = waitForBackend(proc, 'http://x', { intervalMs: 5, fetchFn });
        proc.emit('exit', 1, null);
        expect(await waiting).toEqual({ status: 'exited', code: 1, signal: null });
        const calls = fetchFn.mock.calls.length;
        await new Promise((r) => setTimeout(r, 20));
        expect(fetchFn).toHaveBeenCalledTimes(calls);
    });

    it('notices a backend that had already exited', async () => {
        const proc = Object.assign(newProc(), { signalCode: 'SIGKILL' });
        expect(await waitForBackend(proc, 'http://x', { fetchFn: refused }))
            .toEqual({ status: 'exited', code: null, signal: 'SIGKILL' });
    });

    it('times out when a running backend never answers', async () => {
        expect(await waitForBackend(newProc(), 'http://x', { maxAttempts: 2, intervalMs: 1, fetchFn: refused }))
            .toEqual({ status: 'timeout' });
    });
});
