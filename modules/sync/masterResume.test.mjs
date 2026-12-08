import { describe, expect, it } from 'vitest';
import { parseMasterResume, skillTagsIn } from './masterResume.mjs';

const PARAGRAPHS = [
  'Shawn Becker',
  'Summary',
  'Engineer in [skill:AI], [skill:ML].',
  'Experience',
  '[1] Spexture (Independent Consulting) (11/2019 – Present)',
  'Independent Consultant',
  'Consulting across [skill:data platform]s.',
  '[1.1] Spexture Portfolio Projects',
  '[1.1.1] • linkage-engine (03/2026 – 07/2026) — [skill:Java 21] service on [skill:Aurora PostgreSQL]; 149 tests (github.com/sbecker11/linkage-engine)',
  '[1.2] Spexture Client Engagements',
  '[1.2.1] • Adobe (3/2025 – 07/2025) — Developed [skill:Python]-based tools.',
  '',
  '[2] SeniorLink (now Careforth) (06/2017 – 11/2019)',
  'Senior Data Engineer',
  '3 yrs [skill:PySpark] on [skill:EMR].',
  'First [skill:Agile] engagement.',
  '[5] Sierra Vista Group (12/2002 – 12/2011)',
  'Co-founder and Technical Lead',
  'Technical lead for consultants.',
  '[5.3] • AMI (06/2004 – 06/2005) — Data Architect, Project Manager: [skill:Java], [skill:JSP], and [skill:FileMaker] systems.',
  'Education',
  'Massachusetts Institute of Technology (MIT), Cambridge, MA (1990 – 1997)',
  'PhD, Media Arts & Sciences, [skill:Computer Vision], [skill:DSP]',
  'Licenses & certifications',
  '[skill:Kubernetes]: 2023',
  'Key skills',
  'Languages & Frameworks: Java, Python',
];

describe('parseMasterResume', () => {
  const master = parseMasterResume(PARAGRAPHS);
  const byName = Object.fromEntries(master.entries.map((e) => [e.name, e]));

  it('reads heading entries with a role line and description lines', () => {
    expect(byName['SeniorLink (now Careforth)']).toMatchObject({
      index: '2', kind: 'entry', start: '06/2017', end: '11/2019', role: 'Senior Data Engineer',
      description: '3 yrs [skill:PySpark] on [skill:EMR]. First [skill:Agile] engagement.',
      tags: ['PySpark', 'EMR', 'Agile'], isContainer: false, parentIndex: '',
    });
  });

  it('reads bullet entries: dates, repository link and inline description', () => {
    expect(byName['linkage-engine']).toMatchObject({
      index: '1.1.1', start: '03/2026', end: '07/2026', role: '', parentIndex: '1.1',
      repoUrl: 'https://github.com/sbecker11/linkage-engine',
      description: '[skill:Java 21] service on [skill:Aurora PostgreSQL]; 149 tests',
    });
    expect(byName.Adobe.start).toBe('03/2025');
  });

  it('splits a role prefix off a client bullet', () => {
    expect(byName.AMI).toMatchObject({
      index: '5.3', role: 'Data Architect, Project Manager', parentIndex: '5',
      description: '[skill:Java], [skill:JSP], and [skill:FileMaker] systems.',
    });
  });

  it('marks sections and parents as containers and keeps Present', () => {
    expect(byName['Spexture Portfolio Projects']).toMatchObject({ kind: 'section', isContainer: true });
    expect(byName['Spexture (Independent Consulting)']).toMatchObject({ isContainer: true, end: 'Present' });
    expect(byName['Sierra Vista Group'].isContainer).toBe(true);
    expect(byName.AMI.isContainer).toBe(false);
  });

  it('collects degree tags, and tags that belong to no job', () => {
    expect(master.education).toEqual([
      { degree: 'PhD', text: 'PhD, Media Arts & Sciences, [skill:Computer Vision], [skill:DSP]', tags: ['Computer Vision', 'DSP'] },
    ]);
    expect(master.unlinkedTags).toEqual(['AI', 'ML', 'Kubernetes']);
  });
});

describe('skillTagsIn', () => {
  it('returns tag names in order, duplicates kept', () => {
    expect(skillTagsIn('[skill:Jira]-tracked [skill:Agile sprint]s with [skill:Jira]')).toEqual(['Jira', 'Agile sprint', 'Jira']);
    expect(skillTagsIn('no tags [1.2] here')).toEqual([]);
  });
});
