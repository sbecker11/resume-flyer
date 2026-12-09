/**
 * Months of experience a job contributes, and months of one skill on one job.
 *
 * A job normally counts every calendar month from its start to its end. Two optional fields on
 * a job, written by scripts/sync-from-master.mjs, refine that:
 *  - matrixMonths: for a project dated from its commit history, the number of months that have
 *    a commit. A project first committed in 2023 and last in 2026 is not three years of work.
 *  - skillMonths: { skillKey: months } for a skill used for only part of the job.
 * Neither can exceed the job's calendar span.
 */
import { jobTenureMonthsInclusive } from './dateUtils.mjs';

function positive(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * @param {{ start?: unknown, end?: unknown, matrixMonths?: unknown }|null|undefined} job
 * @returns {number|null} null when the dates give no span
 */
export function jobCreditedMonths(job) {
    const span = jobTenureMonthsInclusive(job?.start, job?.end);
    if (span == null) return null;
    const counted = positive(job?.matrixMonths);
    return counted != null ? Math.min(counted, span) : span;
}

/**
 * Months of `skillKey` on a job the skill is linked to.
 * @param {{ durationMonths?: unknown, skillMonths?: Record<string, unknown> }|null|undefined} job
 * @param {string} [skillKey]
 * @returns {number} 0 when the job has no months
 */
export function skillMonthsOnJob(job, skillKey) {
    const jobMonths = positive(job?.durationMonths) ?? positive(jobCreditedMonths(job));
    if (jobMonths == null) return 0;
    const own = skillKey != null ? positive(job?.skillMonths?.[skillKey]) : null;
    return own != null ? Math.min(own, jobMonths) : jobMonths;
}

/**
 * Sum of a skill's months over the jobs it is linked to.
 * @param {Array<object>|null|undefined} linkedJobs
 * @param {string} [skillKey]
 * @returns {number}
 */
export function totalSkillMonths(linkedJobs, skillKey) {
    if (!Array.isArray(linkedJobs)) return 0;
    let total = 0;
    for (const job of linkedJobs) total += skillMonthsOnJob(job, skillKey);
    return total;
}
