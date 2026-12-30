// modules/api/resumeManagerApi.mjs
// API client for resume manager operations
import { reportError } from '@/modules/utils/errorReporting.mjs';
import { hasServer } from '@/modules/core/hasServer.mjs';
import { mergeJobsWithEducation, toJobsArray } from '@/modules/data/mergeEducationIntoJobs.mjs';
import { enrichJobsWithSkills } from '@/modules/data/enrichedJobs.mjs';

function getRuntimeBase() {
    const envBase = (import.meta?.env?.BASE_URL || '/');
    let base = envBase;

    // Runtime safeguard for GitHub Pages / other subpath hosting
    if (typeof window !== 'undefined') {
        const path = window.location.pathname || '/';
        const parts = path.split('/').filter(Boolean);
        // When envBase is '/', path.startsWith('/') is always true so we never override.
        // If path has a first segment (e.g. /resume-flyer/), use it as base so subpath hosting works.
        const useSubpath = parts.length > 0 && (envBase === '/' || !path.startsWith(envBase));
        if (useSubpath) {
            base = `/${parts[0]}/`;
        }
    }

    return base.endsWith('/') ? base : `${base}/`;
}

function basePathJoin(relPath) {
    const b = getRuntimeBase();
    const p = relPath.startsWith('/') ? relPath.slice(1) : relPath;
    return `${b}${p}`;
}

async function fetchJsonOrThrow(url, options = {}) {
    const response = await fetch(url, options);
    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${response.statusText}${body ? ` — ${body}` : ''}`);
    }
    return response.json();
}

/**
 * Error for a failed write, carrying the server's reason. A 422 consistency refusal
 * lists each finding's message so the user sees why nothing was written.
 * @param {Response} response
 * @returns {Promise<Error>}
 */
async function writeResponseError(response) {
    const body = typeof response.json === 'function' ? await response.json().catch(() => null) : null;
    const findings = Array.isArray(body?.findings)
        ? body.findings.map((f) => f?.message).filter(Boolean)
        : [];
    const reason = body?.error || `HTTP ${response.status}`;
    const err = new Error(findings.length ? `${reason}\n• ${findings.join('\n• ')}` : reason);
    err.status = response.status;
    err.findings = body?.findings ?? [];
    return err;
}

async function fetchStaticResumesIndex() {
    return fetchJsonOrThrow(basePathJoin('parsed_resumes/non-local-resumes.json'));
}

async function fetchStaticResumeData(resumeId) {
    const base = basePathJoin(`parsed_resumes/${encodeURIComponent(resumeId)}`);
    const [jobsRaw, skills, categories, education] = await Promise.all([
        fetchJsonOrThrow(`${base}/jobs.json`),
        fetchJsonOrThrow(`${base}/skills.json`).catch(() => ({})),
        fetchJsonOrThrow(`${base}/categories.json`).catch(() => ({})),
        fetch(`${base}/education.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    const merged = mergeJobsWithEducation(toJobsArray(jobsRaw), education);
    const jobs = enrichJobsWithSkills(merged, skills);
    return { jobs, skills, categories };
}

/**
 * Get list of all parsed resumes with metadata
 * @returns {Promise<Array>} Array of resume objects with metadata
 */
export async function listResumes() {
    if (hasServer()) {
        try {
            return await fetchJsonOrThrow(basePathJoin('api/resumes'));
        } catch (error) {
            const is404 = error?.message?.includes('404');
            if (!is404) {
                reportError(error, '[ResumeManagerAPI] Failed to list resumes', 'Falling back to static parsed_resumes index (if available)');
            }
            try {
                const idx = await fetchStaticResumesIndex();
                return Array.isArray(idx) ? idx : (idx?.resumes || []);
            } catch (staticError) {
                reportError(staticError, '[ResumeManagerAPI] Static resume index fallback failed');
                throw error;
            }
        }
    } else {
        try {
            const idx = await fetchStaticResumesIndex();
            return Array.isArray(idx) ? idx : (idx?.resumes || []);
        } catch (e) {
            reportError(e, '[ResumeManagerAPI] Static resume index failed');
            throw e;
        }
    }
}

