import express from 'express';
import fs from 'fs/promises'; // Use promises for async/await
import fsSync from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import { spawn } from 'child_process';
import sanitizeFilename from 'sanitize-filename';
import { parseMjsExport } from './modules/data/parseMjsExport.mjs';
import { normalizeParserJobs, normalizeParserSkills, normalizeParserCategories } from './modules/data/parsedResumeAdapter.mjs';
import { removeSkillFromResumeData } from './modules/resume-details-editor/removeSkillFromResume.mjs';
import { atomicWriteWithLock, cleanStaleLock } from './modules/utils/atomicFileUtils.mjs';
import { assertSkillInfoUrl } from './modules/utils/skillUrlCatalog.mjs';
import {
    readSharedSkillUrlCatalog,
    skillUrlsMirrorPath,
    upsertSharedSkillUrl,
} from './modules/utils/skillUrlCatalogStore.mjs';
import { reportError } from './modules/utils/errorReporting.mjs';
import { describeFetchError, isTransientFetchError } from './modules/utils/fetchErrors.mjs';
import paletteRoutes from './modules/server/paletteRoutes.mjs';
import syncDiagnosticsRoutes, { initializeEventDataDirectories } from './modules/server/syncDiagnosticsRoutes.mjs';
import syncLogsRoutes, { initializeSyncLogsDirectory } from './modules/server/syncLogsRoutes.mjs';
import { setBackendPort } from './modules/server/devPorts.mjs';
import { StartupError, checkPaletteCatalogConfig, checkResumeParser } from './modules/server/startupChecks.mjs';
import { sendRouteError } from './modules/server/sendRouteError.mjs';
import { createLocalDevQuitHandler } from './modules/server/localDevQuit.mjs';
import { mergeSkillEntryInto } from './modules/server/skillMerge.mjs';
import { writeResumeJson } from './modules/server/resumeJsonFile.mjs';
import { ResumeConsistencyError, commitResume, loadResume } from './modules/server/resumeStore.mjs';
import {
    assertMasterLockAllows,
    assertNotMasterLocked,
    masterLockState,
    readMasterLockSettings,
} from './modules/server/masterLock.mjs';
import {
    mirrorCategoriesIntoSkills,
    replaceSkillKeyInCategories,
    replaceSkillNameInDescriptions,
    resolveSkillKey,
    rewriteSkillIdInRecords,
    skillAliasSet,
    slugifyDisplayName,
    withDerivedMetaPaths as withDerivedMetaPathsIn,
} from './modules/server/resumeDataHelpers.mjs';
import {
    archiveReparseBackup,
    listReparseHistory,
    restoreReparseBackup,
    restoreReparseHistoryEntry,
    stashDerivedFilesForReparse,
} from './modules/resume/reparseHistory.mjs';
import {
    refreshPaletteCatalogCache,
    getCachedPaletteCatalogBundle,
    getLastPaletteCatalogSourceUrl,
} from './modules/utils/paletteCatalogServerCache.mjs';
import { getAnthropicApiKey, getParserSpawnEnv, getSkillInfoModel } from './modules/utils/anthropicEnv.mjs';
import { JobEvidenceError, readJobEvidence, readJobsMapSettings, writeJobEvidence } from './modules/server/jobEvidence.mjs';
import { callAnthropicMessages } from './modules/utils/anthropicLlm.mjs';
import {
    RESUME_PARSER_PYTHON_MODULE_UNSET_ENV,
    RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV,
} from './modules/config/defaultResumeParserModule.mjs';
// Load .env from project root (see docs/REPLICATE-PORTS-CONFIG.md)
dotenv.config({ path: path.join(process.cwd(), '.env'), quiet: true });

const PROJECT_ROOT = process.cwd();
/** Local palette JSON directory (GET /api/palette-catalog, startup cache when S3 unset). */
/** Persisted app state (layout, theme, currentResumeId, system-constants, etc.). Overridable via APP_STATE_FILE for tests. */
const STATE_FILE_PATH = process.env.APP_STATE_FILE
    ? path.resolve(PROJECT_ROOT, process.env.APP_STATE_FILE)
    : path.resolve(PROJECT_ROOT, 'app_state.json');
const STATE_DEFAULT_PATH = path.resolve(PROJECT_ROOT, 'public', 'app_state.default.json');
/** Overridable via process.env.PARSED_RESUMES_DIR for integration tests */
const PARSED_RESUMES_DIR = process.env.PARSED_RESUMES_DIR
    ? (path.isAbsolute(process.env.PARSED_RESUMES_DIR)
        ? process.env.PARSED_RESUMES_DIR
        : path.resolve(PROJECT_ROOT, process.env.PARSED_RESUMES_DIR))
    : path.resolve(PROJECT_ROOT, 'parsed_resumes');

/** Absolute folder of jobs.json / skills.json for a resume id. Not persisted in meta.json. */
const withDerivedMetaPaths = (id, meta) => withDerivedMetaPathsIn(PARSED_RESUMES_DIR, id, meta);

/** Settings shared with scripts/sync-from-master.mjs; `lockEditing` and `editHint` drive the master lock. */
const MASTER_SYNC_CONFIG_PATH = process.env.MASTER_SYNC_CONFIG
    ? path.resolve(PROJECT_ROOT, process.env.MASTER_SYNC_CONFIG)
    : path.resolve(PROJECT_ROOT, 'config', 'master-sync.json');

/**
 * commitResume for an edit made in the app. A résumé kept in step with the master résumé
 * refuses changes to what the sync owns (see modules/server/masterLock.mjs).
 */
async function commitUserEdit(id, data, options) {
    const settings = await readMasterLockSettings(MASTER_SYNC_CONFIG_PATH);
    await assertMasterLockAllows({ parsedDir: PARSED_RESUMES_DIR, id, data, settings });
    return commitResume(PARSED_RESUMES_DIR, id, data, options);
}


const app = express();

/**
 * Active resume-parser child processes (explicitly terminated on Ctrl-C / shutdown).
 * Only long-running resume parsing spawns are tracked.
 */
const ACTIVE_RESUME_PARSER_CHILDREN = new Set();

function trackResumeParserChild(child, label = 'resume-parser') {
    if (!child) return;
    ACTIVE_RESUME_PARSER_CHILDREN.add(child);

    const untrack = () => {
        try { ACTIVE_RESUME_PARSER_CHILDREN.delete(child); } catch { /* ignore */ }
    };
    child.once('exit', untrack);
    child.once('close', untrack);

    try {
        console.log(`[${label}] Spawned pid=${child.pid}`);
    } catch {
        /* ignore */
    }
}

function killActiveResumeParserChildren(signal = 'SIGTERM') {
    const children = Array.from(ACTIVE_RESUME_PARSER_CHILDREN);
    if (!children.length) return;

    console.log(`Remedy: Killing ${children.length} active resume-parser process(es) with ${signal}`);

    for (const child of children) {
        try {
            if (!child.killed) child.kill(signal);
        } catch (e) {
            reportError(e, '[Shutdown] Failed to kill resume-parser child process');
        }
    }
}

// Ensure Ctrl-C (SIGINT) kills active parser processes.
process.on('SIGINT', () => {
    killActiveResumeParserChildren('SIGTERM');
    setTimeout(() => {
        killActiveResumeParserChildren('SIGKILL');
        process.exit(0);
    }, 800);
});

// Ensure external stop/kill (SIGTERM) kills active parser processes.
process.on('SIGTERM', () => {
    killActiveResumeParserChildren('SIGTERM');
    setTimeout(() => {
        killActiveResumeParserChildren('SIGKILL');
        process.exit(0);
    }, 800);
});

// --- Middleware ---
// Enable CORS for all origins (adjust for production if needed)
app.use(cors());

// Parse JSON bodies for the state endpoint
app.use(express.json());
// Parse text bodies for the CSS endpoint
app.use(express.text());

/**
 * Find a unique folder name under PARSED_RESUMES_DIR based on displayName.
 * Returns the base slug if available, otherwise appends (1), (2), … until unique.
 */
async function generateUniqueResumeId(displayName) {
    const base = slugifyDisplayName(displayName);
    try {
        await fs.access(path.join(PARSED_RESUMES_DIR, base));
        // Base exists — find the next available suffix
        let counter = 1;
        while (true) {
            const candidate = `${base} (${counter})`;
            try {
                await fs.access(path.join(PARSED_RESUMES_DIR, candidate));
                counter++;
            } catch {
                return candidate;
            }
        }
    } catch {
        return base;
    }
}

/** Parse resume data file: JSON.parse for .json, parseMjsExport for .mjs. */
function parseResumeFile(content, filePath, varName) {
    if (filePath.endsWith('.json')) return JSON.parse(content);
    return parseMjsExport(content, varName);
}

/**
 * Read jobs, skills, and optional categories from paths and return normalized data
 * for API consumption (jobs array, name-keyed skills, categories dict).
 * Supports .json (parsed_resumes) and .mjs (static_content) formats.
 */
async function readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath = null) {
    const jobsContent = await fs.readFile(jobsPath, 'utf-8');
    const rawJobs = parseResumeFile(jobsContent, jobsPath, 'jobs');
    let rawSkills = {};
    try {
        const skillsContent = await fs.readFile(skillsPath, 'utf-8');
        rawSkills = parseResumeFile(skillsContent, skillsPath, 'skills') || {};
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
    let rawCategories = {};
    if (categoriesPath) {
        try {
            const categoriesContent = await fs.readFile(categoriesPath, 'utf-8');
            rawCategories = parseResumeFile(categoriesContent, categoriesPath, 'categories') || {};
        } catch (e) {
            if (e.code !== 'ENOENT') throw e;
        }
    }
    const jobs = normalizeParserJobs(rawJobs);
    const skills = normalizeParserSkills(rawSkills);
    const categories = normalizeParserCategories(rawCategories);
    return { jobs, skills, categories };
}


/** Derived JSON files whose edits would be lost on reparse (hashed for local-change detection). */
const DERIVED_SNAPSHOT_FILES = [
    'jobs.json',
    'skills.json',
    'education.json',
    'other-sections.json',
    'categories.json',
];

/**
 * Stable content hash of derived resume JSON. Used as a parse baseline in meta.json
 * so reparse can warn when the user has made local edits since the last parse.
 * @param {string} dir
 * @returns {Promise<string>}
 */
async function computeDerivedSnapshotHash(dir) {
    const hash = createHash('sha256');
    for (const name of DERIVED_SNAPSHOT_FILES) {
        hash.update(name);
        hash.update('\0');
        try {
            hash.update(await fs.readFile(path.join(dir, name)));
        } catch (e) {
            if (e.code !== 'ENOENT') throw e;
            hash.update('');
        }
        hash.update('\0');
    }
    return hash.digest('hex');
}

/**
 * Write meta.json including derivedSnapshotHash from the current derived files.
 * Call after parser output is in place so the hash matches a clean parse.
 * @param {string} metaPath
 * @param {Record<string, unknown>} metadata
 * @param {string} dir
 * @returns {Promise<Record<string, unknown>>}
 */
async function writeMetaWithParseBaseline(metaPath, metadata, dir) {
    const derivedSnapshotHash = await computeDerivedSnapshotHash(dir);
    const out = { ...metadata, derivedSnapshotHash };
    await fs.writeFile(metaPath, JSON.stringify(out, null, 2));
    return out;
}

/** Keep a successful reparse's stash as a dated history entry. A history-write failure leaves the stash in place. */
async function keepReparseBackup(dir, backupDir) {
    try {
        await archiveReparseBackup(dir, backupDir, { reason: 'reparse' });
    } catch (archiveErr) {
        reportError(
            archiveErr,
            '[ResumeReparse] Failed to archive pre-reparse backup',
            'Leaving the stash in .reparse-backup; parsed files were kept'
        );
    }
}

/**
 * Run the parser's (or a restored backup's) files through the one write path: normalize,
 * re-bake enriched-jobs.json, check. Consistency failures are reported and returned, not
 * thrown: the parser output is kept as written so the resume can be opened and repaired
 * in the editor (or with `npm run check:data -- --resume <id> --fix`). Other failures throw.
 * The caller regenerates the index itself, so updateIndex is off.
 *
 * @param {string} id
 * @param {string} label  log prefix
 * @returns {Promise<{ ok: boolean, findings: object[], appliedFixes: object[], writtenFiles: string[] }>}
 */
async function finalizeParsedResume(id, label) {
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const result = await commitResume(PARSED_RESUMES_DIR, id, data, { updateIndex: false });
        return { ok: true, findings: [], appliedFixes: result.appliedFixes, writtenFiles: result.writtenFiles };
    } catch (err) {
        if (err instanceof ResumeConsistencyError) {
            reportError(
                err,
                `[${label}] Parsed files for "${id}" violate the resume data invariants`,
                `Keeping the files as written; fix the findings in the editor or run: npm run check:data -- --resume ${id} --fix`
            );
            return { ok: false, findings: err.findings, appliedFixes: [], writtenFiles: [] };
        }
        throw err;
    }
}

