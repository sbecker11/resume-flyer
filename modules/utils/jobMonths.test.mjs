import { describe, expect, it } from 'vitest';
import { jobCreditedMonths, skillMonthsOnJob, totalSkillMonths } from './jobMonths.mjs';

describe('jobCreditedMonths', () => {
    it('counts the calendar span of a job', () => {
        expect(jobCreditedMonths({ start: '02/2017', end: '11/2019' })).toBe(34);
    });

    it('counts a commit-dated project by its months with commits, never more than its span', () => {
        expect(jobCreditedMonths({ start: '05/2023', end: '11/2026', matrixMonths: 25 })).toBe(25);
        expect(jobCreditedMonths({ start: '01/2026', end: '03/2026', matrixMonths: 9 })).toBe(3);
    });

    it('has no months without a start date', () => {
        expect(jobCreditedMonths({ start: '', end: '11/2019', matrixMonths: 4 })).toBeNull();
    });
});

describe('skill months', () => {
    const greenseed = { start: '01/2020', end: '11/2021', durationMonths: 23, skillMonths: { PHP: 12, jira: 40 } };

    it('uses the job months unless the skill has its own, which cannot exceed the job', () => {
        expect(skillMonthsOnJob(greenseed, 'PostgreSQL')).toBe(23);
        expect(skillMonthsOnJob(greenseed, 'PHP')).toBe(12);
        expect(skillMonthsOnJob(greenseed, 'jira')).toBe(23);
    });

    it('sums a skill over its linked jobs', () => {
        const project = { start: '10/2025', end: '10/2026', matrixMonths: 4 };
        expect(totalSkillMonths([greenseed, project], 'PHP')).toBe(16);
        expect(totalSkillMonths([greenseed, { start: '' }], 'PostgreSQL')).toBe(23);
        expect(totalSkillMonths(null, 'PHP')).toBe(0);
    });
});