/**
 * Delete a parsed resume by ID (removes the folder from parsed_resumes/)
 * @param {string} resumeId
 */
export async function deleteResume(resumeId) {
    if (hasServer()) {
        const response = await fetch(basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}`), { method: 'DELETE' });
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    } else {
        throw new Error('Delete is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
}

/**
 * Whether derived resume JSON has changed since the last successful parse/reparse.
 * Used to warn before Reparse overwrites local edits.
 * @param {string} resumeId
 * @returns {Promise<{ hasLocalChanges: boolean, reason?: string }>}
 */
export async function getResumeHasLocalChanges(resumeId) {
    if (hasServer()) {
        if (!resumeId) throw new Error('No resume id provided');
        return fetchJsonOrThrow(
            basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/has-local-changes`)
        );
    }
    // Static host: cannot reparse; treat as no local-change gate.
    return { hasLocalChanges: false, reason: 'static-host' };
}

/**
 * Totally re-parse an existing resume folder.
 * Server will delete all derived files in the folder except the original .docx/.pdf document,
 * then re-run resume-parser into the same folder.
 * @param {string} resumeId
 */
export async function reparseResume(resumeId) {
    if (hasServer()) {
        if (!resumeId) throw new Error('No resume id provided');
        const response = await fetch(basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/reparse`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
        });
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    } else {
        throw new Error('Reparse is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
}

/**
 * Reparse an existing resume folder with SSE output streaming.
 * @param {string} resumeId
 * @param {{ onOutput?: (line:string)=>void, onStatus?: (status:string)=>void, signal?: AbortSignal }} [opts]
 * @returns {Promise<Object>} Result payload from server
 */
export async function reparseResumeWithParserStream(resumeId, opts = {}) {
    if (!hasServer()) {
        throw new Error('Reparse is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
    if (!resumeId) throw new Error('No resume id provided');

    const { onOutput, onStatus, signal } = opts || {};
    const url = basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/reparse-stream`);

    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        signal
    });

    if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`Reparse stream failed: HTTP ${resp.status} ${resp.statusText}${body ? ` — ${body}` : ''}`);
    }
    if (!resp.body) throw new Error('Reparse stream has no body');

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    function dispatchEvent(eventType, dataStr) {
        if (eventType === 'output') {
            if (typeof onOutput === 'function') onOutput(dataStr);
            return;
        }
        if (eventType === 'status') {
            if (typeof onStatus === 'function') onStatus(dataStr);
            return;
        }
        if (eventType === 'done') {
            return { type: 'done', payload: JSON.parse(dataStr) };
        }
        if (eventType === 'error') {
            return { type: 'error', payload: JSON.parse(dataStr) };
        }
        return null;
    }

    return new Promise(async (resolve, reject) => {
        let doneResolved = false;

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let idx;
            while ((idx = buffer.indexOf('\n\n')) !== -1) {
                const rawEvent = buffer.slice(0, idx);
                buffer = buffer.slice(idx + 2);
                const lines = rawEvent.split('\n');

                let eventType = 'message';
                const dataLines = [];
                for (const line of lines) {
                    const trimmed = line.trimEnd();
                    if (!trimmed) continue;
                    if (trimmed.startsWith('event:')) {
                        eventType = trimmed.slice('event:'.length).trim();
                    } else if (trimmed.startsWith('data:')) {
                        dataLines.push(trimmed.slice('data:'.length).trimStart());
                    }
                }

                const dataStr = dataLines.join('\n');
                const result = dispatchEvent(eventType, dataStr);
                if (!result) continue;

                if (result.type === 'done' && !doneResolved) {
                    doneResolved = true;
                    resolve(result.payload);
                    try { reader.cancel(); } catch {}
                    return;
                }
                if (result.type === 'error' && !doneResolved) {
                    doneResolved = true;
                    reject(new Error(result.payload?.message || 'Parser stream error'));
                    try { reader.cancel(); } catch {}
                    return;
                }
            }
        }

        if (!doneResolved) {
            reject(new Error('Reparse stream ended unexpectedly without done event'));
        }
    });
}

