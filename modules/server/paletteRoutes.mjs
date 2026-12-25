/**
 * Colour palette API: manifest, version-2 catalog bundle, and the generated palette CSS.
 * Prefers local JSON under static_content/colorPalettes, then the catalog cached at startup.
 */
import fs from 'fs/promises';
import path from 'path';
import express from 'express';
import {
    getCachedPaletteCatalogBundle,
    getLastPaletteCatalogSourceUrl,
    hasPaletteCatalogCache,
} from '../utils/paletteCatalogServerCache.mjs';
import { sendRouteError } from './sendRouteError.mjs';

const PROJECT_ROOT = process.cwd();
const PALETTE_DIR_PATH = path.resolve(PROJECT_ROOT, 'static_content', 'colorPalettes');
const CSS_FILE_PATH = path.resolve(PROJECT_ROOT, 'static_content', 'css', 'palette-styles.css');

const router = express.Router();

/** Sorted list of palette filenames under static_content/colorPalettes (shared by manifest + catalog routes). */
async function getPaletteFilenameList() {
    const allEntries = await fs.readdir(PALETTE_DIR_PATH);
    const jsonFiles = allEntries.filter(entry => entry.endsWith('.json'));
    jsonFiles.sort((a, b) => {
        const regex = /^(\d+)-/;
        const matchA = a.match(regex);
        const matchB = b.match(regex);
        const numA = matchA ? parseInt(matchA[1], 10) : -1;
        const numB = matchB ? parseInt(matchB[1], 10) : -1;
        if (numA !== -1 && numB !== -1) return numA - numB;
        if (numA !== -1) return -1;
        if (numB !== -1) return 1;
        return a.localeCompare(b);
    });
    return jsonFiles;
}

/**
 * Palette catalog for clients that validate with paletteCatalogValidate (version 2 bundle).
 * Each entry includes filename (for theme.colorPalette), name, colors, optional backgroundSwatchIndex.
 */
async function getPaletteCatalogBundleV2() {
    const jsonFiles = await getPaletteFilenameList();
    const palettes = [];
    for (const filename of jsonFiles) {
        const filePath = path.join(PALETTE_DIR_PATH, filename);
        try {
            const raw = await fs.readFile(filePath, 'utf-8');
            const data = JSON.parse(raw);
            if (!data || typeof data !== 'object' || typeof data.name !== 'string' || !Array.isArray(data.colors)) {
                console.warn(`[server] Skipping invalid palette JSON (need name + colors[]): ${filename}`);
                continue;
            }
            const entry = {
                key: filename,
                filename,
                name: data.name,
                colors: data.colors
            };
            if (data.backgroundSwatchIndex != null) {
                entry.backgroundSwatchIndex = data.backgroundSwatchIndex;
            }
            palettes.push(entry);
        } catch (e) {
            console.warn(`[server] Could not read palette ${filename}:`, e.message);
        }
    }
    if (palettes.length === 0) {
        const err = new Error(`No valid palettes under ${PALETTE_DIR_PATH}`);
        err.code = 'ENOENT';
        throw err;
    }
    return { version: 2, palettes };
}

/** Filenames from S3-warmed in-memory bundle (same sort as getPaletteFilenameList). */
function paletteFilenamesFromCachedBundle(bundle) {
    const jsonFiles = [];
    for (const p of bundle.palettes) {
        const fn = p && (p.filename || p.key);
        if (typeof fn === 'string' && fn.length > 0) {
            jsonFiles.push(fn);
        }
    }
    jsonFiles.sort((a, b) => {
        const regex = /^(\d+)-/;
        const matchA = a.match(regex);
        const matchB = b.match(regex);
        const numA = matchA ? parseInt(matchA[1], 10) : -1;
        const numB = matchB ? parseInt(matchB[1], 10) : -1;
        if (numA !== -1 && numB !== -1) return numA - numB;
        if (numA !== -1) return -1;
        if (numB !== -1) return 1;
        return a.localeCompare(b);
    });
    return jsonFiles;
}

/** Log once: serve from in-memory catalog when the local palette dir is absent — avoid spamming the terminal. */
let loggedMissingLocalPaletteDirNotice = false;
function logMissingLocalPaletteDirOnce() {
    if (loggedMissingLocalPaletteDirNotice) return;
    loggedMissingLocalPaletteDirNotice = true;
    console.log(
        `[palette-catalog] static_content/colorPalettes not found — serving from in-memory catalog (${getLastPaletteCatalogSourceUrl()}). Expected for S3-only setup; add that folder to prefer local JSON files.`
    );
}

/** Prefer local JSON; if the directory is missing or empty, use startup S3/local-memory catalog. */
async function getPaletteCatalogBundleV2ForApi() {
    try {
        return await getPaletteCatalogBundleV2();
    } catch (e) {
        if (hasPaletteCatalogCache()) {
            logMissingLocalPaletteDirOnce();
            return getCachedPaletteCatalogBundle();
        }
        throw e;
    }
}

async function getPaletteManifestForApi() {
    try {
        return await getPaletteFilenameList();
    } catch (e) {
        if (hasPaletteCatalogCache()) {
            logMissingLocalPaletteDirOnce();
            return paletteFilenamesFromCachedBundle(getCachedPaletteCatalogBundle());
        }
        throw e;
    }
}

// GET /api/palette-manifest: Provides a sorted list of color palettes
router.get('/api/palette-manifest', async (req, res) => {
    try {
        res.json(await getPaletteManifestForApi());
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        sendRouteError(res, error, 'palette-catalog GET /api/palette-manifest', {
            status: 503,
            remedy: 'Responding 503; configure S3 or add palette JSON files under static_content/colorPalettes',
            body: {
                error: 'Palette catalog unavailable',
                message: msg,
                hint: 'No local static_content/colorPalettes and no warmed server catalog — configure S3 or add palette JSON files',
            },
        });
    }
});

// GET /api/palette-catalog: version-2 bundle { version: 2, palettes: [...] } for S3-style catalog clients
router.get('/api/palette-catalog', async (req, res) => {
    try {
        res.json(await getPaletteCatalogBundleV2ForApi());
    } catch (error) {
        if (error.code === 'ENOENT') {
            console.log(`[GET /api/palette-catalog] Not found (404): ${error.message}`);
            return res.status(404).json({ error: 'Failed to build palette catalog.', details: error.message });
        }
        sendRouteError(res, error, 'GET /api/palette-catalog', {
            body: { error: 'Failed to build palette catalog.', details: error.message },
        });
    }
});

// POST /api/write-css: Writes dynamic CSS content to a file
router.post('/api/write-css', async (req, res) => {
    try {
        await fs.mkdir(path.dirname(CSS_FILE_PATH), { recursive: true });
        await fs.writeFile(CSS_FILE_PATH, req.body);
        res.json({ success: true });
    } catch (error) {
        sendRouteError(res, error, 'POST write-css', { message: 'Failed to write CSS file.', remedy: 'Responding 500; palette-styles.css left as it was' });
    }
});

export default router;