/**
 * Create skills named in a route's `newSkills` list that do not exist yet (by key or display name).
 * @param {Record<string, object>} skills
 * @param {unknown} newSkills  strings or { name } objects
 */
function createMissingSkills(skills, newSkills) {
    for (const entry of (Array.isArray(newSkills) ? newSkills : [])) {
        const name = typeof entry === 'string' ? entry.trim() : (entry?.name && String(entry.name).trim());
        if (!name) continue;
        if (skills[name] == null && resolveSkillKey(skills, name) == null) {
            skills[name] = { name, jobIDs: [] };
        }
    }
}

const RESUME_NOT_FOUND = 'Resume not found.';


/** If state file is missing, create it from app_state.default.json (safe defaults). */
async function ensureAppStateFile() {
    try {
        await fs.access(STATE_FILE_PATH);
    } catch (err) {
        if (err.code === 'ENOENT') {
            try {
                const defaultState = await fs.readFile(STATE_DEFAULT_PATH, 'utf-8');
                await fs.writeFile(STATE_FILE_PATH, defaultState, 'utf-8');
                console.log('📄 Initialized app_state.json from app_state.default.json');
            } catch (e) {
                reportError(e, '[server] Could not initialize app_state.json from default', 'Continuing without a state file; GET /api/state responds 404 until it exists');
            }
        }
    }
}

// --- API Endpoints ---
// These must be defined *before* the static file server.

// GET /api/state: Read application state from app_state.json
app.get('/api/state', async (req, res) => {
    try {
        await ensureAppStateFile();
        const stateData = await fs.readFile(STATE_FILE_PATH, 'utf-8');
        const parsedState = JSON.parse(stateData);
        const sizeKB = (Buffer.byteLength(stateData, 'utf8') / 1024).toFixed(1);
        console.log('📖 Loaded app state from app_state.json - size:', sizeKB, 'KB');
        res.json(parsedState);
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'State file not found.' });
        } else {
            sendRouteError(res, error, 'GET state', { message: 'Failed to read state file.' });
        }
    }
});

// POST /api/state: Write application state to app_state.json
app.post('/api/state', async (req, res) => {
    try {
        const stateData = JSON.stringify(req.body, null, 2);
        await atomicWriteWithLock(STATE_FILE_PATH, stateData);
        const sizeKB = (Buffer.byteLength(stateData, 'utf8') / 1024).toFixed(1);
        console.log('💾 Saved app state to app_state.json - size:', sizeKB, 'KB');
        res.json({ success: true });
    } catch (error) {
        sendRouteError(res, error, 'POST state', { message: 'Failed to write state file.', remedy: 'Responding 500; app_state.json left as it was' });
    }
});

// --- Static serving for parsed resumes ---
// Useful for static hosting / debugging: allows fetching /parsed_resumes/<id>/jobs.json, etc.
// Note: GitHub Pages cannot write back to these files; writes still require the API.
app.use('/parsed_resumes', express.static(PARSED_RESUMES_DIR));

const NON_LOCAL_RESUMES_INDEX_FILENAME = 'non-local-resumes.json';
const GENERATE_PARSED_RESUMES_INDEX_SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts', 'generate-parsed-resumes-index.mjs');

async function regenerateNonLocalResumesIndex(reason) {
    try {
        console.log(`Remedy: Regenerating ${NON_LOCAL_RESUMES_INDEX_FILENAME} (${reason})`);

        await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [GENERATE_PARSED_RESUMES_INDEX_SCRIPT_PATH], {
                cwd: PROJECT_ROOT,
                env: {
                    ...process.env,
                    PARSED_RESUMES_DIR: PARSED_RESUMES_DIR
                },
                stdio: ['ignore', 'pipe', 'pipe']
            });

            let stdout = '';
            let stderr = '';
            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.stderr.on('data', (d) => { stderr += d.toString(); });

            child.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error(`generate-parsed-resumes-index exited with code ${code}${stderr ? `: ${stderr}` : ''}\n${stdout ? `STDOUT:\n${stdout}` : ''}`));
            });
            child.on('error', (err) => reject(err));
        });
    } catch (e) {
        reportError(
            e,
            '[ResumeIndex] Failed to regenerate non-local-resumes.json',
            'Continuing without updating static resume index (static listing may be stale until next successful generation)'
        );
    }
}

/** First non-_local- resume folder in parsed_resumes (by displayName, matching generate-parsed-resumes-index). */
async function getDefaultResumeId() {
    const entries = await fs.readdir(PARSED_RESUMES_DIR, { withFileTypes: true });
    const candidates = [];
    for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        if (ent.name.startsWith('.') || ent.name.startsWith('_local-')) continue;
        const dir = path.join(PARSED_RESUMES_DIR, ent.name);
        const jobsPath = path.join(dir, 'jobs.json');
        let displayName = ent.name;
        try {
            await fs.access(jobsPath);
            const metaPath = path.join(dir, 'meta.json');
            try {
                const meta = JSON.parse(await fs.readFile(metaPath, 'utf-8'));
                displayName = meta.displayName || meta.name || ent.name;
            } catch {
                /* use id */
            }
            candidates.push({ id: ent.name, displayName });
        } catch {
            /* skip */
        }
    }
    candidates.sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
    return candidates.length > 0 ? candidates[0].id : null;
}

// GET /api/resumes/default/data: Jobs and skills from first parsed_resumes folder (non-_local-)
app.get('/api/resumes/default/data', async (req, res) => {
    try {
        const defaultId = await getDefaultResumeId();
        if (!defaultId) {
            return res.status(404).json({ error: 'Default resume not found (no parsed_resumes folder with jobs.json).' });
        }
        const dir = path.join(PARSED_RESUMES_DIR, defaultId);
        const jobsPath = path.join(dir, 'jobs.json');
        const skillsPath = path.join(dir, 'skills.json');
        const categoriesPath = path.join(dir, 'categories.json');
        const { jobs, skills, categories } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);
        res.json({ jobs, skills, categories });
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: 'Default resume data not found (parsed_resumes).' });
        } else {
            sendRouteError(res, error, 'GET default resume data', { message: 'Failed to read default resume data.' });
        }
    }
});

// GET /api/resumes/:id/data: Jobs and skills for a parsed resume (parsed_resumes/<id>/)
// Flat layout, JSON format: jobs.json, skills.json, categories.json at folder root.
app.get('/api/resumes/:id/data', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }
    const dir = path.join(PARSED_RESUMES_DIR, id);
    try {
        const jobsPath = path.join(dir, 'jobs.json');
        await fs.access(jobsPath);
        const skillsPath = path.join(dir, 'skills.json');
        const categoriesPath = path.join(dir, 'categories.json');
        const { jobs, skills, categories } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);
        res.json({ jobs, skills, categories });
    } catch (error) {
        if (error.code === 'ENOENT') {
            res.status(404).json({ error: `Resume "${id}" not found.` });
        } else {
            sendRouteError(res, error, 'GET resume data', { message: 'Failed to read resume data.' });
        }
    }
});

