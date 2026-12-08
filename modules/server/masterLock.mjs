/**
 * Lock for a résumé that scripts/sync-from-master.mjs keeps in step with a master résumé.
 *
 * The sync owns each job's employer, role, dates, description and outline index, and the
 * list of jobs itself: it rewrites them from the master on every run. An in-app edit to
 * any of them would be silently undone, so the editing routes refuse it (423) and say
 * where the change belongs. Everything else stays editable: skill links that exist only
 * here, skill URLs, categories, project links, education, other sections and meta.
 *
 * A résumé is locked when its meta.json carries `masterSync` (written by the sync) and
 * config/master-sync.json does not set `lockEditing` to false.
 */
import fs from 'fs/promises';
import { normalizeParserJobs } from '../data/parsedResumeAdapter.mjs';
import { loadResume } from './resumeStore.mjs';

/** Job fields the sync writes from the master, with the words used for them in messages. */
export const MASTER_OWNED_JOB_FIELDS = Object.freeze({
  employer: 'employer',
  role: 'role',
  start: 'start date',
  end: 'end date',
  Description: 'description',
  outlineIndex: 'outline index',
});
const DATE_FIELDS = new Set(['start', 'end']);

export const MASTER_LOCKED_CODE = 'MASTER_LOCKED';

export class MasterLockedError extends Error {
  /**
   * @param {string} id
   * @param {string[]} changes what the refused edit would have changed
   * @param {string} [hint] where to make the change instead
   */
  constructor(id, changes, hint = '') {
    const where = hint ? ` ${hint}` : '';
    super(`Resume "${id}" is generated from the master résumé, so this is read-only here: ${changes.join('; ')}.${where}`);
    this.name = 'MasterLockedError';
    this.code = MASTER_LOCKED_CODE;
    this.statusCode = 423;
    this.resumeId = id;
    this.changes = changes;
  }
}

/** True when the sync has written this résumé at least once. */
export function isMasterSynced(meta) {
  return typeof meta?.masterSync?.syncedAt === 'string' && meta.masterSync.syncedAt !== '';
}

/**
 * Lock settings from config/master-sync.json. A missing file means the defaults.
 * @param {string} configPath
 * @returns {Promise<{ enabled: boolean, hint: string }>}
 */
export async function readMasterLockSettings(configPath) {
  let text;
  try {
    text = await fs.readFile(configPath, 'utf-8');
  } catch (error) {
    if (error.code === 'ENOENT') return { enabled: true, hint: '' };
    throw error;
  }
  const config = JSON.parse(text);
  return {
    enabled: config?.lockEditing !== false,
    hint: typeof config?.editHint === 'string' ? config.editHint.trim() : '',
  };
}

/**
 * What the editor needs to know about one résumé.
 * @returns {{ locked: boolean, hint: string, syncedAt: string | null, fields: string[] }}
 */
export function masterLockState(meta, settings) {
  const synced = isMasterSynced(meta);
  return {
    locked: synced && settings.enabled,
    hint: settings.hint,
    syncedAt: synced ? meta.masterSync.syncedAt : null,
    fields: Object.keys(MASTER_OWNED_JOB_FIELDS),
  };
}

const text = (value) => String(value ?? '').trim();

/** 'MM/YYYY', 'YYYY-MM', 'YYYY-MM-DD' or 'YYYY' → a comparable month; blank and "present" forms → 'present'. */
function monthOf(value) {
  const raw = text(value);
  if (!raw || /^(current_date|current|present)$/i.test(raw)) return 'present';
  let match = raw.match(/^(\d{1,2})\/(\d{4})$/);
  if (match) return `${match[2]}-${match[1].padStart(2, '0')}`;
  match = raw.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}`;
  return raw;
}

function sameValue(field, a, b) {
  if (!DATE_FIELDS.has(field)) return text(a) === text(b);
  // The editor writes dates back as YYYY-MM; the master's MM/YYYY for the same month is no change.
  return text(a) === text(b) || (text(a) !== '' && text(b) !== '' && monthOf(a) === monthOf(b));
}

/**
 * Differences in master-owned job data between the stored résumé and an edit.
 * @returns {string[]} one line per difference; empty when the edit leaves them alone
 */
export function masterOwnedChanges(storedJobs, editedJobs) {
  const before = normalizeParserJobs(storedJobs);
  const after = normalizeParserJobs(editedJobs);
  if (before.length !== after.length) {
    return [`jobs cannot be added or removed (${before.length} → ${after.length})`];
  }
  const changes = [];
  before.forEach((job, index) => {
    const changed = Object.keys(MASTER_OWNED_JOB_FIELDS).filter((field) => !sameValue(field, job?.[field], after[index]?.[field]));
    if (changed.length) {
      const name = text(job?.employer) || `job ${index}`;
      changes.push(`${name}: ${changed.map((field) => MASTER_OWNED_JOB_FIELDS[field]).join(', ')}`);
    }
  });
  return changes;
}

/**
 * Put the stored master-owned values back on an edit that left them alone, so a date the
 * editor re-wrote in its own format ("2017-02" for "02/2017") is stored as the master has it.
 */
function keepStoredMasterFields(storedJobs, editedJobs) {
  const before = normalizeParserJobs(storedJobs);
  const lookup = Array.isArray(editedJobs) ? (index) => editedJobs[index] : (index) => editedJobs?.[before[index].jobID];
  before.forEach((job, index) => {
    const target = lookup(index);
    if (!target || typeof target !== 'object') return;
    for (const field of Object.keys(MASTER_OWNED_JOB_FIELDS)) {
      if (job[field] === undefined) delete target[field];
      else target[field] = job[field];
    }
  });
}

/**
 * Guard for the editing routes: throws MasterLockedError when `data` would change what the
 * sync owns. Compares against the résumé on disk, so it holds whatever the route did.
 * @param {{ parsedDir: string, id: string, data: { jobs: unknown }, settings: { enabled: boolean, hint: string } }} args
 */
export async function assertMasterLockAllows({ parsedDir, id, data, settings }) {
  if (!settings.enabled) return;
  const stored = await loadResume(parsedDir, id);
  if (!isMasterSynced(stored.meta)) return;
  const changes = masterOwnedChanges(stored.jobs, data.jobs);
  if (changes.length) throw new MasterLockedError(id, changes, settings.hint);
  keepStoredMasterFields(stored.jobs, data.jobs);
}

/**
 * Guard for routes that replace the whole résumé (re-parse): throws when it is locked.
 * @param {{ meta: object, id: string, settings: { enabled: boolean, hint: string }, action: string }} args
 */
export function assertNotMasterLocked({ meta, id, settings, action }) {
  if (masterLockState(meta, settings).locked) throw new MasterLockedError(id, [action], settings.hint);
}
