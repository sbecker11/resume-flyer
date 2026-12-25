#!/usr/bin/env node
/**
 * Wait until GitHub Pages serves the local commit, then notify.
 *
 * The build publishes version.json ({ "commit": "<sha>" }) with the site (vite.config.js). This script
 * compares it with the local HEAD every 15 seconds. About once a minute it also asks GitHub
 * whether the deploy workflow failed, so a broken deploy is reported at once, not at the timeout.
 *
 * Usage:
 *   npm run pages:wait              wait for the last pushed commit
 *   npm run pages:wait -- --open    also open the site when it is live
 *   npm run deploy                  push master, wait, open the site
 *
 * Options: --interval SECONDS (15) · --timeout MINUTES (15) · --open · --help
 * Exit codes: 0 live · 1 deploy failed or timed out · 2 usage error, or HEAD is not pushed
 */
import path from 'path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'url';
import { reportError } from '../modules/utils/errorReporting.mjs';
import { parseOwnerRepoFromRemoteUrl } from './github-pages-last-deploy.mjs';

const WORKFLOW_FILE = 'deploy-github-pages.yml';
const WORKFLOW_CHECK_SECONDS = 60;
const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);
const USAGE = 'Usage: npm run pages:wait -- [--interval SECONDS] [--timeout MINUTES] [--open]';

/** @param {string[]} argv */
export function parseArgs(argv) {
  const out = { intervalSeconds: 15, timeoutMinutes: 15, open: false, help: false };
  const positive = (name, value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} requires a positive number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--interval') out.intervalSeconds = positive(a, argv[++i]);
    else if (a === '--timeout') out.timeoutMinutes = positive(a, argv[++i]);
    else if (a === '--open') out.open = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

/**
 * Commit the live site was built from. null when it cannot be told yet: a site from before
 * version.json existed, or a network hiccup. Both are normal while waiting.
 */
export async function fetchLiveCommit(fetchImpl, siteUrl, now = Date.now()) {
  try {
    // The query string gets past the 10-minute cache in front of GitHub Pages.
    const res = await fetchImpl(`${siteUrl}version.json?t=${now}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const { commit } = await res.json();
    return typeof commit === 'string' && commit ? commit : null;
  } catch {
    return null;
  }
}

/**
 * URL of the failed deploy run for `sha`, or null when it has not failed (or GitHub cannot say;
 * the wait goes on either way).
 */
export async function findFailedRun(fetchImpl, { owner, repo, sha, token = null }) {
  try {
    const headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?head_sha=${sha}&per_page=1`,
      { headers },
    );
    if (!res.ok) return null;
    const run = (await res.json()).workflow_runs?.[0];
    return run && FAILED_CONCLUSIONS.has(run.conclusion) ? run.html_url : null;
  } catch {
    return null;
  }
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** True when `sha` is part of `liveCommit`'s history: a later push already includes it. */
function isIncludedIn(sha, liveCommit) {
  try {
    git('merge-base', '--is-ancestor', sha, liveCommit);
    return true;
  } catch {
    return false; // not an ancestor, or a commit this clone does not have
  }
}

/** Terminal bell everywhere; on a Mac also a notification with a sound. */
function notifyDeveloper(title, message, ok) {
  process.stdout.write('\u0007');
  if (process.platform !== 'darwin') return;
  const script = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv) sound name (item 3 of argv)\nend run';
  try {
    execFileSync('osascript', ['-e', script, title, message, ok ? 'Glass' : 'Basso'], { stdio: 'ignore' });
  } catch (error) {
    reportError(error, '[wait-for-pages-deploy] Could not show a notification', 'The result is printed here');
  }
}

function openUrl(url) {
  if (process.platform === 'darwin') execFileSync('open', [url], { stdio: 'ignore' });
}

/** @returns {Promise<number>} exit code */
export async function runCli(argv, io = {}) {
  const {
    log = (line) => console.log(line),
    fetchImpl = fetch,
    env = process.env,
    now = Date.now,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    notify = notifyDeveloper,
    open = openUrl,
    isIncluded = isIncludedIn,
    readGit = () => ({
      sha: git('rev-parse', 'HEAD'),
      subject: git('log', '-1', '--format=%s'),
      pushedSha: git('rev-parse', 'origin/master'),
      remoteUrl: git('remote', 'get-url', 'origin'),
    }),
  } = io;

  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    log(error.message);
    log(USAGE);
    return 2;
  }
  if (args.help) {
    log(USAGE);
    return 0;
  }

  const { sha, subject, pushedSha, remoteUrl } = readGit();
  const short = sha.slice(0, 7);
  if (sha !== pushedSha && !isIncluded(sha, pushedSha)) {
    log(`${short} "${subject}" is not on origin/master, so it will not deploy. Push it first: git push origin master`);
    return 2;
  }

  const { owner, repo } = parseOwnerRepoFromRemoteUrl(remoteUrl);
  const siteUrl = `https://${owner}.github.io/${repo}/`;
  const token = (env.GITHUB_TOKEN || env.GH_TOKEN || '').trim() || null;
  const started = now();
  const elapsedSeconds = () => Math.round((now() - started) / 1000);
  const clock = (seconds) => `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  let lastWorkflowCheck = 0;

  log(`Waiting for ${siteUrl} to serve ${short} "${subject}" (checking every ${args.intervalSeconds}s)`);
  for (;;) {
    const live = await fetchLiveCommit(fetchImpl, siteUrl, now());
    if (live && (live === sha || isIncluded(sha, live))) {
      log(`  ${clock(elapsedSeconds())}  deployment complete`);
      log(args.open ? `opening ${siteUrl}` : siteUrl);
      notify(`${repo} is live`, `${short} ${subject}`, true);
      if (args.open) open(siteUrl);
      return 0;
    }

    if (elapsedSeconds() - lastWorkflowCheck >= WORKFLOW_CHECK_SECONDS) {
      lastWorkflowCheck = elapsedSeconds();
      const failedRun = await findFailedRun(fetchImpl, { owner, repo, sha, token });
      if (failedRun) {
        log(`❌ The deploy failed: ${failedRun}`);
        notify(`${repo} deploy failed`, `${short} ${subject}`, false);
        return 1;
      }
    }

    if (elapsedSeconds() >= args.timeoutMinutes * 60) {
      log(`❌ Not live after ${args.timeoutMinutes} minutes. See https://github.com/${owner}/${repo}/actions`);
      notify(`${repo} deploy timed out`, `${short} ${subject}`, false);
      return 1;
    }
    log(`  ${clock(elapsedSeconds())}  deployment in progress`);
    await sleep(args.intervalSeconds * 1000);
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  runCli(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      reportError(error, '[wait-for-pages-deploy] Unhandled failure');
      process.exitCode = 1;
    });
}