/**
 * Dated snapshots saved before each successful reparse (newest first).
 * @param {string} resumeId
 * @returns {Promise<Array<{ id: string, createdAt: string, reason: string }>>}
 */
export async function listReparseHistory(resumeId) {
    if (!hasServer()) {
        throw new Error('Restore is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
    if (!resumeId) throw new Error('No resume id provided');
    const body = await fetchJsonOrThrow(
        basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/reparse-history`)
    );
    if (!body || !Array.isArray(body.history)) {
        throw new Error('Backup history response was missing a history list.');
    }
    return body.history;
}

/**
 * Copy one dated backup over the current derived files.
 * The server archives the current files first.
 * @param {string} resumeId
 * @param {string} backupId
 */
export async function restoreReparseHistory(resumeId, backupId) {
    if (!hasServer()) {
        throw new Error('Restore is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
    if (!resumeId) throw new Error('No resume id provided');
    if (!backupId) throw new Error('No backup id provided');
    return fetchJsonOrThrow(
        basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/reparse-history/${encodeURIComponent(backupId)}/restore`),
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
        }
    );
}

/**
 * Upload a resume file or fetch from URL for parsing
 * @param {File|string} fileOrUrl - The resume file to upload OR a URL string
 * @param {string} displayName - Optional display name for the resume
 * @param {Function} onProgress - Optional callback for upload progress (0-100)
 * @returns {Promise<Object>} Resume metadata and parsing results
 */
