/**
 * Local ports used when building URLs in developer pages. Read on demand: server.mjs loads
 * .env after its imports run, so reading process.env at import time would miss it.
 */
let backendPort = null;

/** Record the port the server is bound to (it moves up when the first choice is taken). */
export function setBackendPort(port) {
    backendPort = port;
}

export function getBackendPort() {
    return backendPort;
}

export function getViteDevPort() {
    return parseInt(process.env.VITE_DEV_PORT, 10) || 5174;
}
