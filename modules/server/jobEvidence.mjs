/**
 * Reads and writes the `evidence` of a job in jobs_skills_map.yaml. workspace-spexture takes
 * a copy of that file and makes the master résumé and the evidence catalog from it. Evidence
 * says what was done on a job and with which tools; it is not printed in any résumé.
 *
 * In the file a job's evidence is one text, or, when the catalog has several rows for the
 * job (or a row under another name), a map of row name → text.
 *
 * A write replaces only that text. The rest of the file, comments included, stays byte for
 * byte: the new file is parsed again and must equal the old one apart from this evidence.
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument } from 'yaml';
import { withFileLock } from '../utils/atomicFileUtils.mjs';

export const MAX_EVIDENCE_LENGTH = 8000;
const WRAP_COLUMN = 78;

export class JobEvidenceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'JobEvidenceError';
    this.statusCode = status;
  }
}

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const nameOf = (job) => String(job.heading ?? job.display ?? job.key).replace(/ \(portfolio\)$/, '');

/** Settings from config/master-sync.json: which résumé, and where jobs_skills_map.yaml is. null when not set up. */
export async function readJobsMapSettings(configPath, projectRoot) {
  let config;
  try {
    config = JSON.parse(await fs.readFile(configPath, 'utf-8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!config?.resumeId || !config?.jobsMapPath) return null;
  const file = String(config.jobsMapPath).replace(/^~(?=\/)/, os.homedir());
  return { resumeId: config.resumeId, filePath: path.resolve(projectRoot, file) };
}

function parse(text) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new JobEvidenceError(500, `jobs_skills_map.yaml cannot be read: ${doc.errors[0].message}`);
  const jobs = doc.toJS()?.jobs;
  if (!Array.isArray(jobs)) throw new JobEvidenceError(500, 'jobs_skills_map.yaml has no jobs list');
  return { doc, jobs };
}

/**
 * The map's job for a résumé employer: the job of that name, or the one that lists it as a
 * bullet (Sierra Vista's clients share Sierra Vista's evidence). -1 when there is none.
 */
export function findJobIndex(jobs, employer) {
  const name = oneLine(employer);
  if (!name) return -1;
  const own = jobs.findIndex((job) => nameOf(job) === name);
  if (own >= 0) return own;
  return jobs.findIndex((job) => (job.bullets ?? []).some((bullet) => oneLine(bullet).startsWith(`${name} (`)));
}

function describe(job, employer) {
  const { evidence } = job;
  const rows = evidence && typeof evidence === 'object'
    ? Object.entries(evidence).map(([row, text]) => ({ row, text: oneLine(text) }))
    : [{ row: '', text: oneLine(evidence) }];
  const name = nameOf(job);
  return { jobName: name, shared: name !== oneLine(employer), rows };
}

/** @returns {Promise<{ jobName: string, shared: boolean, rows: Array<{ row: string, text: string }> } | null>} */
export async function readJobEvidence(filePath, employer) {
  const { jobs } = parse(await fs.readFile(filePath, 'utf-8'));
  const index = findJobIndex(jobs, employer);
  return index < 0 ? null : describe(jobs[index], employer);
}

function folded(text, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && pad.length + line.length + 1 + word.length > WRAP_COLUMN) {
      lines.push(pad + line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  lines.push(pad + line);
  return lines.join('\n');
}

/** End of a node's own text, before any blank lines or comments that follow it. */
function endOf(source, node, from) {
  const end = node?.range ? node.range[1] : from;
  return from + source.slice(from, end).trimEnd().length;
}

/** The file's text with one evidence text replaced or added. Pure. */
export function withJobEvidence(source, jobIndex, row, text) {
  const { doc, jobs } = parse(source);
  const value = oneLine(text);
  const map = doc.get('jobs').items[jobIndex];
  const evidence = map.items.find((pair) => pair.key?.value === 'evidence');
  const expected = structuredClone(doc.toJS());

  let owner = map;
  let key = 'evidence';
  if (isMap(evidence?.value)) {
    if (!evidence.value.has(row)) throw new JobEvidenceError(404, `${nameOf(jobs[jobIndex])} has no evidence row "${row}"`);
    owner = evidence.value;
    key = row;
    expected.jobs[jobIndex].evidence[row] = value;
  } else {
    if (row) throw new JobEvidenceError(404, `${nameOf(jobs[jobIndex])} has no evidence row "${row}"`);
    expected.jobs[jobIndex].evidence = value;
  }

  const pair = owner.items.find((item) => item.key?.value === key);
  const anchor = pair ?? owner.items.at(-1);
  const keyStart = anchor.key.range[0];
  const column = keyStart - (source.lastIndexOf('\n', keyStart - 1) + 1);
  const end = endOf(source, anchor.value, keyStart);
  const body = `>-\n${folded(value, column + 2)}`;
  const next = pair
    ? `${source.slice(0, keyStart)}${source.slice(...pair.key.range)}: ${body}${source.slice(end)}`
    : `${source.slice(0, end)}\n${' '.repeat(column)}evidence: ${body}${source.slice(end)}`;

  if (pair && !isScalar(pair.value)) throw new JobEvidenceError(500, 'the evidence is not a text');
  if (!isDeepStrictEqual(parse(next).doc.toJS(), expected)) {
    throw new JobEvidenceError(500, 'the edit would change something else in jobs_skills_map.yaml; nothing was saved');
  }
  return next;
}

/**
 * Save one evidence text. `previous` is the text the editor started from: when the file
 * holds something else by now, the save is refused rather than overwriting it.
 */
export async function writeJobEvidence(filePath, { employer, row = '', text, previous }) {
  const value = oneLine(text);
  if (!value) throw new JobEvidenceError(400, 'Evidence cannot be empty: the evidence catalog needs a text for every job.');
  if (value.length > MAX_EVIDENCE_LENGTH) throw new JobEvidenceError(400, `Evidence is limited to ${MAX_EVIDENCE_LENGTH} characters.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new JobEvidenceError(400, 'Evidence contains control characters.');
  // A refusal is returned, not thrown, inside the lock: the lock reports every throw as a failure.
  const result = await withFileLock(filePath, async () => {
    const source = await fs.readFile(filePath, 'utf-8');
    const { jobs } = parse(source);
    const index = findJobIndex(jobs, employer);
    if (index < 0) return new JobEvidenceError(404, `jobs_skills_map.yaml has no job for "${employer}"`);
    const stored = describe(jobs[index], employer).rows.find((item) => item.row === row)?.text;
    if (stored !== undefined && stored !== oneLine(previous)) {
      return new JobEvidenceError(409, 'This evidence was changed in jobs_skills_map.yaml since you opened it. Reopen the job to see the current text.');
    }
    if (stored !== value) {
      const tmp = `${filePath}.tmp`;
      await fs.writeFile(tmp, withJobEvidence(source, index, row, value), 'utf-8');
      await fs.rename(tmp, filePath);
    }
    return describe(parse(await fs.readFile(filePath, 'utf-8')).jobs[index], employer);
  });
  if (result instanceof JobEvidenceError) throw result;
  return result;
}