export async function uploadResume(fileOrUrl, displayName = null, onProgress = null) {
    if (hasServer()) {
        try {
            if (!fileOrUrl) {
                throw new Error('No file or URL provided');
            }

            const formData = new FormData();

            // Check if it's a URL string or a File object
            if (typeof fileOrUrl === 'string') {
                // URL provided
                if (!fileOrUrl.startsWith('http://') && !fileOrUrl.startsWith('https://')) {
                    throw new Error('Invalid URL: must start with http:// or https://');
                }
                formData.append('resumeUrl', fileOrUrl);
            } else {
                // File provided
                const isDocx = fileOrUrl.name.endsWith('.docx');
                const isPdf = fileOrUrl.name.endsWith('.pdf');
                if (!isDocx && !isPdf) {
                    throw new Error('Only .docx and .pdf files are supported');
                }
                formData.append('resume', fileOrUrl);
            }

            if (displayName) {
                formData.append('displayName', displayName);
            }

            // Create XMLHttpRequest for progress tracking
            return new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest();

                // Track upload progress
                if (onProgress) {
                    xhr.upload.addEventListener('progress', (event) => {
                        if (event.lengthComputable) {
                            const percentComplete = Math.round((event.loaded / event.total) * 100);
                            onProgress(percentComplete);
                        }
                    });
                }

                // Handle completion
                xhr.addEventListener('load', () => {
                    if (xhr.status >= 200 && xhr.status < 300) {
                        try {
                            const result = JSON.parse(xhr.responseText);
                            resolve(result);
                        } catch (error) {
                            reject(new Error('Failed to parse server response'));
                        }
                    } else {
                        try {
                            const error = JSON.parse(xhr.responseText);
                            // Combine error and details for better debugging
                            let errorMessage = error.error || `Upload failed with status ${xhr.status}`;
                            if (error.details) {
                                errorMessage += `\n\nDetails: ${error.details}`;
                            }
                            const err = new Error(errorMessage);
                            err.parserOutput = error?.parserOutput || '';
                            reject(err);
                        } catch (e) {
                            const err = new Error(`Upload failed with status ${xhr.status}`);
                            err.parserOutput = '';
                            reject(err);
                        }
                    }
                });

                // Handle errors
                xhr.addEventListener('error', () => {
                    reject(new Error('Network error during upload'));
                });

                xhr.addEventListener('abort', () => {
                    reject(new Error('Upload aborted'));
                });

                // Send request
                xhr.open('POST', basePathJoin('api/resumes/upload'));
                xhr.send(formData);
            });

        } catch (error) {
            console.error('[ResumeManagerAPI] Failed to upload resume:', error);
            throw error;
        }
    } else {
        throw new Error('Upload is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }
}

/**
 * Upload a resume and stream resume-parser stdout/stderr line-by-line over the same HTTP response.
 * @param {File|string} fileOrUrl
 * @param {string|null} displayName
 * @param {{ onOutput?: (line:string)=>void, onStatus?: (status:string)=>void, signal?: AbortSignal }} [opts]
 * @returns {Promise<Object>} Result payload from server (includes `id` for UI selection).
 */
export async function uploadResumeWithParserStream(fileOrUrl, displayName = null, opts = {}) {
    if (!hasServer()) {
        throw new Error('Upload is not available on static hosting (e.g. GitHub Pages). Run the app with a backend.');
    }

    const { onOutput, onStatus, signal } = opts || {};

    if (!fileOrUrl) throw new Error('No file or URL provided');

    const formData = new FormData();
    if (typeof fileOrUrl === 'string') {
        if (!fileOrUrl.startsWith('http://') && !fileOrUrl.startsWith('https://')) {
            throw new Error('Invalid URL: must start with http:// or https://');
        }
        formData.append('resumeUrl', fileOrUrl);
    } else {
        const isDocx = fileOrUrl.name.endsWith('.docx');
        const isPdf = fileOrUrl.name.endsWith('.pdf');
        if (!isDocx && !isPdf) {
            throw new Error('Only .docx and .pdf files are supported');
        }
        formData.append('resume', fileOrUrl);
    }
    if (displayName) formData.append('displayName', displayName);

    const url = basePathJoin('api/resumes/upload-stream');
    const resp = await fetch(url, {
        method: 'POST',
        body: formData,
        signal
    });

    if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`Upload stream failed: HTTP ${resp.status} ${resp.statusText}${body ? ` — ${body}` : ''}`);
    }

    if (!resp.body) {
        throw new Error('Upload stream has no body');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    function dispatchEvent(eventType, dataStr) {
        if (eventType === 'output') {
            if (typeof onOutput === 'function') onOutput(dataStr);
            return;
        }
        if (eventType === 'status') {
            if (typeof onStatus === 'function') onStatus(dataStr);
            return;
        }
        if (eventType === 'done') {
            return { type: 'done', payload: JSON.parse(dataStr) };
        }
        if (eventType === 'error') {
            return { type: 'error', payload: JSON.parse(dataStr) };
        }
        // ignore unknown
        return null;
    }

    return new Promise(async (resolve, reject) => {
        let doneResolved = false;

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            // SSE events are separated by blank line: \n\n
            let idx;
            while ((idx = buffer.indexOf('\n\n')) !== -1) {
                const rawEvent = buffer.slice(0, idx);
                buffer = buffer.slice(idx + 2);
                const lines = rawEvent.split('\n');

                let eventType = 'message';
                const dataLines = [];
                for (const line of lines) {
                    const trimmed = line.trimEnd();
                    if (!trimmed) continue;
                    if (trimmed.startsWith('event:')) {
                        eventType = trimmed.slice('event:'.length).trim();
                    } else if (trimmed.startsWith('data:')) {
                        dataLines.push(trimmed.slice('data:'.length).trimStart());
                    }
                }

                const dataStr = dataLines.join('\n');
                const result = dispatchEvent(eventType, dataStr);
                if (!result) continue;

                if (result.type === 'done' && !doneResolved) {
                    doneResolved = true;
                    resolve(result.payload);
                    try { reader.cancel(); } catch {}
                    return;
                }
                if (result.type === 'error' && !doneResolved) {
                    doneResolved = true;
                    reject(new Error(result.payload?.message || 'Parser stream error'));
                    try { reader.cancel(); } catch {}
                    return;
                }
            }
        }

        if (!doneResolved) {
            reject(new Error('Upload stream ended unexpectedly without done event'));
        }
    });
}

/**
 * Update skillIDs for a single job, syncing skills.json jobIDs on the server.
 * @param {string} resumeId
 * @param {number} jobIndex
 * @param {string[]} skillIDs
 * @param {string[]} [newSkills] - Skill names to create on the resume if they don't exist
 */
