#!/usr/bin/env node
/**
 * Bring one parsed resume's jobs and skills in line with the indexed master résumé and the
 * skills-experience-matrix evidence catalog. One way: both sources are read, never written.
 *
 * Usage:
 *   node scripts/sync-from-master.mjs             dry run: print what would change, write nothing
 *   node scripts/sync-from-master.mjs --verbose   also print each rewritten description, old and new
 *   node scripts/sync-from-master.mjs --check     dry run that exits 1 when the resume is out of sync
 *   node scripts/sync-from-master.mjs --write     snapshot the current files, then write
 *
 * Options:
 *   --resume <id>       parsed resume folder (default: config/master-sync.json → resumeId)
 *   --master <path>     indexed master .docx (default: config → masterPath)
 *   --catalog <path>    evidence_catalog.json (default: config → catalogPath)
 *   --parsed-dir <dir>  parsed resumes folder (default: PARSED_RESUMES_DIR or ./parsed_resumes)
 *   --config <path>     settings file (default: config/master-sync.json)
 *   --json <path>       also write the full report as JSON to this file
 *
 * --write goes through resumeStore.commitResume (the one write path), after copying the
 * current files to .reparse-history/ so the app's "restore" can undo it.
 *
 * Exit codes: 0 in sync, or dry run / write done · 1 --check found differences, or the
 * result would be inconsistent · 2 usage / IO failure
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath, pathToFileURL } from 'url';
import { readDocxParagraphs } from '../modules/sync/docxParagraphs.mjs';
import { parseMasterResume } from '../modules/sync/masterResume.mjs';
import { planSync, formatSyncReport } from '../modules/sync/syncFromMaster.mjs';
import {
  checkResumeDataConsistency,
  groupFindingsBySeverity,
  hasBlockingFindings,
  normalizeResumeData,
  rebuildEnrichedJobs,
} from '../modules/data/resumeDataConsistency.mjs';
import { normalizeParserJobs } from '../modules/data/parsedResumeAdapter.mjs';
import { commitResume, loadResume } from '../modules/server/resumeStore.mjs';
import { writeResumeJsonIfChanged } from '../modules/server/resumeJsonFile.mjs';
import {
  REPARSE_BACKUP_DIRNAME,
  REPARSE_HISTORY_DIRNAME,
  archiveReparseBackup,
} from '../modules/resume/reparseHistory.mjs';
import { reportError } from '../modules/utils/errorReporting.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const SKILL_URLS_FILENAME = 'skill-urls.json';

export function expandHome(p) {
  if (typeof p !== 'string') return p;
  if (p === '~') return os.homedir();
  return p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p;
}

export function parseArgs(argv) {
  const args = { write: false, check: false, verbose: false, help: false };
  const valued = { '--resume': 'resume', '--master': 'master', '--catalog': 'catalog', '--parsed-dir': 'parsedDir', '--config': 'config', '--json': 'json' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--write') args.write = true;
    else if (arg === '--check') args.check = true;
    else if (arg === '--verbose' || arg === '-v') args.verbose = true;
    else if (arg === '--dry-run') args.write = false;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (valued[arg]) {
      if (argv[i + 1] === undefined) throw new Error(`${arg} needs a value`);
      args[valued[arg]] = argv[++i];
    } else throw new Error(`unknown argument ${arg}`);
  }
  if (args.write && args.check) throw new Error('--write and --check cannot be combined');
  return args;
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

/** Copy the resume's current files into .reparse-history/ so the write can be undone from the app. */
async function snapshotBeforeWrite(dir) {
  const backupDir = path.join(dir, REPARSE_BACKUP_DIRNAME);
  try {
    await fs.access(backupDir);
    throw new Error(`${backupDir} exists (a reparse may be running); not writing`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.mkdir(backupDir);
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || /\.(docx|pdf)$/i.test(entry.name)) continue;
    await fs.copyFile(path.join(dir, entry.name), path.join(backupDir, entry.name));
  }
  return archiveReparseBackup(dir, backupDir, { reason: 'before-master-sync' });
}