// PATCH /api/resumes/:id/jobs/:jobIndex/skills: Replace one job's skillIDs. Optional newSkills: names to create if missing.
// commitResume canonicalizes the ids to skills.json keys and recomputes every skill.jobIDs.
app.patch('/api/resumes/:id/jobs/:jobIndex/skills', async (req, res) => {
    const { id, jobIndex } = req.params;
    const { skillIDs, newSkills } = req.body;
    if (!id || jobIndex == null || !Array.isArray(skillIDs)) {
        return res.status(400).json({ error: 'Missing id, jobIndex, or skillIDs array.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const idx = String(jobIndex);
        if (!data.jobs[idx]) return res.status(404).json({ error: `Job index ${jobIndex} not found.` });
        createMissingSkills(data.skills, newSkills);
        data.jobs[idx].skillIDs = skillIDs;
        const { data: saved } = await commitUserEdit(id, data);
        res.json({ ok: true, skillIDs: saved.jobs[idx].skillIDs });
    } catch (err) {
        sendRouteError(res, err, 'PATCH jobs skills', { notFoundMessage: RESUME_NOT_FOUND });
    }
});

// GET/PUT /api/resumes/:id/jobs/:jobIndex/evidence: the job's evidence text in jobs_skills_map.yaml (see
// modules/server/jobEvidence.mjs). Only for the résumé generated from that file; others answer available: false.
async function evidenceTarget(id, jobIndex) {
    const settings = await readJobsMapSettings(MASTER_SYNC_CONFIG_PATH, PROJECT_ROOT);
    if (!settings || settings.resumeId !== id) return null;
    const { jobs } = await loadResume(PARSED_RESUMES_DIR, id);
    const employer = jobs[String(jobIndex)]?.employer;
    return employer ? { filePath: settings.filePath, employer } : null;
}

function sendEvidenceError(res, err, label) {
    if (!(err instanceof JobEvidenceError) || err.statusCode >= 500) return sendRouteError(res, err, label, { remedy: 'Responding 500; jobs_skills_map.yaml not changed' });
    console.log(`[${label}] Refused (${err.statusCode}): ${err.message}`);
    return res.status(err.statusCode).json({ error: err.message });
}

app.get('/api/resumes/:id/jobs/:jobIndex/evidence', async (req, res) => {
    try {
        const target = await evidenceTarget(req.params.id, req.params.jobIndex);
        const found = target && await readJobEvidence(target.filePath, target.employer).catch((err) => {
            if (err.code === 'ENOENT') return null; // no jobs_skills_map.yaml here
            throw err;
        });
        res.set('Cache-Control', 'no-store');
        res.json(found ? { available: true, ...found } : { available: false });
    } catch (err) {
        sendEvidenceError(res, err, 'GET job evidence');
    }
});

app.put('/api/resumes/:id/jobs/:jobIndex/evidence', async (req, res) => {
    const { row = '', text, previous = '' } = req.body ?? {};
    if ([row, text, previous].some((value) => typeof value !== 'string')) {
        return res.status(400).json({ error: 'row, text and previous must be text.' });
    }
    try {
        const target = await evidenceTarget(req.params.id, req.params.jobIndex);
        if (!target) return res.status(404).json({ error: 'This job has no evidence in jobs_skills_map.yaml.' });
        res.json({ available: true, ...await writeJobEvidence(target.filePath, { employer: target.employer, row, text, previous }) });
    } catch (err) {
        sendEvidenceError(res, err, 'PUT job evidence');
    }
});

// PATCH /api/resumes/:id/education/:educationKey/skills: Replace one education entry's skillIDs.
// jobIDs (merged work + education indices) are recomputed by commitResume.
app.patch('/api/resumes/:id/education/:educationKey/skills', async (req, res) => {
    const { id, educationKey } = req.params;
    const { skillIDs, newSkills } = req.body;
    if (!id || educationKey == null || !Array.isArray(skillIDs)) {
        return res.status(400).json({ error: 'Missing id, educationKey, or skillIDs array.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const eduEntry = data.education[educationKey];
        if (eduEntry == null || typeof eduEntry !== 'object') {
            return res.status(404).json({ error: `Education key "${educationKey}" not found.` });
        }
        createMissingSkills(data.skills, newSkills);
        eduEntry.skillIDs = skillIDs.map(String);
        const { data: saved } = await commitUserEdit(id, data);
        res.json({ ok: true, skillIDs: saved.education[educationKey].skillIDs });
    } catch (err) {
        sendRouteError(res, err, 'PATCH education skills', { notFoundMessage: 'education.json or related file not found.' });
    }
});

// Resolve skill key: use direct key if present, else find key where skill.name matches (handles id-keyed skills from parser).
/**
 * After a skill key goes away (merge or rename), re-key its shared-catalog row so the
 * saved URL is not orphaned under a slug no resume uses any more. The surviving key's
 * own row wins if it already has one. Optional step: the resume files are already
 * written, so a catalog failure is reported and does not fail the request.
 */
async function carrySharedSkillUrlEntry(fromKey, toKey) {
    try {
        const catalog = await readSharedSkillUrlCatalog();
        const fromEntry = catalog.entries[fromKey];
        if (!fromEntry || catalog.entries[toKey]) return;
        await upsertSharedSkillUrl({
            key: toKey,
            url: fromEntry.url,
            updatedAt: fromEntry.updatedAt || new Date().toISOString(),
            mirrorPath: skillUrlsMirrorPath(PARSED_RESUMES_DIR),
        });
        console.log(`[skill-urls] carried shared URL row "${fromKey}" → "${toKey}"`);
    } catch (err) {
        reportError(err, `[skill-urls] Failed to carry shared URL row "${fromKey}" → "${toKey}"`, 'Resume files are saved; the shared catalog row stays under the old key');
    }
}

/**
 * Point every reference to a retired skill at its survivor, in place: job and education
 * skillIDs, [bracket] text in their descriptions, and category lists. skill.jobIDs and the
 * categories <-> categoryIDs mirror are derived by commitResume afterwards.
 *
 * @param {{ jobs: unknown, education: object, categories: object, skills: Record<string, object>,
 *           fromAliases: Set<string>, fromName: string, toKey: string }} data
 * @returns {number} descriptions rewritten
 */
function retargetSkillReferences({ jobs, education, categories, skills, fromAliases, fromName, toKey }) {
    const toSkill = skills[toKey];
    if (!toSkill || typeof toSkill !== 'object') throw new Error(`[retargetSkillReferences] surviving skill "${toKey}" is missing`);
    const toName = toSkill.name || toKey;
    rewriteSkillIdInRecords(jobs, fromAliases, toKey);
    let descriptionFixes = replaceSkillNameInDescriptions(jobs, fromName, toName);
    rewriteSkillIdInRecords(education, fromAliases, toKey);
    descriptionFixes += replaceSkillNameInDescriptions(education, fromName, toName);
    replaceSkillKeyInCategories(categories, fromAliases, toKey);
    return descriptionFixes;
}

// PATCH /api/resumes/:id/skills/rename: Rename a skill (update key and all references). If newName names an existing skill (key or display name), merge into it.
app.patch('/api/resumes/:id/skills/rename', async (req, res) => {
    const { id } = req.params;
    const { oldKey, newName } = req.body;
    const newNameTrimmed = newName != null ? String(newName).trim() : '';
    if (!id || id === 'default' || !oldKey || !newNameTrimmed) {
        return res.status(400).json({ error: 'Missing id, oldKey, or newName.' });
    }
    if (oldKey === newNameTrimmed) {
        return res.json({ ok: true, key: oldKey });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const { skills } = data;
        const resolvedOldKey = resolveSkillKey(skills, oldKey);
        if (resolvedOldKey == null) {
            return res.status(404).json({ error: `Skill "${oldKey}" not found.` });
        }
        const oldSkill = skills[resolvedOldKey];
        const oldSkillName = oldSkill.name || resolvedOldKey;
        delete skills[resolvedOldKey];
        const existingKey = resolveSkillKey(skills, newNameTrimmed);
        const newKey = existingKey ?? newNameTrimmed;
        if (existingKey != null) {
            // Renaming onto an existing skill is a merge: keep the manually defined URL (shortest when both have one).
            mergeSkillEntryInto(oldSkill, skills[existingKey]);
        } else {
            skills[newKey] = { ...oldSkill, name: newNameTrimmed };
        }
        // Bracket text in descriptions must match the surviving skill's display name, not its key.
        const newSkillName = skills[newKey].name || newKey;
        const descFixes = retargetSkillReferences({
            ...data,
            fromAliases: skillAliasSet(resolvedOldKey, oldKey, oldSkillName),
            fromName: oldSkillName,
            toKey: newKey,
        });
        console.log(`[PATCH skills/rename] replaced [${oldSkillName}] → [${newSkillName}] in ${descFixes} descriptions`);
        await commitUserEdit(id, data);
        await carrySharedSkillUrlEntry(resolvedOldKey, newKey);
        res.json({ ok: true, key: newKey, descriptionFixes: descFixes });
    } catch (err) {
        sendRouteError(res, err, 'PATCH skills/rename', { notFoundMessage: RESUME_NOT_FOUND });
    }
});

// PATCH /api/resumes/:id/skills/merge: Merge one skill into another (replace fromKey with toKey everywhere, then remove fromKey)
app.patch('/api/resumes/:id/skills/merge', async (req, res) => {
    const { id } = req.params;
    const { fromKey, toKey } = req.body;
    if (!id || id === 'default' || !fromKey || !toKey) {
        return res.status(400).json({ error: 'Missing id, fromKey, or toKey.' });
    }
    if (fromKey === toKey) {
        return res.status(400).json({ error: 'fromKey and toKey must be different.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const { skills } = data;
        const resolvedFromKey = resolveSkillKey(skills, fromKey);
        const resolvedToKey = resolveSkillKey(skills, toKey);
        if (resolvedFromKey == null) {
            return res.status(404).json({ error: `Skill "${fromKey}" not found.` });
        }
        if (resolvedToKey == null) {
            return res.status(404).json({ error: `Target skill "${toKey}" not found.` });
        }
        if (resolvedFromKey === resolvedToKey) {
            return res.status(400).json({ error: 'fromKey and toKey must be different.' });
        }
        const fromSkillName = skills[resolvedFromKey].name || resolvedFromKey;
        const toSkillName = skills[resolvedToKey].name || resolvedToKey;
        // Keep the manually defined URL (shortest when both skills have one).
        mergeSkillEntryInto(skills[resolvedFromKey], skills[resolvedToKey]);
        delete skills[resolvedFromKey];
        const descFixes = retargetSkillReferences({
            ...data,
            fromAliases: skillAliasSet(resolvedFromKey, fromKey, fromSkillName),
            fromName: fromSkillName,
            toKey: resolvedToKey,
        });
        console.log(`[PATCH skills/merge] replaced [${fromSkillName}] → [${toSkillName}] in ${descFixes} descriptions`);
        await commitUserEdit(id, data);
        await carrySharedSkillUrlEntry(resolvedFromKey, resolvedToKey);
        res.json({ ok: true, mergedInto: toKey, descriptionFixes: descFixes });
    } catch (err) {
        sendRouteError(res, err, 'PATCH skills/merge', { notFoundMessage: RESUME_NOT_FOUND });
    }
});

// PATCH /api/resumes/:id/skills/remove: Delete one skill and every job, education, and [bracket] reference to it.
// Category lists drop the dangling key in commitResume.
app.patch('/api/resumes/:id/skills/remove', async (req, res) => {
    const { id } = req.params;
    const key = req.body?.key != null ? String(req.body.key).trim() : '';
    if (!id || id === 'default' || !key) {
        return res.status(400).json({ error: 'Missing id or key.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const removed = removeSkillFromResumeData({ jobs: data.jobs, skills: data.skills, education: data.education, key });
        if (!removed.ok) {
            return res.status(404).json({ error: removed.error });
        }
        await commitUserEdit(id, data);
        console.log(`[PATCH skills/remove] removed "${removed.name}" (${removed.key}); ${removed.descriptionFixes} descriptions updated`);
        res.json({ ok: true, key: removed.key, name: removed.name, descriptionFixes: removed.descriptionFixes });
    } catch (err) {
        sendRouteError(res, err, 'PATCH skills/remove', { notFoundMessage: `Resume "${id}" not found.` });
    }
});

// PATCH /api/resumes/:id/skills/url: Set or clear a skill's custom info URL (used by the ? modal source link).
app.patch('/api/resumes/:id/skills/url', async (req, res) => {
    const { id } = req.params;
    const { key, url } = req.body ?? {};
    if (!id || id === 'default' || !key) {
        return res.status(400).json({ error: 'Missing id or key.' });
    }
    const urlTrimmed = url == null ? '' : String(url).trim();
    if (urlTrimmed) {
        try {
            const parsed = new URL(urlTrimmed);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                return res.status(400).json({ error: 'url must be an absolute http(s) URL.' });
            }
        } catch {
            return res.status(400).json({ error: 'url must be an absolute http(s) URL.' });
        }
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const { skills } = data;
        const resolvedKey = resolveSkillKey(skills, key);
        if (resolvedKey == null) {
            return res.status(404).json({ error: `Skill "${key}" not found.` });
        }
        if (!skills[resolvedKey] || typeof skills[resolvedKey] !== 'object') {
            skills[resolvedKey] = { name: resolvedKey };
        }
        skills[resolvedKey].url = urlTrimmed;
        await commitUserEdit(id, data);
        res.json({ ok: true, key: resolvedKey, url: urlTrimmed });
    } catch (err) {
        sendRouteError(res, err, 'PATCH skills/url', { notFoundMessage: 'skills.json not found.' });
    }
});

// GET /api/skill-urls: Shared skill-info URL catalog (all resumes, all resume-flyer apps on this machine).
app.get('/api/skill-urls', async (req, res) => {
    try {
        const catalog = await readSharedSkillUrlCatalog();
        res.set('Cache-Control', 'no-store');
        res.json(catalog);
    } catch (err) {
        sendRouteError(res, err, 'GET /api/skill-urls', { remedy: 'Responding 500; shared skill URL catalog not read' });
    }
});

// PUT /api/skill-urls: Merge one slug. Last updatedAt wins. Mirrors parsed_resumes/skill-urls.json.
app.put('/api/skill-urls', async (req, res) => {
    const { key, url, updatedAt } = req.body ?? {};
    if (!key || typeof key !== 'string' || !key.trim()) {
        return res.status(400).json({ error: 'Missing key.' });
    }
    let urlTrimmed;
    try {
        urlTrimmed = assertSkillInfoUrl(url);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
    try {
        const catalog = await upsertSharedSkillUrl({
            key: key.trim(),
            url: urlTrimmed,
            updatedAt: typeof updatedAt === 'string' && updatedAt ? updatedAt : new Date().toISOString(),
            mirrorPath: skillUrlsMirrorPath(PARSED_RESUMES_DIR),
        });
        res.set('Cache-Control', 'no-store');
        res.json(catalog);
    } catch (err) {
        sendRouteError(res, err, 'PUT /api/skill-urls', { remedy: 'Responding 500; shared skill URL not saved' });
    }
});

// PATCH /api/resumes/:id/jobs/:jobIndex: Update one job's fields (label, role, start, end, Description,
// projectGithubRepoUrl, projectGithubPagesUrl, linkedinProjectUrl).
// A Description whose [Brackets] do not resolve to skills linked on the job is refused (422) by commitResume.
app.patch('/api/resumes/:id/jobs/:jobIndex', async (req, res) => {
    const { id, jobIndex } = req.params;
    if (!id || id === 'default' || jobIndex == null) {
        return res.status(400).json({ error: 'Invalid resume id or job index.' });
    }
    const allowed = ['label', 'role', 'employer', 'start', 'end', 'Description', 'outlineIndex', 'outlineKind', 'projectGithubRepoUrl', 'projectGithubPagesUrl', 'linkedinProjectUrl'];
    const updates = {};
    for (const key of allowed) {
        if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No allowed job fields provided.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const idx = Array.isArray(data.jobs) ? parseInt(jobIndex, 10) : String(jobIndex);
        if (data.jobs[idx] == null) return res.status(404).json({ error: `Job index ${jobIndex} not found.` });
        Object.assign(data.jobs[idx], updates);
        const { data: saved } = await commitUserEdit(id, data);
        res.json({ ok: true, job: saved.jobs[idx] });
    } catch (err) {
        sendRouteError(res, err, 'PATCH job', { notFoundMessage: 'Resume or jobs.json not found.' });
    }
});

// POST /api/resumes/:id/jobs: Insert empty work job after `afterIndex` (-1 = at index 0). skills.jobIDs follow in commitResume.
app.post('/api/resumes/:id/jobs', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }
    const rawAfter = req.body?.afterIndex;
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const arr = normalizeParserJobs(data.jobs);
        let insertAt = 0;
        if (rawAfter != null && rawAfter !== '' && Number(rawAfter) >= 0) {
            insertAt = Number(rawAfter) + 1;
        }
        if (insertAt > arr.length) insertAt = arr.length;
        if (insertAt < 0) insertAt = 0;
        const newJob = {
            employer: '',
            role: '',
            start: '',
            end: '',
            Description: '',
            skillIDs: [],
        };
        arr.splice(insertAt, 0, newJob);
        data.jobs = arr;
        await commitUserEdit(id, data);
        res.json({ ok: true, insertIndex: insertAt });
    } catch (err) {
        sendRouteError(res, err, 'POST jobs', { notFoundMessage: 'Resume or jobs.json not found.' });
    }
});

// DELETE /api/resumes/:id/jobs/:jobIndex: Remove one work job. skills.jobIDs are recomputed in commitResume.
app.delete('/api/resumes/:id/jobs/:jobIndex', async (req, res) => {
    const { id, jobIndex } = req.params;
    if (!id || id === 'default' || jobIndex == null) {
        return res.status(400).json({ error: 'Invalid resume id or job index.' });
    }
    const idx = parseInt(jobIndex, 10);
    if (Number.isNaN(idx) || idx < 0) {
        return res.status(400).json({ error: 'Invalid job index.' });
    }
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        const arr = normalizeParserJobs(data.jobs);
        if (arr[idx] == null) {
            return res.status(404).json({ error: `Job index ${jobIndex} not found.` });
        }
        arr.splice(idx, 1);
        data.jobs = arr;
        await commitUserEdit(id, data);
        res.json({ ok: true });
    } catch (err) {
        sendRouteError(res, err, 'DELETE jobs', { notFoundMessage: 'Resume or jobs.json not found.' });
    }
});

// GET /api/resumes/:id/has-local-changes: True when derived JSON differs from last parse baseline
// (or, for legacy folders without derivedSnapshotHash, when a derived file is newer than meta.json).
app.get('/api/resumes/:id/has-local-changes', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }
    const dir = path.join(PARSED_RESUMES_DIR, id);
    const metaPath = path.join(dir, 'meta.json');
    try {
        const metaRaw = await fs.readFile(metaPath, 'utf-8');
        const meta = JSON.parse(metaRaw) || {};
        const currentHash = await computeDerivedSnapshotHash(dir);
        if (typeof meta.derivedSnapshotHash === 'string' && meta.derivedSnapshotHash.length > 0) {
            return res.json({
                hasLocalChanges: currentHash !== meta.derivedSnapshotHash,
                reason: currentHash !== meta.derivedSnapshotHash ? 'derived-differs-from-parse-baseline' : 'matches-parse-baseline',
            });
        }
        // Legacy folders: treat derived files meaningfully newer than meta as local edits.
        const metaStat = await fs.stat(metaPath);
        for (const name of DERIVED_SNAPSHOT_FILES) {
            try {
                const st = await fs.stat(path.join(dir, name));
                if (st.mtimeMs > metaStat.mtimeMs + 2000) {
                    return res.json({
                        hasLocalChanges: true,
                        reason: 'legacy-derived-newer-than-meta',
                        changedFile: name,
                    });
                }
            } catch (e) {
                if (e.code !== 'ENOENT') throw e;
            }
        }
        return res.json({ hasLocalChanges: false, reason: 'legacy-no-baseline' });
    } catch (err) {
        return sendRouteError(res, err, 'has-local-changes', { notFoundMessage: RESUME_NOT_FOUND, remedy: 'Responding 500; resume folder not inspected' });
    }
});

// GET /api/resumes/:id/meta: Return meta.json for a parsed resume
app.get('/api/resumes/:id/meta', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') return res.status(400).json({ error: 'Invalid or default resume id.' });
    const metaPath = path.join(PARSED_RESUMES_DIR, id, 'meta.json');
    try {
        const meta = JSON.parse(await fs.readFile(metaPath, 'utf-8'));
        const masterLock = masterLockState(meta, await readMasterLockSettings(MASTER_SYNC_CONFIG_PATH));
        res.json({ ...withDerivedMetaPaths(id, meta), masterLock });
    } catch (e) {
        if (e.code === 'ENOENT') return res.status(404).json({ error: 'meta.json not found for this resume.' });
        throw e;
    }
});

// PATCH /api/resumes/:id/meta: Update displayName, fileName, originalPath in meta.json
app.patch('/api/resumes/:id/meta', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') return res.status(400).json({ error: 'Cannot update meta for default resume.' });
    const { displayName, fileName, originalPath } = req.body;
    const metaPath = path.join(PARSED_RESUMES_DIR, id, 'meta.json');
    try {
        let meta = {};
        try {
            const content = await fs.readFile(metaPath, 'utf-8');
            meta = JSON.parse(content);
        } catch (e) {
            if (e.code === 'ENOENT') return res.status(404).json({ error: 'meta.json not found for this resume.' });
            throw e;
        }
        if (displayName !== undefined) meta.displayName = displayName;
        if (fileName !== undefined) meta.fileName = fileName;
        if (originalPath !== undefined) meta.originalPath = String(originalPath ?? '').trim();
        await writeResumeJson(metaPath, meta);

        // displayName affects static index ordering/default resume selection,
        // but regenerate on any rename-related meta update to keep static listing in sync.
        if (displayName !== undefined || fileName !== undefined) {
            await regenerateNonLocalResumesIndex(`resume renamed (meta update) [${id}]`);
        }
        res.json(withDerivedMetaPaths(id, meta));
    } catch (err) {
        sendRouteError(res, err, 'PATCH meta');
    }
});