export async function updateJobSkills(resumeId, jobIndex, skillIDs, newSkills = []) {
    if (hasServer()) {
        const body = { skillIDs };
        if (newSkills.length) body.newSkills = newSkills;
        const response = await fetch(
            basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/jobs/${jobIndex}/skills`),
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        );
        if (!response.ok) throw await writeResponseError(response);
        return response.json();
    } else {
        throw new Error('Save is not available on static hosting (e.g. GitHub Pages). Run the app with a backend to persist changes.');
    }
}

/**
 * A job's evidence in jobs_skills_map.yaml. { available: false } on static hosting and for
 * résumés that are not generated from that file.
 * @returns {Promise<{ available: boolean, jobName?: string, shared?: boolean, rows?: Array<{ row: string, text: string }> }>}
 */
export async function getJobEvidence(resumeId, jobIndex) {
    if (!hasServer()) return { available: false };
    const response = await fetch(basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/jobs/${jobIndex}/evidence`), { cache: 'no-store' });
    if (!response.ok) throw await writeResponseError(response);
    return response.json();
}

/** Save one evidence text; `previous` is the text the edit started from. Resolves like getJobEvidence. */
export async function saveJobEvidence(resumeId, jobIndex, { row, text, previous }) {
    const response = await fetch(
        basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/jobs/${jobIndex}/evidence`),
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row, text, previous }) }
    );
    if (!response.ok) throw await writeResponseError(response);
    return response.json();
}

/**
 * Update skillIDs for one education entry (education.json), syncing skills.json jobIDs using merged job index.
 * @param {string} resumeId
 * @param {string} educationKey - key in education.json
 * @param {string[]} skillIDs
 * @param {string[]} [newSkills] - Skill names to create on the resume if they don't exist
 */
export async function updateEducationJobSkills(resumeId, educationKey, skillIDs, newSkills = []) {
    if (hasServer()) {
        const body = { skillIDs };
        if (newSkills.length) body.newSkills = newSkills;
        const response = await fetch(
            basePathJoin(
                `api/resumes/${encodeURIComponent(resumeId)}/education/${encodeURIComponent(educationKey)}/skills`
            ),
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        );
        if (!response.ok) throw await writeResponseError(response);
        return response.json();
    } else {
        throw new Error('Save is not available on static hosting (e.g. GitHub Pages). Run the app with a backend to persist changes.');
    }
}

/**
 * Rename an existing skill for a resume (updates skills and all job skillIDs).
 * @param {string} resumeId
 * @param {string} oldKey - Current skill id/name (key in skills map)
 * @param {string} newName - New name (will become the new key)
 */
export async function renameSkill(resumeId, oldKey, newName) {
    if (hasServer()) {
        const response = await fetch(
            basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/skills/rename`),
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oldKey, newName }) }
        );
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    } else {
        throw new Error('Save is not available on static hosting (e.g. GitHub Pages). Run the app with a backend to persist changes.');
    }
}

/**
 * Set or clear a skill's custom info URL (used by the skill-info modal source link).
 * @param {string} resumeId
 * @param {string} key - Skill id/name (key in skills map)
 * @param {string} url - Absolute http(s) URL, or empty string to clear
 */
export async function updateSkillUrl(resumeId, key, url) {
    const { publishSkillUrl } = await import('@/modules/utils/skillUrlSync.mjs');
    const published = await publishSkillUrl(key, url);
    if (hasServer() && resumeId && resumeId !== 'default') {
        try {
            const response = await fetch(
                basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/skills/url`),
                { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, url }) }
            );
            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw new Error(err.error || `HTTP ${response.status}`);
            }
            const body = await response.json();
            return { ...body, synced: published.synced };
        } catch (error) {
            reportError(
                error,
                `[ResumeManagerAPI] Failed to write skill URL into skills.json for ${resumeId}`,
                'Shared skill URL catalog already saved this change'
            );
            return published;
        }
    }
    return published;
}

/**
 * Delete one skill from a resume, including job links, education links, category links, and [bracket] mentions.
 * @param {string} resumeId
 * @param {string} key - Skill id or display name
 */
export async function deleteSkill(resumeId, key) {
    if (hasServer()) {
        const response = await fetch(
            basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/skills/remove`),
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }
        );
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    } else {
        throw new Error('Save is not available on static hosting (e.g. GitHub Pages). Run the app with a backend to persist changes.');
    }
}

