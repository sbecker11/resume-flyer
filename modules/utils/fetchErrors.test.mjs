// @vitest-environment node
import { createServer } from 'net';
import { describe, expect, it } from 'vitest';
import { describeFetchError, isTransientFetchError } from './fetchErrors.mjs';

const failed = (code) => new TypeError('fetch failed', { cause: Object.assign(new Error(`${code} detail`), { code }) });

describe('fetch errors', () => {
    it('a real dropped connection is described and retried', async () => {
        const server = createServer((socket) => socket.destroy());
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        const err = await fetch(`http://127.0.0.1:${server.address().port}`).then(() => null, (e) => e);
        server.close();
        expect(describeFetchError(err)).not.toBe('fetch failed');
        expect(isTransientFetchError(err)).toBe(true);
    });

    it('retries DNS, reset, timeout and S3 5xx failures', () => {
        for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']) {
            expect(isTransientFetchError(failed(code))).toBe(true);
        }
        expect(isTransientFetchError(new Error('S3 catalog HTTP 503 Slow Down'))).toBe(true);
    });

    it('does not retry a bad address, a 4xx, or a certificate failure', () => {
        expect(isTransientFetchError(new TypeError('Invalid URL'))).toBe(false);
        expect(isTransientFetchError(new Error('S3 catalog HTTP 403 Forbidden'))).toBe(false);
        expect(isTransientFetchError(failed('CERT_HAS_EXPIRED'))).toBe(false);
    });

    it('describes values that are not errors, and errors with no cause', () => {
        expect(describeFetchError('boom')).toBe('boom');
        expect(describeFetchError(new Error('plain'))).toBe('plain');
    });
});