// GET /api/resumes/:id/other-sections: Return other-sections.json data (contact, title, summary, etc.)
app.get('/api/resumes/:id/other-sections', async (req, res) => {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'Invalid resume id.' });
    const filePath = path.join(PARSED_RESUMES_DIR, id, 'other-sections.json');
    try {
        const content = await fs.readFile(filePath, 'utf-8');
        const data = JSON.parse(content);
        res.json(data || {});
    } catch {
        res.status(404).json({ error: 'other-sections.json not found for this resume.' });
    }
});

// PATCH /api/resumes/:id/other-sections: Update or create other-sections.json
app.patch('/api/resumes/:id/other-sections', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') return res.status(400).json({ error: 'Cannot update other-sections for default resume.' });
    const payload = req.body;
    if (!payload || typeof payload !== 'object') return res.status(400).json({ error: 'Invalid payload.' });
    const dir = path.join(PARSED_RESUMES_DIR, id);
    const filePath = path.join(dir, 'other-sections.json');
    try {
        await fs.mkdir(dir, { recursive: true });
        await writeResumeJson(filePath, payload);
        res.json(payload);
    } catch (err) {
        sendRouteError(res, err, 'PATCH other-sections');
    }
});

// GET /api/resumes/:id/education: Return education.json data
app.get('/api/resumes/:id/education', async (req, res) => {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'Invalid resume id.' });
    const filePath = path.join(PARSED_RESUMES_DIR, id, 'education.json');
    try {
        const content = await fs.readFile(filePath, 'utf-8');
        const data = JSON.parse(content);
        res.json(data || {});
    } catch {
        res.status(404).json({ error: 'education.json not found for this resume.' });
    }
});

