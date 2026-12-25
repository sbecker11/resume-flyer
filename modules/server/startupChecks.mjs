/**
 * Checks server.mjs makes before it starts listening. Each failure is a StartupError whose
 * `remedy` says what to do about that failure in particular.
 */
import fs from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';
import { resolvePaletteCatalogS3UrlFromRecord } from '../utils/paletteCatalogS3Url.mjs';
import { UNLOCK_ENV_REMEDY, isGitCryptLocked } from './gitCrypt.mjs';

const IMPORT_TIMEOUT_MS = 10_000;

export class StartupError extends Error {
    constructor(message, remedy, options) {
        super(message, options);
        this.name = 'StartupError';
        this.remedy = remedy;
    }
}

async function exists(target) {
    try {
        await fs.access(target);
        return true;
    } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
        throw err;
    }
}

function importResumeParser(pythonBin, cwd, timeoutMs) {
    return new Promise((resolve, reject) => {
        const child = spawn(pythonBin, ['-c', 'import resume_parser'], {
            stdio: ['ignore', 'ignore', 'pipe'],
            env: process.env,
            cwd,
        });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        const timer = setTimeout(() => {
            child.kill('SIGTERM');
            reject(new Error('timed out'));
        }, timeoutMs);
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else reject(new Error(`exit code ${code}: ${stderr.trim()}`));
        });
        child.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

/** The resume-parser checkout, its venv, and the installed package must all be there. */
export async function checkResumeParser(projectPath, { timeoutMs = IMPORT_TIMEOUT_MS } = {}) {
    if (!(await exists(projectPath))) {
        throw new StartupError(
            `resume-parser folder not found: ${projectPath}`,
            'Clone it there (git clone git@github.com:sbecker11/resume-parser.git), or set RESUME_PARSER_PROJECT_PATH in .env to where it is.'
        );
    }
    const pythonBin = path.join(projectPath, 'venv', 'bin', 'python3');
    if (!(await exists(pythonBin))) {
        throw new StartupError(
            `resume-parser has no Python venv: ${pythonBin} not found`,
            `Create it: cd "${projectPath}" && python3 -m venv venv && venv/bin/pip install -e ".[dev]"`
        );
    }
    try {
        await importResumeParser(pythonBin, projectPath, timeoutMs);
    } catch (err) {
        throw new StartupError(
            `\`import resume_parser\` failed with ${pythonBin}: ${err.message}`,
            `Install the package in that venv: cd "${projectPath}" && venv/bin/pip install -e .`,
            { cause: err }
        );
    }
}

/** The palette catalog needs an S3 URL from the environment. A locked .env supplies none. */
export function checkPaletteCatalogConfig(env, envFile) {
    if (resolvePaletteCatalogS3UrlFromRecord(env)) return;
    throw new StartupError(
        'S3 palette catalog URL not configured',
        isGitCryptLocked(envFile)
            ? `.env is still encrypted, so none of its values were read. ${UNLOCK_ENV_REMEDY}`
            : 'Set S3_COLOR_PALETTES_JSON_URL in .env, or S3_IMAGES_BUCKET + AWS_REGION (or S3_REGION) + S3_PALETTES_JSONL_KEY. See .env.example.'
    );
}
