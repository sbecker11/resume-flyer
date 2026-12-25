/**
 * Node's built-in fetch reports every network failure as "fetch failed" and keeps the reason
 * (ENOTFOUND, ECONNRESET, ...) in `cause`. Return a message that includes it.
 */
export function describeFetchError(err) {
    if (!(err instanceof Error)) return String(err);
    const { cause } = err;
    if (!cause) return err.message;
    const reason = [cause.code, cause.message].filter(Boolean).join(' ');
    return reason ? `${err.message}: ${reason}` : err.message;
}

/** True for failures worth retrying: a dropped or timed-out connection, a DNS hiccup, or an S3 5xx. */
export function isTransientFetchError(err) {
    return /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_(CONNECT_TIMEOUT|SOCKET)|S3 catalog HTTP 5\d\d/i
        .test(describeFetchError(err));
}