// PATCH /api/resumes/:id/education: Replace education.json. skillIDs are canonicalized and
// skills.jobIDs recomputed (education rows follow work jobs in the merged index) by commitResume.
app.patch('/api/resumes/:id/education', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') return res.status(400).json({ error: 'Cannot update education for default resume.' });
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return res.status(400).json({ error: 'Invalid payload.' });
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        // Skill links have their own route. A payload without them (an older page) must not erase them.
        const stored = data.education ?? {};
        data.education = Object.fromEntries(Object.entries(payload).map(([key, entry]) => {
            const keepSkills = entry && typeof entry === 'object' && entry.skillIDs === undefined
                && stored[key]?.skillIDs !== undefined && stored[key].degree === entry.degree;
            return [key, keepSkills ? { ...entry, skillIDs: stored[key].skillIDs } : entry];
        }));
        const { data: saved } = await commitUserEdit(id, data);
        res.json(saved.education);
    } catch (err) {
        sendRouteError(res, err, 'PATCH education', { notFoundMessage: RESUME_NOT_FOUND });
    }
});

// PATCH /api/resumes/:id/categories: Replace categories.json. The payload is authoritative:
// every skill.categoryIDs is re-derived from it before commitResume syncs and checks the mirror.
app.patch('/api/resumes/:id/categories', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') return res.status(400).json({ error: 'Cannot update categories for default resume.' });
    const { categories } = req.body;
    if (!categories || typeof categories !== 'object' || Array.isArray(categories)) return res.status(400).json({ error: 'Invalid categories payload.' });
    try {
        const data = await loadResume(PARSED_RESUMES_DIR, id);
        data.categories = categories;
        mirrorCategoriesIntoSkills(data.skills, categories);
        const { data: saved } = await commitUserEdit(id, data);
        res.json({ categories: saved.categories });
    } catch (err) {
        sendRouteError(res, err, 'PATCH categories', { notFoundMessage: RESUME_NOT_FOUND });
    }
});

// GET /api/resumes/:id/html: Serve the pre-rendered resume.html for printing
app.get('/api/resumes/:id/html', async (req, res) => {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'Invalid resume id.' });
    const htmlPath = path.join(PARSED_RESUMES_DIR, id, 'resume.html');
    try {
        await fs.access(htmlPath);
        res.sendFile(htmlPath);
    } catch {
        res.status(404).json({ error: 'resume.html not found for this resume.' });
    }
});

// DELETE /api/resumes/:id: Remove a parsed resume folder entirely
app.delete('/api/resumes/:id', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Cannot delete the default resume.' });
    }
    const dir = path.join(PARSED_RESUMES_DIR, id);
    try {
        await fs.rm(dir, { recursive: true, force: true });
        console.log(`[DELETE resume] Removed: ${dir}`);

        await regenerateNonLocalResumesIndex(`resume deleted (${id})`);

        res.json({ ok: true });
    } catch (err) {
        sendRouteError(res, err, 'DELETE resume', { remedy: 'Responding 500; the resume folder may be partially removed' });
    }
});

// POST /api/resumes/:id/reparse: Delete derived files in the resume folder,
// keep only the original .docx/.pdf, and re-run resume-parser into the same folder.
app.post('/api/resumes/:id/reparse', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }

    const dir = path.join(PARSED_RESUMES_DIR, id);
    const metaPath = path.join(dir, 'meta.json');

    try {
        // Validate folder exists
        await fs.access(dir);

        // Load existing meta to preserve displayName/originalFilename where possible.
        let existingMeta = {};
        try {
            const content = await fs.readFile(metaPath, 'utf-8');
            existingMeta = JSON.parse(content) || {};
        } catch {
            /* meta may be missing; we'll derive from the document file */
        }
        assertNotMasterLocked({
            meta: existingMeta,
            id,
            settings: await readMasterLockSettings(MASTER_SYNC_CONFIG_PATH),
            action: 're-parsing would replace the synced jobs and skills',
        });

        // Find the original resume document file in this folder.
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const docLikeFiles = entries.filter(ent =>
            ent.isFile() && (ent.name.toLowerCase().endsWith('.docx') || ent.name.toLowerCase().endsWith('.pdf'))
        );

        if (docLikeFiles.length === 0) {
            return res.status(404).json({
                error: 'Original .docx/.pdf not found for this resume folder.',
                resumeId: id
            });
        }

        const preferredBaseName = existingMeta?.originalFilename
            ? path.basename(String(existingMeta.originalFilename))
            : null;
        const keepEntry = (preferredBaseName
            ? docLikeFiles.find(e => e.name === preferredBaseName)
            : null) || docLikeFiles[0];

        const keepDocPath = path.join(dir, keepEntry.name);

        // Stash derived files so a failed parser run can restore them (do not leave only the PDF).
        const backupDir = await stashDerivedFilesForReparse(dir, keepEntry.name);

        // Re-run resume-parser into the same output directory.
        const parserModule = process.env.RESUME_PARSER_MODULE || RESUME_PARSER_PYTHON_MODULE_UNSET_ENV;
        const resumeParserProjectPath = process.env.RESUME_PARSER_PROJECT_PATH
            ? path.resolve(PROJECT_ROOT, process.env.RESUME_PARSER_PROJECT_PATH)
            : path.resolve(PROJECT_ROOT, RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV);

        const defaultResumeParserPythonBin = path.join(resumeParserProjectPath, 'venv', 'bin', 'python3');
        const pythonBinCandidates = [
            defaultResumeParserPythonBin,
            'python3',
            'python3.11',
            'python',
        ].filter((value, idx, arr) => Boolean(value) && arr.indexOf(value) === idx);

        const cleanEnv = getParserSpawnEnv(process.env);

        async function runParserWithPythonBin(pythonBin) {
            const commandHeader = [
                '=== resume-parser ===',
                `Command: ${pythonBin} -m ${parserModule} "${keepDocPath}" -o "${dir}"`,
                `Cwd: ${resumeParserProjectPath}`,
                `Input: ${keepDocPath}`,
                `Output: ${dir}`,
                '-----------------------',
            ].join('\n');

            const pythonProcess = spawn(pythonBin, [
                '-u',
                '-m',
                parserModule,
                keepDocPath,
                '-o',
                dir
            ], {
                env: cleanEnv,
                cwd: resumeParserProjectPath
            });

            trackResumeParserChild(pythonProcess, 'resume-parser-reparse');

            let stdout = '';
            let stderr = '';
            pythonProcess.stdout.on('data', (data) => {
                const t = data.toString();
                stdout += t;
                console.log(`[Parser stdout]: ${t.trim()}`);
            });
            pythonProcess.stderr.on('data', (data) => {
                const t = data.toString();
                stderr += t;
                process.stderr.write(`[Parser stderr]: ${t.trim()}\n`);
            });

            await new Promise((resolve, reject) => {
                pythonProcess.on('close', (code) => {
                    const combinedOutput = `${commandHeader}\n${stdout}${stderr}`;
                    if (code === 0) return resolve(combinedOutput);
                    const err = new Error(`Parser exited with code ${code}. Error: ${stderr}`);
                    err.parserOutput = combinedOutput;
                    reject(err);
                });
                pythonProcess.on('error', (error) => {
                    reject(new Error(`Failed to run parser with ${pythonBin}: ${error.message}`));
                });
            });
        }

        let parserRunError = null;
        try {
            for (const pythonBin of pythonBinCandidates) {
                try {
                    await runParserWithPythonBin(pythonBin);
                    parserRunError = null;
                    break;
                } catch (error) {
                    parserRunError = error;
                    const details = String(error?.message || error);
                    const isModuleNotFound = details.includes('ModuleNotFoundError') && details.includes('resume_parser');
                    if (isModuleNotFound) {
                        reportError(error, `[ResumeReparse] Parser module missing with ${pythonBin}`, `Retrying parser with another Python binary (${pythonBinCandidates.join(', ')})`);
                        continue;
                    }
                    throw error;
                }
            }
            if (parserRunError) throw parserRunError;

            // Read and normalize parsed outputs so we can return counts, then stamp meta last
            // (derivedSnapshotHash must match post-parse derived files).
            const jobsPath = path.join(dir, 'jobs.json');
            const skillsPath = path.join(dir, 'skills.json');
            const categoriesPath = path.join(dir, 'categories.json');
            const { jobs, skills } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);
            // Normalize + bake through the one write path before stamping the parse baseline.
            const consistency = await finalizeParsedResume(id, 'ResumeReparse');

            // Recreate meta.json (it was stashed as part of the reparse).
            const metadata = await writeMetaWithParseBaseline(metaPath, {
                id,
                displayName: existingMeta?.displayName || existingMeta?.name || id,
                originalFilename: keepEntry.name,
                originalPath: existingMeta?.originalPath || '',
                fileName: existingMeta?.fileName,
                sourceUrl: existingMeta?.sourceUrl || null,
                sourceType: existingMeta?.sourceType || (existingMeta?.sourceUrl ? 'url' : 'upload'),
                createdAt: new Date().toISOString(),
                uploadedBy: existingMeta?.uploadedBy || 'user',
                fileSize: (await fs.stat(keepDocPath)).size
            }, dir);

            await keepReparseBackup(dir, backupDir);
            await regenerateNonLocalResumesIndex(`resume re-parsed (${id})`);

            res.json({
                success: true,
                resumeId: id,
                displayName: metadata.displayName,
                jobCount: jobs.length,
                skillCount: Object.keys(skills).length,
                metadata,
                consistencyFindings: consistency.findings
            });
        } catch (parseError) {
            const failedLogPath = path.join(dir, 'parser-output.log');
            let failedLog = '';
            try {
                failedLog = await fs.readFile(failedLogPath, 'utf-8');
            } catch {
                if (parseError?.parserOutput) failedLog = String(parseError.parserOutput);
            }
            await restoreReparseBackup(dir, backupDir);
            if (failedLog) {
                await fs.writeFile(failedLogPath, failedLog, 'utf-8').catch(() => {});
            }
            console.log('Remedy: Restored previous jobs/skills/meta after failed reparse');
            throw parseError;
        }
    } catch (error) {
        sendRouteError(res, error, 'ResumeReparse', {
            remedy: 'Responding 500; previous derived files restored when a backup existed',
            body: {
                error: 'Failed to reparse resume',
                details: error?.message || String(error),
                parserOutput: error?.parserOutput || ''
            },
        });
    }
});