/**
 * Merge one skill into another (replace fromKey with toKey everywhere, remove fromKey). Normalizes to a single skillID.
 * @param {string} resumeId
 * @param {string} fromKey - Skill to merge away (e.g. "JS")
 * @param {string} toKey - Skill to keep (e.g. "JavaScript")
 */
export async function mergeSkill(resumeId, fromKey, toKey) {
    if (hasServer()) {
        const response = await fetch(
            basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/skills/merge`),
            { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fromKey, toKey }) }
        );
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        return response.json();
    } else {
        throw new Error('Save is not available on static hosting (e.g. GitHub Pages). Run the app with a backend to persist changes.');
    }
}

/**
 * Get other-sections data (contact, title, summary, certifications, etc.) for a resume
 * @param {string} resumeId
 * @returns {Promise<Object>}
 */
export async function getResumeOtherSections(resumeId) {
    if (hasServer()) {
        try {
            return await fetchJsonOrThrow(basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/other-sections`));
        } catch (error) {
            reportError(error, `[ResumeManagerAPI] Failed to get other-sections for ${resumeId}`, 'Falling back to static parsed_resumes other-sections.json (if available)');
            const base = basePathJoin(`parsed_resumes/${encodeURIComponent(resumeId)}`);
            return fetchJsonOrThrow(`${base}/other-sections.json`).catch(() => ({}));
        }
    } else {
        const base = basePathJoin(`parsed_resumes/${encodeURIComponent(resumeId)}`);
        return fetchJsonOrThrow(`${base}/other-sections.json`).catch(() => ({}));
    }
}

/**
 * Get education data for a resume
 * @param {string} resumeId
 * @returns {Promise<Object>}
 */
export async function getResumeEducation(resumeId) {
    if (hasServer()) {
        try {
            return await fetchJsonOrThrow(basePathJoin(`api/resumes/${encodeURIComponent(resumeId)}/education`));
        } catch (error) {
            reportError(error, `[ResumeManagerAPI] Failed to get education for ${resumeId}`, 'Falling back to static parsed_resumes education.json (if available)');
            const base = basePathJoin(`parsed_resumes/${encodeURIComponent(resumeId)}`);
            return fetchJsonOrThrow(`${base}/education.json`).catch(() => ({}));
        }
    } else {
        const base = basePathJoin(`parsed_resumes/${encodeURIComponent(resumeId)}`);
        return fetchJsonOrThrow(`${base}/education.json`).catch(() => ({}));
    }
}

/**
 * Get resume data (jobs, skills, categories) for a specific resume
 * @param {string} resumeId - The resume ID (e.g., 'resume-1' or 'default')
 * @returns {Promise<Object>} Resume data with jobs, skills, and categories
 */
export async function getResumeData(resumeId) {
    if (hasServer()) {
        try {
            const endpoint = resumeId === 'default'
                ? basePathJoin('api/resumes/default/data')
                : basePathJoin(`api/resumes/${resumeId}/data`);
            const [data, education] = await Promise.all([
                fetchJsonOrThrow(endpoint),
                getResumeEducation(resumeId).catch(() => ({})),
            ]);
            const merged = mergeJobsWithEducation(toJobsArray(data.jobs), education);
            const jobs = enrichJobsWithSkills(merged, data.skills ?? {});
            return { ...data, jobs, skills: data.skills ?? {}, categories: data.categories ?? {} };
        } catch (error) {
            reportError(error, `[ResumeManagerAPI] Failed to get resume data for ${resumeId}`, 'Falling back to static parsed_resumes data files (if available)');
            if (!resumeId || resumeId === 'default') throw error;
            return fetchStaticResumeData(resumeId);
        }
    } else {
        if (resumeId && resumeId !== 'default') {
            return fetchStaticResumeData(resumeId);
        }
        throw new Error('Default resume is not available on static hosting.');
    }
}