export async function main(argv = process.argv.slice(2), { log = console.log } = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    log('Usage: node scripts/sync-from-master.mjs [--write | --check] [--verbose] [--resume <id>] [--master <docx>] [--catalog <json>] [--parsed-dir <dir>] [--config <json>] [--json <file>]');
    return 0;
  }
  const configPath = path.resolve(PROJECT_ROOT, args.config ?? 'config/master-sync.json');
  const config = await readJson(configPath);
  const parsedDir = path.resolve(PROJECT_ROOT, args.parsedDir ?? process.env.PARSED_RESUMES_DIR ?? 'parsed_resumes');
  const resumeId = args.resume ?? config.resumeId;
  const masterPath = path.resolve(PROJECT_ROOT, expandHome(args.master ?? config.masterPath));
  const catalogPath = path.resolve(PROJECT_ROOT, expandHome(args.catalog ?? config.catalogPath));
  if (!resumeId) throw new Error('no resume id: pass --resume or set resumeId in the config');
  const dir = path.join(parsedDir, resumeId);

  const masterBytes = await fs.readFile(masterPath);
  const catalogBytes = await fs.readFile(catalogPath);
  const master = parseMasterResume(readDocxParagraphs(masterBytes));
  const catalog = JSON.parse(catalogBytes.toString('utf-8'));
  const loaded = await loadResume(parsedDir, resumeId);
  const skillUrls = (await readJson(path.join(parsedDir, SKILL_URLS_FILENAME), { entries: {} })).entries ?? {};
  const current = { ...loaded, jobs: normalizeParserJobs(loaded.jobs) };

  const plan = planSync({ current, master, catalog, config, skillUrls });

  // Prove the result would pass the one write path before saying anything about writing it.
  const normalized = normalizeResumeData(plan.data);
  const rebuilt = rebuildEnrichedJobs({ jobs: normalized.jobs, skills: normalized.skills, education: normalized.education });
  const findings = checkResumeDataConsistency({
    skills: normalized.skills,
    jobs: normalized.jobs,
    education: normalized.education,
    categories: normalized.categories,
    enrichedJobs: rebuilt.ok ? rebuilt.rows : null,
  });
  const blocking = hasBlockingFindings(findings);

  const masterHash = sha256(masterBytes);
  const catalogHash = sha256(catalogBytes);
  const previous = loaded.meta?.masterSync ?? null;
  let folderCopyMatches = false;
  try {
    folderCopyMatches = sha256(await fs.readFile(path.join(dir, path.basename(masterPath)))) === masterHash;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  log(`Resume:  ${dir}`);
  log(`Master:  ${masterPath} (sha256 ${masterHash.slice(0, 12)})`);
  log(`Catalog: ${catalogPath} (sha256 ${catalogHash.slice(0, 12)})`);
  log(previous
    ? `Last sync: ${previous.syncedAt}; master ${previous.masterSha256 === masterHash ? 'unchanged' : 'CHANGED'} since, catalog ${previous.catalogSha256 === catalogHash ? 'unchanged' : 'CHANGED'} since`
    : 'Last sync: never');
  log(`Master copy in the resume folder: ${folderCopyMatches ? 'same as the master' : 'differs from the master'}`);
  log('');
  log(formatSyncReport(plan.report, { verbose: args.verbose }));
  log('');
  const counts = { jobs: normalized.jobs.length, skills: Object.keys(normalized.skills).length };
  log(`Result: ${counts.jobs} jobs, ${counts.skills} skills (was ${current.jobs.length} jobs, ${Object.keys(current.skills).length} skills)`);
  if (blocking) {
    const groups = groupFindingsBySeverity(findings);
    log(`Consistency check: FAILED, the result would be refused by the write path`);
    for (const f of [...groups.error, ...groups.warning]) log(`  [${f.severity}] [${f.code}] ${f.where}: ${f.message}`);
  } else {
    log('Consistency check: passed (the result would be accepted by the write path)');
  }
  if (args.json) {
    await fs.writeFile(path.resolve(args.json), `${JSON.stringify({ masterPath, masterHash, catalogPath, catalogHash, changed: plan.changed, findings, report: plan.report }, null, 2)}\n`);
    log(`Report JSON: ${path.resolve(args.json)}`);
  }

  if (!args.write) {
    log('');
    log(plan.changed ? 'Dry run: nothing was written. Run with --write to apply.' : 'Dry run: already in sync; nothing to write.');
    return blocking || (args.check && plan.changed) ? 1 : 0;
  }
  if (blocking) {
    log('Not writing: fix the findings above first.');
    return 1;
  }

  const snapshot = await snapshotBeforeWrite(dir);
  const { writtenFiles } = await commitResume(parsedDir, resumeId, plan.data, { log });
  await fs.copyFile(masterPath, path.join(dir, path.basename(masterPath)));
  const meta = {
    ...loaded.meta,
    masterSync: { syncedAt: new Date().toISOString(), masterSha256: masterHash, catalogSha256: catalogHash },
  };
  await writeResumeJsonIfChanged(path.join(dir, 'meta.json'), meta);
  log('');
  log(`Wrote ${writtenFiles.join(', ') || 'no data files'}; meta.json and the master copy updated.`);
  log(`Previous files: ${path.join(dir, REPARSE_HISTORY_DIRNAME, snapshot?.id ?? '')}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => { process.exitCode = code; },
    (error) => {
      reportError(error, '[sync-from-master] Failed', 'Nothing further was written');
      process.exitCode = 2;
    },
  );
}