// POST /api/resumes/:id/reparse-stream: SSE stream resume-parser output for reparse.
app.post('/api/resumes/:id/reparse-stream', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        res.status(400).json({ error: 'Invalid resume id.' });
        return;
    }
    try {
        let meta = {};
        try {
            meta = JSON.parse(await fs.readFile(path.join(PARSED_RESUMES_DIR, id, 'meta.json'), 'utf-8')) || {};
        } catch (e) {
            if (e.code !== 'ENOENT') throw e;
        }
        assertNotMasterLocked({
            meta,
            id,
            settings: await readMasterLockSettings(MASTER_SYNC_CONFIG_PATH),
            action: 're-parsing would replace the synced jobs and skills',
        });
    } catch (err) {
        sendRouteError(res, err, 'POST reparse-stream', { remedy: 'Responding before the stream opens; nothing was re-parsed' });
        return;
    }

    // SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let child = null;
    let outputFilePath = null;
    let tailTimer = null;
    let lastLen = 0;
    let remainder = '';

    const sendEvent = (eventType, payload) => {
        if (res.writableEnded) return;
        const safe = String(payload).replace(/\r/g, '');
        res.write(`event: ${eventType}\n`);
        res.write(`data: ${safe}\n\n`);
    };
    const sendOutputLine = (line) => {
        const cleaned = String(line).replace(/\r?\n/g, '');
        sendEvent('output', cleaned);
    };
    const sendStatus = (status) => sendEvent('status', status);

    const tailOnce = async (flushRemainder = false) => {
        if (!outputFilePath) return;
        const text = await fs.readFile(outputFilePath, 'utf-8').catch(() => '');
        if (text.length <= lastLen) return;
        const newText = text.slice(lastLen);
        lastLen = text.length;

        remainder += newText;
        const parts = remainder.split(/\r?\n/);
        remainder = parts.pop() || '';

        for (const line of parts) {
            if (line) sendOutputLine(line);
        }
        if (flushRemainder && remainder) {
            sendOutputLine(remainder);
            remainder = '';
        }
    };

    req.on('close', () => {
        try {
            if (child) child.kill('SIGTERM');
        } catch {
            /* ignore */
        }
    });

    try {
        const dir = path.join(PARSED_RESUMES_DIR, id);
        const metaPath = path.join(dir, 'meta.json');

        sendStatus(`Preparing reparse for ${id}...`);

        await fs.access(dir);

        // Load existing meta to preserve displayName/originalFilename where possible.
        let existingMeta = {};
        try {
            const content = await fs.readFile(metaPath, 'utf-8');
            existingMeta = JSON.parse(content) || {};
        } catch {
            /* meta may be missing */
        }

        // Find the original resume document file in this folder.
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const docLikeFiles = entries.filter(ent =>
            ent.isFile() && (ent.name.toLowerCase().endsWith('.docx') || ent.name.toLowerCase().endsWith('.pdf'))
        );
        if (docLikeFiles.length === 0) {
            sendEvent('error', JSON.stringify({ message: 'Original .docx/.pdf not found for this resume folder.' }));
            res.end();
            return;
        }

        const preferredBaseName = existingMeta?.originalFilename
            ? path.basename(String(existingMeta.originalFilename))
            : null;
        const keepEntry = (preferredBaseName
            ? docLikeFiles.find(e => e.name === preferredBaseName)
            : null) || docLikeFiles[0];
        const keepDocPath = path.join(dir, keepEntry.name);

        sendStatus('Stashing derived files for safe reparse...');

        const backupDir = await stashDerivedFilesForReparse(dir, keepEntry.name);

        // Prepare parser output log and stream it.
        outputFilePath = path.join(dir, 'parser-output.log');
        const outStream = fsSync.createWriteStream(outputFilePath, { flags: 'w' });

        const parserModule = process.env.RESUME_PARSER_MODULE || RESUME_PARSER_PYTHON_MODULE_UNSET_ENV;
        const resumeParserProjectPath = process.env.RESUME_PARSER_PROJECT_PATH
            ? path.resolve(PROJECT_ROOT, process.env.RESUME_PARSER_PROJECT_PATH)
            : path.resolve(PROJECT_ROOT, RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV);
        const pythonBin = path.join(resumeParserProjectPath, 'venv', 'bin', 'python3');

        const cleanEnv = getParserSpawnEnv(process.env);

        const commandHeader = [
            '=== resume-parser ===',
            `Command: ${pythonBin} -m ${parserModule} "${keepDocPath}" -o "${dir}"`,
            `Cwd: ${resumeParserProjectPath}`,
            `Input: ${keepDocPath}`,
            `Output: ${dir}`,
            '-----------------------',
        ].join('\n');
        outStream.write(commandHeader + '\n');

        sendStatus('Processing resume...');

        child = spawn(pythonBin, ['-u', '-m', parserModule, keepDocPath, '-o', dir], {
            env: cleanEnv,
            cwd: resumeParserProjectPath,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        trackResumeParserChild(child, 'resume-parser-reparse-stream');

        child.stdout.pipe(outStream);
        child.stderr.pipe(outStream);

        tailTimer = setInterval(() => {
            tailOnce(false).catch(() => {});
        }, 160);

        let exitCode = 0;
        try {
            exitCode = await new Promise((resolve, reject) => {
                child.on('close', (code) => resolve(code ?? 1));
                child.on('error', reject);
            });
        } catch (spawnErr) {
            clearInterval(tailTimer);
            outStream.end();
            await tailOnce(true).catch(() => {});
            const failedLog = await fs.readFile(outputFilePath, 'utf-8').catch(() => '');
            await restoreReparseBackup(dir, backupDir);
            if (failedLog) await fs.writeFile(outputFilePath, failedLog, 'utf-8').catch(() => {});
            console.log('Remedy: Restored previous jobs/skills/meta after failed reparse');
            throw spawnErr;
        }

        clearInterval(tailTimer);
        await tailOnce(true);
        outStream.end();

        if (exitCode !== 0) {
            const failedLog = await fs.readFile(outputFilePath, 'utf-8').catch(() => '');
            await restoreReparseBackup(dir, backupDir);
            if (failedLog) await fs.writeFile(outputFilePath, failedLog, 'utf-8').catch(() => {});
            console.log('Remedy: Restored previous jobs/skills/meta after failed reparse');
            throw new Error(
                `Parser exited with code ${exitCode}. ` +
                `See parser-output.log in the resume folder for details.`
            );
        }

        // Ensure parser wrote expected output.
        const jobsPath = path.join(dir, 'jobs.json');
        const skillsPath = path.join(dir, 'skills.json');
        const categoriesPath = path.join(dir, 'categories.json');
        let jobs;
        let skills;
        try {
            ({ jobs, skills } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath));
        } catch (readErr) {
            const failedLog = await fs.readFile(outputFilePath, 'utf-8').catch(() => '');
            await restoreReparseBackup(dir, backupDir);
            if (failedLog) await fs.writeFile(outputFilePath, failedLog, 'utf-8').catch(() => {});
            console.log('Remedy: Restored previous jobs/skills/meta after failed reparse');
            throw new Error(
                `Parser finished but jobs.json was missing or unreadable: ${readErr.message}`
            );
        }

        // Normalize + bake through the one write path before stamping the parse baseline.
        const consistency = await finalizeParsedResume(id, 'ResumeReparseStream');

        // Recreate meta.json with parse baseline (derivedSnapshotHash) after parser output is ready.
        const metadata = await writeMetaWithParseBaseline(metaPath, {
            id,
            displayName: existingMeta?.displayName || existingMeta?.name || id,
            originalFilename: keepEntry.name,
            originalPath: existingMeta?.originalPath || '',
            fileName: existingMeta?.fileName,
            sourceUrl: existingMeta?.sourceUrl || null,
            sourceType: existingMeta?.sourceType || (existingMeta?.sourceUrl ? 'url' : 'upload'),
            createdAt: new Date().toISOString(),
            uploadedBy: existingMeta?.uploadedBy || 'user',
            fileSize: (await fs.stat(keepDocPath)).size
        }, dir);

        await keepReparseBackup(dir, backupDir);
        await regenerateNonLocalResumesIndex(`resume re-parsed (${id})`);

        sendEvent('done', JSON.stringify({
            success: true,
            resumeId: id,
            displayName: metadata.displayName,
            jobCount: jobs.length,
            skillCount: Object.keys(skills).length,
            metadata,
            consistencyFindings: consistency.findings
        }));
        res.end();
    } catch (e) {
        try { if (tailTimer) clearInterval(tailTimer); } catch {}
        try { await tailOnce(true); } catch {}
        reportError(e, '[ResumeReparseStream] Failed to reparse with stream', 'Sent SSE error event; previous derived files restored when backup existed');
        sendEvent('error', JSON.stringify({ message: e instanceof Error ? e.message : String(e) }));
        res.end();
    }
});

// GET /api/resumes/:id/reparse-history: dated snapshots taken before each successful reparse or restore.
app.get('/api/resumes/:id/reparse-history', async (req, res) => {
    const { id } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }
    const dir = path.join(PARSED_RESUMES_DIR, id);
    try {
        await fs.access(dir);
        const history = await listReparseHistory(dir);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ history });
    } catch (error) {
        sendRouteError(res, error, 'GET reparse-history', {
            notFoundMessage: RESUME_NOT_FOUND,
            message: error?.message || 'Failed to list resume backups',
            remedy: 'Responding 500; resume backups not listed',
        });
    }
});

// POST /api/resumes/:id/reparse-history/:backupId/restore: copy one snapshot back over derived files.
app.post('/api/resumes/:id/reparse-history/:backupId/restore', async (req, res) => {
    const { id, backupId } = req.params;
    if (!id || id === 'default') {
        return res.status(400).json({ error: 'Invalid resume id.' });
    }
    const dir = path.join(PARSED_RESUMES_DIR, id);
    try {
        await fs.access(dir);
        const restored = await restoreReparseHistoryEntry(dir, backupId);
        // Restored files go through the one write path (normalize + re-bake enriched-jobs.json).
        const consistency = await finalizeParsedResume(id, 'POST reparse-history restore');
        await regenerateNonLocalResumesIndex(`resume backup restored (${id} ${restored.id})`);
        res.json({ ok: true, id: restored.id, consistencyFindings: consistency.findings });
    } catch (error) {
        const status = error?.statusCode || (error?.code === 'ENOENT' ? 404 : 500);
        reportError(
            error,
            '[POST reparse-history restore] Failed to restore resume backup',
            status >= 500
                ? 'If a before-restore snapshot was written, restore that entry to return to the previous files'
                : 'Rejected the request; current resume files were left unchanged'
        );
        res.status(status).json({ error: error?.message || 'Failed to restore resume backup' });
    }
});

// GET /api/resumes: List all parsed resumes with metadata
app.get('/api/resumes', async (req, res) => {
    try {
        await fs.mkdir(PARSED_RESUMES_DIR, { recursive: true });
        const entries = await fs.readdir(PARSED_RESUMES_DIR, { withFileTypes: true });
        const resumeFolders = entries.filter(entry => entry.isDirectory());

        const resumes = [];

        for (const folder of resumeFolders) {
            const resumeId = folder.name;
            const dir = path.join(PARSED_RESUMES_DIR, resumeId);

            try {
                // Read meta.json - skip if it doesn't exist (not a valid parsed resume)
                let metadata = {};
                const metaPath = path.join(dir, 'meta.json');
                try {
                    const metaContent = await fs.readFile(metaPath, 'utf-8');
                    metadata = JSON.parse(metaContent);
                } catch (e) {
                    // meta.json doesn't exist - skip this folder (not a parsed resume)
                    continue;
                }

                // Get jobs and skills data to count items (flat layout, JSON format)
                const jobsPath = path.join(dir, 'jobs.json');
                const skillsPath = path.join(dir, 'skills.json');
                const categoriesPath = path.join(dir, 'categories.json');
                const { jobs, skills } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);

                // Get folder creation time
                const stats = await fs.stat(dir);

                // Skip hidden resumes (e.g., guide documents that aren't actual resumes)
                if (metadata.hidden) {
                    continue;
                }

                resumes.push({
                    id: resumeId,
                    displayName: metadata.displayName || resumeId,
                    createdAt: metadata.createdAt || stats.birthtime.toISOString(),
                    jobCount: jobs.length,
                    skillCount: Object.keys(skills).length,
                    metadata
                });
            } catch (error) {
                console.warn(`Failed to read resume ${resumeId}:`, error.message);
            }
        }

        // Sort by creation date (newest first)
        resumes.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        res.json(resumes);
    } catch (error) {
        sendRouteError(res, error, 'GET resumes', { message: 'Failed to list resumes.', remedy: 'Responding 500; resume list not built' });
    }
});

