/**
 * Palette and developer-diagnostics routes, mounted on a bare app with the working
 * directory pointed at a temp folder so nothing is written to the repository.
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let root;
let app;
let ports;

beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'dev-routes-'));
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ports = await import('./devPorts.mjs');
    const palette = await import('./paletteRoutes.mjs');
    const diagnostics = await import('./syncDiagnosticsRoutes.mjs');
    const logs = await import('./syncLogsRoutes.mjs');
    await diagnostics.initializeEventDataDirectories();
    await logs.initializeSyncLogsDirectory();
    app = express();
    app.use(express.json(), express.text());
    app.use(palette.default, diagnostics.default, logs.default);
});

afterAll(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
});

describe('palette routes', () => {
    it('answers 503 with a hint when there is no palette source', async () => {
        const res = await request(app).get('/api/palette-manifest');
        expect(res.status).toBe(503);
        expect(res.body.hint).toMatch(/configure S3/);
    });

    it('serves local palettes as a manifest and a version-2 catalog', async () => {
        const dir = path.join(root, 'static_content', 'colorPalettes');
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, '10-b.json'), JSON.stringify({ name: 'b', colors: ['#222222'] }));
        await fs.writeFile(path.join(dir, '2-a.json'), JSON.stringify({ name: 'a', colors: ['#111111'] }));
        const manifest = await request(app).get('/api/palette-manifest');
        expect(manifest.body).toEqual(['2-a.json', '10-b.json']);
        const catalog = await request(app).get('/api/palette-catalog');
        expect(catalog.status).toBe(200);
        expect(catalog.body.version).toBe(2);
        expect(catalog.body.palettes.map((p) => p.name)).toEqual(['a', 'b']);
    });

    it('skips unreadable and malformed palette files, and answers 404 when none are left', async () => {
        const dir = path.join(root, 'static_content', 'colorPalettes');
        await fs.writeFile(path.join(dir, 'c.json'), JSON.stringify({ name: 'c', colors: ['#333333'], backgroundSwatchIndex: 0 }));
        await fs.writeFile(path.join(dir, 'broken.json'), '{');
        await fs.writeFile(path.join(dir, 'no-colors.json'), JSON.stringify({ name: 'x' }));
        const manifest = await request(app).get('/api/palette-manifest');
        expect(manifest.body.slice(0, 2)).toEqual(['2-a.json', '10-b.json']);
        const catalog = await request(app).get('/api/palette-catalog');
        expect(catalog.body.palettes.map((p) => p.name)).toEqual(['a', 'b', 'c']);
        expect(catalog.body.palettes[2].backgroundSwatchIndex).toBe(0);
        for (const name of ['2-a.json', '10-b.json', 'c.json']) await fs.rm(path.join(dir, name));
        expect((await request(app).get('/api/palette-catalog')).status).toBe(404);
    });

    it('falls back to the catalog cached at startup when the local folder is gone', async () => {
        const cache = await import('../utils/paletteCatalogServerCache.mjs');
        cache.primePaletteCatalogCacheFromBundle({ version: 2, palettes: [{ name: 'cached', colors: ['#333333'] }] }, 'test');
        await fs.rm(path.join(root, 'static_content', 'colorPalettes'), { recursive: true, force: true });
        expect((await request(app).get('/api/palette-catalog')).body.palettes[0].name).toBe('cached');
        const manifest = await request(app).get('/api/palette-manifest');
        expect(manifest.status).toBe(200);
        expect(manifest.body).toHaveLength(1);
    });

    it('writes the generated palette CSS', async () => {
        const res = await request(app).post('/api/write-css').type('text').send('body{}');
        expect(res.body).toEqual({ success: true });
        expect(await fs.readFile(path.join(root, 'static_content', 'css', 'palette-styles.css'), 'utf-8')).toBe('body{}');
    });
});

describe('sync diagnostics routes', () => {
    it.each(['/auto-bidirectional-fix', '/automated-test-script'])('serves %s as JavaScript', async (url) => {
        const res = await request(app).get(url);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/javascript/);
    });

    it('builds links from the ports in use', async () => {
        ports.setBackendPort(3055);
        vi.stubEnv('VITE_DEV_PORT', '5199');
        expect((await request(app).get('/automated-test-script')).text).toContain('localhost:3055/analysis-dashboard');
        expect((await request(app).get('/auto-inject-test-script')).text).toContain('localhost:5199');
        vi.unstubAllEnvs();
    });

    it('stores event data, analyses it, and lists it on the dashboard', async () => {
        const post = await request(app).post('/api/event-data').send({ sessionId: 's1', events: [], interactions: [] });
        expect(post.status).toBe(200);
        expect(post.body.files.analysisReport).toBe('analysis-s1.json');
        expect((await request(app).get('/api/analysis/s1')).body.sessionId).toBe('s1');
        expect((await request(app).get('/api/analysis/missing')).status).toBe(404);
        expect((await request(app).get('/analysis-dashboard')).text).toContain('s1');
    });
});

describe('sync analysis scoring', () => {
    it('credits a valid trigger and the matching selectJobNumber call', async () => {
        const res = await request(app).post('/api/event-data').send({
            sessionId: 's2',
            trigger: { type: 'rDiv', jobNumber: 4 },
            apiCalls: [{ function: 'selectJobNumber', jobNumber: 4, source: 'test' }],
        });
        const { trigger, apiCall } = res.body.analysis.testResults;
        expect(trigger).toMatchObject({ passed: true, score: 100 });
        expect(apiCall).toMatchObject({ passed: true, score: 100 });
        expect(res.body.analysis.overallScore).toBeGreaterThan(0);
    });
});

describe('sync log routes', () => {
    it('saves, lists, reads and deletes a session', async () => {
        const session = {
            sessionId: 'log1', sessionStart: '2026-01-01T00:00:00Z',
            interactions: [{}], evaluations: [{ overall: 'SUCCESS' }, { overall: 'FAIL' }],
        };
        expect((await request(app).post('/api/sync-logs').send(session)).status).toBe(200);
        const list = await request(app).get('/api/sync-logs');
        expect(list.body.sessions[0]).toMatchObject({ sessionId: 'log1', successRate: 50 });
        expect((await request(app).get('/api/sync-logs/log1')).body.sessionId).toBe('log1');
        expect((await request(app).get('/sync-logs-dashboard')).status).toBe(200);
        expect((await request(app).delete('/api/sync-logs/log1')).status).toBe(200);
        expect((await request(app).get('/api/sync-logs/log1')).status).toBe(404);
    });
});
