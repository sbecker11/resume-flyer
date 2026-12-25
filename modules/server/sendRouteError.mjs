import { reportError } from '../utils/errorReporting.mjs';
import { MasterLockedError } from './masterLock.mjs';
import { ResumeConsistencyError } from './resumeStore.mjs';

/**
 * The one exit for route catch blocks.
 * - ResumeConsistencyError → 422 with the findings (expected refusal; one info-level line, not an error).
 * - ENOENT → 404 with `notFoundMessage` when the route passes one (expected; one info-level line).
 * - Anything else is reported through reportError with what the server does next, then answered
 *   with `status` (default 500) and either `body`, `{ error: message ?? err.message }`, or `html` for page routes.
 * @param {import('express').Response} res
 * @param {unknown} err
 * @param {string} label  log prefix, e.g. 'PATCH meta'
 * @param {{
 *   notFoundMessage?: string,
 *   status?: number,
 *   message?: string,
 *   body?: unknown,
 *   html?: string,
 *   remedy?: string,
 * }} [options]
 */
export function sendRouteError(res, err, label, options = {}) {
    const { notFoundMessage, status = 500, message, body, html, remedy } = options;
    if (err instanceof ResumeConsistencyError) {
        console.log(`[${label}] Refused (422): ${err.message}`);
        return res.status(422).json({ error: err.message, findings: err.findings });
    }
    if (err instanceof MasterLockedError) {
        console.log(`[${label}] Refused (423): ${err.message}`);
        return res.status(423).json({ error: err.message, code: err.code, changes: err.changes });
    }
    if (notFoundMessage && err?.code === 'ENOENT') {
        console.log(`[${label}] Not found (404): ${err.message}`);
        return res.status(404).json({ error: notFoundMessage });
    }
    reportError(err, `[${label}]`, remedy ?? `Responding ${status}; nothing further written`);
    if (html !== undefined) {
        return res.status(status).send(html);
    }
    if (body !== undefined) {
        return res.status(status).json(body);
    }
    return res.status(status).json({ error: message ?? (err?.message || String(err)) });
}