// Configure multer for file uploads
const upload = multer({
    dest: path.join(PROJECT_ROOT, 'uploads'),
    fileFilter: (req, file, cb) => {
        const isDocx = file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
                       file.originalname.endsWith('.docx');
        const isPdf = file.mimetype === 'application/pdf' || file.originalname.endsWith('.pdf');

        if (isDocx || isPdf) {
            cb(null, true);
        } else {
            cb(new Error('Only .docx and .pdf files are allowed'));
        }
    },
    limits: {
        fileSize: 10 * 1024 * 1024 // 10MB limit
    }
});

// POST /api/resumes/upload: Upload and parse a .docx or .pdf resume (file or URL)
app.post('/api/resumes/upload', upload.single('resume'), async (req, res) => {
    try {
        let uploadedFile = req.file;
        let originalFilename = null;
        let fileSize = 0;
        let tempFilePath = null;

        // Check if URL is provided instead of file
        if (!uploadedFile && req.body.resumeUrl) {
            const resumeUrl = req.body.resumeUrl;
            console.log(`🌐 Fetching resume from URL: ${resumeUrl}`);

            try {
                const response = await fetch(resumeUrl);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }

                // Extract filename from URL or Content-Disposition header
                const contentDisposition = response.headers.get('content-disposition');
                if (contentDisposition) {
                    const filenameMatch = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
                    if (filenameMatch) {
                        originalFilename = filenameMatch[1].replace(/['"]/g, '');
                    }
                }
                if (!originalFilename) {
                    originalFilename = path.basename(new URL(resumeUrl).pathname) || 'resume.pdf';
                }

                // Sanitize filename
                originalFilename = sanitizeFilename(originalFilename);

                // Ensure proper extension
                if (!originalFilename.endsWith('.docx') && !originalFilename.endsWith('.pdf')) {
                    // Try to detect from Content-Type
                    const contentType = response.headers.get('content-type');
                    if (contentType?.includes('pdf')) {
                        originalFilename += '.pdf';
                    } else {
                        originalFilename += '.docx';
                    }
                }

                // Create temp file
                const buffer = Buffer.from(await response.arrayBuffer());
                fileSize = buffer.length;
                tempFilePath = path.join(PARSED_RESUMES_DIR, `temp-${Date.now()}-${originalFilename}`);
                await fs.writeFile(tempFilePath, buffer);

                console.log(`✅ Downloaded resume: ${originalFilename} (${fileSize} bytes)`);

                // Create a file-like object for consistent handling
                uploadedFile = {
                    originalname: originalFilename,
                    path: tempFilePath,
                    size: fileSize
                };
            } catch (error) {
                return sendRouteError(res, error, 'ResumeUpload fetch URL', {
                    status: 400,
                    body: { error: 'Failed to fetch resume from URL', details: describeFetchError(error) },
                    remedy: 'Responding 400; nothing downloaded or parsed',
                });
            }
        }

        if (!uploadedFile) {
            return res.status(400).json({ error: 'No file uploaded or URL provided' });
        }

        const displayName = req.body.displayName || path.basename(uploadedFile.originalname, path.extname(uploadedFile.originalname));
        const resumeId = await generateUniqueResumeId(displayName);
        const outputDir = path.join(PARSED_RESUMES_DIR, resumeId);

        console.log(`📤 Processing resume: ${uploadedFile.originalname}`);
        console.log(`   Output directory: ${outputDir}`);

        // Create output directory
        await fs.mkdir(outputDir, { recursive: true });

        // Move/copy uploaded file to output directory
        const targetPath = path.join(outputDir, sanitizeFilename(uploadedFile.originalname));
        if (tempFilePath) {
            // URL fetch: move temp file
            await fs.rename(uploadedFile.path, targetPath);
        } else {
            // Regular upload: move uploaded file
            await fs.rename(uploadedFile.path, targetPath);
        }

        // Invoke resume-parser package (pip install -r requirements.txt). Module override via RESUME_PARSER_MODULE.
        const parserModule = process.env.RESUME_PARSER_MODULE || RESUME_PARSER_PYTHON_MODULE_UNSET_ENV;
        const resumeParserProjectPath = process.env.RESUME_PARSER_PROJECT_PATH
            ? path.resolve(PROJECT_ROOT, process.env.RESUME_PARSER_PROJECT_PATH)
            : path.resolve(PROJECT_ROOT, RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV);
        const defaultResumeParserPythonBin = path.join(resumeParserProjectPath, 'venv', 'bin', 'python3');
        const pythonBinCandidates = [
            defaultResumeParserPythonBin,
            'python3',
            'python3.11',
            'python',
        ].filter((value, idx, arr) => Boolean(value) && arr.indexOf(value) === idx);
        const cleanEnv = getParserSpawnEnv(process.env);

        async function runParserWithPythonBin(pythonBin) {
            console.log(`   Using parser: ${pythonBin} -m ${parserModule}`);

            const commandHeader = [
                '=== resume-parser ===',
                `Command: ${pythonBin} -m ${parserModule} "${targetPath}" -o "${outputDir}"`,
                `Cwd: ${resumeParserProjectPath}`,
                `Input: ${targetPath}`,
                `Output: ${outputDir}`,
                '-----------------------',
            ].join('\n');
            const pythonProcess = spawn(pythonBin, [
                '-u',
                '-m',
                parserModule,
                targetPath,
                '-o',
                outputDir
            ], {
                env: cleanEnv,
                cwd: resumeParserProjectPath,
            });
            trackResumeParserChild(pythonProcess, 'resume-parser');

            let stdout = '';
            let stderr = '';
            pythonProcess.stdout.on('data', (data) => {
                const t = data.toString();
                stdout += t;
                console.log(`[Parser stdout]: ${t.trim()}`);
            });
            pythonProcess.stderr.on('data', (data) => {
                stderr += data.toString();
                process.stderr.write(`[Parser stderr]: ${data.toString().trim()}\n`);
            });

            await new Promise((resolve, reject) => {
                pythonProcess.on('close', (code) => {
                    const combinedOutput = `${commandHeader}\n${stdout}${stderr}`;
                    if (code === 0) {
                        resolve(combinedOutput);
                        return;
                    }
                    const err = new Error(`Parser exited with code ${code}. Error: ${stderr}`);
                    err.parserOutput = combinedOutput;
                    reject(err);
                });

                pythonProcess.on('error', (error) => {
                    reject(new Error(`Failed to run parser with ${pythonBin}: ${error.message}`));
                });
            });
        }

        let parserRunError = null;
        let parserOutput = '';
        for (const pythonBin of pythonBinCandidates) {
            try {
                parserOutput = await runParserWithPythonBin(pythonBin);
                parserRunError = null;
                break;
            } catch (error) {
                parserRunError = error;
                parserOutput = error?.parserOutput || parserOutput;
                const details = String(error?.message || error);
                const isModuleNotFound = details.includes('ModuleNotFoundError') && details.includes('resume_parser');
                if (isModuleNotFound) {
                    reportError(error, `[ResumeUpload] Parser module missing with ${pythonBin}`, `Retrying parser with another Python binary (${pythonBinCandidates.join(', ')})`);
                    continue;
                }
                throw error;
            }
        }
        if (parserRunError) {
            throw parserRunError;
        }

        console.log(`✅ Resume parsed successfully: ${resumeId}`);

        // Read the parsed data to return in response (parser outputs jobs.json, skills.json, categories.json)
        const jobsPath = path.join(outputDir, 'jobs.json');
        const skillsPath = path.join(outputDir, 'skills.json');
        const categoriesPath = path.join(outputDir, 'categories.json');

        const { jobs, skills } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);
        // Normalize + bake through the one write path before stamping the parse baseline.
        const consistency = await finalizeParsedResume(resumeId, 'ResumeUpload');

        // Stamp meta last so derivedSnapshotHash matches clean parser output.
        const metaPath = path.join(outputDir, 'meta.json');
        const metadata = await writeMetaWithParseBaseline(metaPath, {
            id: resumeId,
            displayName: displayName,
            originalFilename: uploadedFile.originalname,
            sourceUrl: req.body.resumeUrl || null, // Original URL if fetched from web
            sourceType: req.body.resumeUrl ? 'url' : 'upload', // 'url' or 'upload'
            createdAt: new Date().toISOString(),
            uploadedBy: req.body.uploadedBy || 'user',
            fileSize: uploadedFile.size
        }, outputDir);

        await regenerateNonLocalResumesIndex(`resume created (${resumeId})`);

        res.json({
            success: true,
            resumeId: resumeId,
            displayName: displayName,
            jobCount: jobs.length,
            skillCount: Object.keys(skills).length,
            metadata: metadata,
            parserOutput,
            consistencyFindings: consistency.findings
        });

    } catch (error) {
        let cleanupNote = '';
        if (req.file && req.file.path) {
            try {
                await fs.unlink(req.file.path);
                cleanupNote = '; uploaded temp file removed';
            } catch (e) {
                if (e?.code !== 'ENOENT') {
                    reportError(e, '[ResumeUpload] Failed to remove uploaded temp file', `Leaving ${req.file.path} in place`);
                }
            }
        }

        sendRouteError(res, error, 'ResumeUpload', {
            remedy: `Responding 500${cleanupNote}`,
            body: {
                error: 'Failed to process resume upload',
                details: error.message,
                parserOutput: error?.parserOutput || ''
            },
        });
    }
});

// POST /api/resumes/upload-stream: stream resume-parser stdout/stderr line-by-line to client.
app.post('/api/resumes/upload-stream', upload.single('resume'), async (req, res) => {
    // SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let child = null;
    let outputFilePath = null;
    let tailTimer = null;
    let lastLen = 0;
    let remainder = '';

    const sendEvent = (eventType, payload) => {
        if (res.writableEnded) return;
        const safe = String(payload).replace(/\r/g, '');
        res.write(`event: ${eventType}\n`);
        res.write(`data: ${safe}\n\n`);
    };

    const sendOutputLine = (line) => {
        // Ensure no embedded newlines so SSE doesn't break.
        const cleaned = String(line).replace(/\r?\n/g, '');
        sendEvent('output', cleaned);
    };

    const sendStatus = (status) => sendEvent('status', status);

    const tailOnce = async (flushRemainder = false) => {
        if (!outputFilePath) return;
        const text = await fs.readFile(outputFilePath, 'utf-8').catch(() => '');
        if (text.length <= lastLen) return;
        const newText = text.slice(lastLen);
        lastLen = text.length;

        remainder += newText;
        const parts = remainder.split(/\r?\n/);
        remainder = parts.pop() || '';

        for (const line of parts) {
            if (line) sendOutputLine(line);
        }
        if (flushRemainder && remainder) {
            sendOutputLine(remainder);
            remainder = '';
        }
    };

    req.on('close', () => {
        try {
            if (child) child.kill('SIGTERM');
        } catch {
            /* ignore */
        }
    });

    try {
        sendStatus('Preparing resume upload...');

        let uploadedFile = req.file;
        let originalFilename = null;
        let fileSize = 0;
        let tempFilePath = null;

        // Check if URL is provided instead of file
        if (!uploadedFile && req.body.resumeUrl) {
            const resumeUrl = req.body.resumeUrl;
            sendStatus('Downloading resume...');

            const response = await fetch(resumeUrl);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            // Extract filename from Content-Disposition header when possible
            const contentDisposition = response.headers.get('content-disposition');
            if (contentDisposition) {
                const filenameMatch = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
                if (filenameMatch) originalFilename = filenameMatch[1].replace(/['"]/g, '');
            }
            if (!originalFilename) {
                originalFilename = path.basename(new URL(resumeUrl).pathname) || 'resume.pdf';
            }

            originalFilename = sanitizeFilename(originalFilename);
            if (!originalFilename.endsWith('.docx') && !originalFilename.endsWith('.pdf')) {
                const contentType = response.headers.get('content-type');
                originalFilename += contentType?.includes('pdf') ? '.pdf' : '.docx';
            }

            const buffer = Buffer.from(await response.arrayBuffer());
            fileSize = buffer.length;
            tempFilePath = path.join(PARSED_RESUMES_DIR, `temp-${Date.now()}-${originalFilename}`);
            await fs.writeFile(tempFilePath, buffer);

            uploadedFile = { originalname: originalFilename, path: tempFilePath, size: fileSize };
        }

        if (!uploadedFile) {
            throw new Error('No file uploaded or URL provided');
        }

        const displayName = req.body.displayName || path.basename(uploadedFile.originalname, path.extname(uploadedFile.originalname));
        const resumeId = await generateUniqueResumeId(displayName);
        const outputDir = path.join(PARSED_RESUMES_DIR, resumeId);
        await fs.mkdir(outputDir, { recursive: true });

        sendStatus(`Staging resume: ${uploadedFile.originalname}`);

        // Move uploaded file into outputDir
        const targetPath = path.join(outputDir, sanitizeFilename(uploadedFile.originalname));
        await fs.rename(uploadedFile.path, targetPath);

        // Invoke resume-parser (stream stdout/stderr to file)
        const parserModule = process.env.RESUME_PARSER_MODULE || RESUME_PARSER_PYTHON_MODULE_UNSET_ENV;
        const resumeParserProjectPath = process.env.RESUME_PARSER_PROJECT_PATH
            ? path.resolve(PROJECT_ROOT, process.env.RESUME_PARSER_PROJECT_PATH)
            : path.resolve(PROJECT_ROOT, RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV);
        const pythonBin = path.join(resumeParserProjectPath, 'venv', 'bin', 'python3');

        const cleanEnv = getParserSpawnEnv(process.env);

        const commandHeader = [
            '=== resume-parser ===',
            `Command: ${pythonBin} -m ${parserModule} "${targetPath}" -o "${outputDir}"`,
            `Cwd: ${resumeParserProjectPath}`,
            `Input: ${targetPath}`,
            `Output: ${outputDir}`,
            '-----------------------',
        ].join('\n');

        outputFilePath = path.join(outputDir, 'parser-output.log');
        const outStream = fsSync.createWriteStream(outputFilePath, { flags: 'w' });
        outStream.write(commandHeader + '\n');

        sendStatus('Processing resume...');

        child = spawn(pythonBin, ['-u', '-m', parserModule, targetPath, '-o', outputDir], {
            env: cleanEnv,
            cwd: resumeParserProjectPath,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        trackResumeParserChild(child, 'resume-parser-stream');

        // Write stdout/stderr to the same file (combined)
        child.stdout.pipe(outStream);
        child.stderr.pipe(outStream);

        tailTimer = setInterval(() => {
            tailOnce(false).catch(() => {});
        }, 160);

        await new Promise((resolve, reject) => {
            child.on('close', (code) => {
                resolve(code);
            });
            child.on('error', reject);
        });

        clearInterval(tailTimer);
        await tailOnce(true);
        outStream.end();

        // If parser wrote no json, treat as failure
        const jobsPath = path.join(outputDir, 'jobs.json');
        const skillsPath = path.join(outputDir, 'skills.json');
        const categoriesPath = path.join(outputDir, 'categories.json');
        const { jobs, skills } = await readAndNormalizeResumeData(jobsPath, skillsPath, categoriesPath);
        // Normalize + bake through the one write path.
        const consistency = await finalizeParsedResume(resumeId, 'ResumeUploadStream');

        const metadata = { id: resumeId, displayName, createdAt: new Date().toISOString() };
        sendEvent('done', JSON.stringify({
            success: true,
            resumeId,
            displayName,
            jobCount: jobs.length,
            skillCount: Object.keys(skills).length,
            metadata,
            consistencyFindings: consistency.findings,
        }));

        await regenerateNonLocalResumesIndex(`resume created via upload-stream (${resumeId})`);

        res.end();
    } catch (e) {
        try { if (tailTimer) clearInterval(tailTimer); } catch {}
        try { await tailOnce(true); } catch {}
        sendEvent('error', JSON.stringify({ message: describeFetchError(e) }));
        res.end();
    }
});

// Palette API, then developer diagnostics
app.use(paletteRoutes);
app.use(syncDiagnosticsRoutes);
app.use(syncLogsRoutes);

// --- Start the server with port finding ---
// --- Static File Serving ---
// Serve static content (including color palettes)
app.use('/static_content', express.static(path.resolve(PROJECT_ROOT, 'static_content')));

// ---------------------------------------------------------------------------
// GET /api/skills/:slug/info  — LLM-generated skill definition (cached)
// Requires ANTHROPIC_API_KEY in .env. Returns { slug, summary, cached }.
// ---------------------------------------------------------------------------
const skillInfoCache = new Map(); // in-memory; cleared on server restart
// A skills.json key is a slug ("rest-api") or the card's own name ("Zsh", "C++", "TCP/IP").
// No quotes or line breaks: the name goes into the prompt below.
const SKILL_KEY_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .+#&/_-]{0,79}$/u;
const SLUG_RE = /^[a-z0-9][a-z0-9\-._]*$/;

app.get('/api/skills/:slug/info', async (req, res) => {
    const { slug } = req.params;
    if (!slug || !SKILL_KEY_RE.test(slug)) {
        return res.status(400).json({ error: 'Invalid skill slug.' });
    }
    if (skillInfoCache.has(slug)) {
        return res.json({ slug, summary: skillInfoCache.get(slug), cached: true });
    }
    if (!getAnthropicApiKey()) {
        return res.status(503).json({ error: 'ANTHROPIC_API_KEY not configured on server.' });
    }
    try {
        const summary = await callAnthropicMessages({
            model: getSkillInfoModel(),
            maxTokens: 300,
            system: 'You are a concise technical reference. Answer in 2–4 sentences. No markdown, no bullet points, plain prose only.',
            user: `What is "${SLUG_RE.test(slug) ? slug.replace(/-/g, ' ') : slug}" in the context of software engineering and data engineering? Give a brief, plain-English definition suitable for a resume portfolio.`,
        });
        skillInfoCache.set(slug, summary);
        res.json({ slug, summary, cached: false });
    } catch (e) {
        sendRouteError(res, e, 'skill-info', { status: 502, remedy: 'Responding 502; nothing cached for this slug' });
    }
});

const MAX_PORT_RETRIES = 10; // Limit how many ports to try
const START_PORT = parseInt(process.env.EXPRESS_PORT, 10) || parseInt(process.env.PORT, 10) || 3001;

// Actual bound port (set in listen callback); used by route handlers for URLs
setBackendPort(START_PORT);

function startServer(port) {
    if (port >= START_PORT + MAX_PORT_RETRIES) {
        reportError(
            new Error(`Failed to bind server after trying ports ${START_PORT} to ${port - 1}`),
            '[server] No free port',
            'Exiting with code 1'
        );
        process.exit(1);
    }

    const server = app.listen(port, async () => {
        setBackendPort(port);
        // Success!
        console.log(`Server listening on http://localhost:${port}`);
        // Clean up any stale lock files from previous crashed processes
        await cleanStaleLock(STATE_FILE_PATH, 30000);

        // Initialize sync logs directory and index
        await initializeSyncLogsDirectory();
        console.log(`📝 Sync logs available at /sync-logs-dashboard`);
        console.log(`📝 Sync logs API at /api/sync-logs`);

        // Initialize event data directories
        await initializeEventDataDirectories();
        console.log(`🔬 Automated analysis available at /analysis-dashboard`);
        console.log(`📊 Event data API at /api/event-data`);
    });

    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.warn(`Port ${port} is already in use. Trying port ${port + 1}...`);
            server.close(() => {
                startServer(port + 1);
            });
        } else {
            reportError(err, '[server] Server failed to start', 'Exiting with code 1');
            process.exit(1);
        }
    });
}

// Local dev only. start-dev.mjs sets RESUME_FLYER_LOCAL_DEV=1. Without that flag
// this route refuses and does not run the checkout stop script.
app.post('/api/local-dev/quit', createLocalDevQuitHandler());

export { app };

// Start server only when this file is run as the main module (not when imported by tests)
const __filename = fileURLToPath(import.meta.url);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
    (async () => {
        try {
            // Fail-fast validation: resume-parser runtime must be present before we do any warmup.
            const resumeParserProjectPath = process.env.RESUME_PARSER_PROJECT_PATH
                ? path.resolve(PROJECT_ROOT, process.env.RESUME_PARSER_PROJECT_PATH)
                : path.resolve(PROJECT_ROOT, RESUME_PARSER_PROJECT_PATH_RELATIVE_UNSET_ENV);
            // Validate parsed resumes directory early so later endpoints don't fail unexpectedly.
            await fs.mkdir(PARSED_RESUMES_DIR, { recursive: true });

            await checkResumeParser(resumeParserProjectPath);
            checkPaletteCatalogConfig(process.env, path.join(PROJECT_ROOT, '.env'));

            // Internet timing issues: retry transient fetch failures.
            const maxAttempts = 3;
            const retryBaseMs = 800;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    await refreshPaletteCatalogCache();
                    break;
                } catch (e) {
                    if (!isTransientFetchError(e) || attempt === maxAttempts) throw e;

                    reportError(
                        e,
                        '[palette-catalog] S3 fetch transient failure',
                        `Retrying palette catalog fetch (attempt ${attempt + 1}/${maxAttempts}) in ${retryBaseMs * attempt}ms`
                    );

                    await new Promise((r) => setTimeout(r, retryBaseMs * attempt));
                }
            }
            const bundle = getCachedPaletteCatalogBundle();
            console.log(
                `[palette-catalog] Startup: catalog ready (${getLastPaletteCatalogSourceUrl()}) — ${bundle.palettes.length} palette(s)`
            );
        } catch (e) {
            reportError(
                e,
                '[ResumeFlyer] Startup fast-fail',
                e instanceof StartupError
                    ? e.remedy
                    : 'Check the network connection and that the S3 palette catalog can be reached, then start again.'
            );
            process.exit(1);
        }
        startServer(START_PORT);
    })();
}