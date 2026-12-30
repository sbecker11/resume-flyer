import { describe, expect, it } from 'vitest';
import { parseMasterResume } from './masterResume.mjs';
import { evidenceMentions, formatSyncReport, monthIndex, planSync } from './syncFromMaster.mjs';
import { checkResumeDataConsistency, hasBlockingFindings, normalizeResumeData, rebuildEnrichedJobs } from '../data/resumeDataConsistency.mjs';

const MASTER = parseMasterResume([
  'Experience',
  '[1] Spexture (Independent Consulting) (11/2019 – Present)',
  'Independent Consultant',
  'Consulting.',
  '[1.1] Spexture Portfolio Projects',
  '[1.1.1] • linkage-engine (03/2026 – 07/2026) — [skill:Java 21] service on [skill:Aurora PostgreSQL] with [skill:Virtual Thread]s (github.com/sbecker11/linkage-engine)',
  '[1.1.2] • recruiting-automation (07/2026 – Present) — [skill:launchd] [skill:data pipeline]s',
  '[1.2] Spexture Client Engagements',
  '[1.2.1] • Cigna (05/2023 – 12/2023) — [skill:Segment] [skill:CDP] and [skill:Snowflake] [skill:Cortex Search], [skill:Kafka]',
  '[1.2.2] • NuSkin (11/2019 – 11/2020) — Pages in [skill:Vue 2.6]; [skill:property history]ies',
  '[2] SeniorLink (now Careforth) (06/2017 – 11/2019)',
  'Senior Data Engineer',
  '3 yrs [skill:PySpark].',
  '[3] Sierra Vista Group (12/2002 – 12/2011)',
  'Co-founder',
  'Lead.',
  '[3.1] • AMI (06/2004 – 06/2005) — Data Architect: [skill:Java] systems.',
  'Education',
  'PhD, Media Arts, [skill:Computer Vision], [skill:DSP]',
  'Licenses & certifications',
  '[skill:Kubernetes]: 2023',
]);

const CATALOG = {
  engagements: [
    { id: 'eng-cigna', name: 'Cigna (Spexture)', first: '05/2023', last: '12/2023', credited_months: null, evidence: 'Kafka event streaming; mutual TLS; REST API endpoints.' },
    { id: 'eng-nuskin', name: 'NuSkin (Spexture)', first: '11/2019', last: '11/2020', credited_months: null, evidence: 'Vue 2.6, Nuxt 2; JavaScript.' },
    { id: 'eng-seniorlink', name: 'SeniorLink (now Careforth)', first: '02/2017', last: '11/2019', credited_months: null, evidence: 'PySpark on AWS EMR; RabbitMQ.' },
    { id: 'eng-sierra', name: 'Sierra Vista Group (co-founder)', first: '12/2002', last: '12/2011', credited_months: null, evidence: 'Clients. Languages are not recorded.' },
  ],
  projects: [
    { id: 'proj-linkage', name: 'linkage-engine', months_with_commits: ['2026-03', '2026-04', '2026-10'], evidence: 'Java 21; Terraform; ECS Fargate.' },
    { id: 'proj-jt', name: 'job-tracker', months_with_commits: ['2025-11', '2026-12'], evidence: 'Python.' },
    { id: 'proj-cm', name: 'comms-migration', months_with_commits: ['2026-06', '2026-12'], evidence: 'Python.' },
    { id: 'proj-other', name: 'sms-ripper', months_with_commits: ['2026-03'], evidence: 'Python.' },
  ],
};

const CONFIG = {
  aliases: { 'Aurora PostgreSQL': 'aws-aurora-postgresql', Segment: 'segment-cdp', CDP: 'segment-cdp', 'Cortex Search': 'snowflake-cortex-search', 'data pipeline': 'data-pipelines', Nope: 'no-such-key' },
  commitDatedSections: ['Spexture Portfolio Projects'],
  sectionRoles: { 'Spexture Portfolio Projects': 'Portfolio Project: {name}', 'Spexture Client Engagements': 'Consultant' },
  catalogRows: { 'recruiting-automation': ['job-tracker', 'comms-migration'] },
  localSkills: ['Spexture Client Engagement'],
  removeLinks: [{ job: 'NuSkin', skill: 'vuelidate', reason: 'not in the repos' }],
};

const skill = (name, extra = {}) => ({ name, url: '', img: '', categoryIDs: [], jobIDs: [], ...extra });

function current() {
  return {
    jobs: [
      { index: 9, jobID: '9', employer: 'linkage-engine', role: 'Portfolio Project: linkage-engine', start: '03/2026', end: '07/2026',
        Description: '• [Java] service.', skillIDs: ['java', 'Terraform', 'Bash'], 'css name': 'teal',
        projectGithubRepoUrl: 'https://example.test/kept' },
      { employer: 'Cigna', role: 'Consultant', start: '05/2023', end: '12/2023', Description: '• [Kafka].',
        skillIDs: ['kafka', 'tls', 'Spexture Client Engagement'] },
      { employer: 'NuSkin', role: 'Consultant', start: '11/2019', end: '11/2020', Description: '• [Vuelidate].',
        skillIDs: ['vuelidate', 'JavaScript'] },
      { employer: 'SeniorLink (now Careforth)', role: 'Senior Data Engineer', start: '02/2017', end: '11/2019', Description: '• 3 yrs [PySpark].', skillIDs: ['pyspark'] },
      { employer: 'AMI', role: 'CTO', start: '06/2004', end: '06/2005', Description: '• [Java] systems.', skillIDs: ['java'], outlineIndex: '5.3' },
      { employer: 'Old Gig', role: 'Engineer', start: '01/1995', end: '01/1996', Description: '', skillIDs: ['Bash'] },
    ],
    skills: {
      java: skill('Java'), Terraform: skill('Terraform'), Bash: skill('Bash'), kafka: skill('Kafka', { url: 'https://kafka.apache.org/' }),
      tls: skill('TLS'), 'Spexture Client Engagement': skill('Spexture Client Engagement'), vuelidate: skill('Vuelidate'),
      JavaScript: skill('JavaScript'), pyspark: skill('PySpark'), 'aws-aurora-postgresql': skill('AWS Aurora PostgreSQL'),
      'segment-cdp': skill('Segment CDP'), snowflake: skill('Snowflake'), 'snowflake-cortex-search': skill('Snowflake Cortex Search'),
      'data-pipelines': skill('Data Pipelines'), launchd: skill('launchd'), 'Computer Vision': skill('Computer Vision'),
    },
    education: { 0: { index: 0, degree: 'PhD, Media Arts & Sciences', institution: 'MIT', start: '1990-01-01', end: '1997-12-31', description: '', skillIDs: ['Computer Vision'] } },
    categories: {},
  };
}

const plan = (overrides = {}) => planSync({ current: current(), master: MASTER, catalog: CATALOG, config: CONFIG, skillUrls: { 'Vue 2.6': { url: 'https://v2.vuejs.org/' } }, ...overrides });
const jobNamed = (result, name) => result.data.jobs.find((j) => j.employer === name);

describe('planSync', () => {
  const result = plan();
  const { report } = result;

  it('keeps the master order, skips containers, and leaves jobs the master lacks untouched at the end', () => {
    expect(result.data.jobs.map((j) => j.employer)).toEqual(['linkage-engine', 'recruiting-automation', 'Cigna', 'NuSkin', 'SeniorLink (now Careforth)', 'AMI', 'Old Gig']);
    expect(report.skippedContainers).toEqual(['[1] Spexture (Independent Consulting)', '[1.1] Spexture Portfolio Projects', '[1.2] Spexture Client Engagements', '[3] Sierra Vista Group']);
    expect(report.flyerOnlyJobs).toEqual(['Old Gig']);
    expect(jobNamed(result, 'Old Gig')).toEqual(current().jobs[5]);
    expect(report.newJobs).toEqual(['recruiting-automation']);
  });

  it('rewrites descriptions with resume-flyer skill names and merges tags that land on one skill', () => {
    expect(jobNamed(result, 'linkage-engine').Description).toBe('• [Java 21] service on [AWS Aurora PostgreSQL] with [Virtual Thread]s');
    expect(jobNamed(result, 'Cigna').Description).toBe('• [Segment CDP] and [Snowflake Cortex Search], [Kafka]');
    expect(jobNamed(result, 'NuSkin').Description).toBe('• Pages in [Vue 2.6]; [property history]');
    expect(jobNamed(result, 'recruiting-automation').Description).toBe('• [launchd] [Data Pipelines]');
  });

  it('links every master tag, keeps resume-flyer-only links, and removes only what a rule names', () => {
    expect(jobNamed(result, 'linkage-engine').skillIDs).toEqual(['Java 21', 'aws-aurora-postgresql', 'Virtual Thread', 'java', 'Terraform', 'Bash']);
    expect(jobNamed(result, 'Cigna').skillIDs).toEqual(['segment-cdp', 'snowflake', 'snowflake-cortex-search', 'kafka', 'tls', 'Spexture Client Engagement']);
    expect(jobNamed(result, 'NuSkin').skillIDs).toEqual(['Vue 2.6', 'property history', 'JavaScript']);
    expect(report.removedLinks).toEqual([{ job: 'NuSkin', skill: 'Vuelidate', reason: 'not in the repos' }]);
    expect(result.data.skills.vuelidate).toBeDefined();
  });

  it('says which resume-flyer-only links the catalog evidence supports', () => {
    // java ("Java 21"), Terraform, tls ("mutual TLS"), JavaScript are supported; Bash is not; the local grouping skill is not judged.
    expect(report.supportedLocalLinks).toBe(4);
    expect(report.unsupportedLocalLinks).toEqual({ Bash: ['linkage-engine'] });
  });

  it('creates a card for each new tag, with the shared URL when there is one', () => {
    expect(report.newSkills).toEqual(['Java 21', 'Virtual Thread', 'Vue 2.6', 'property history', 'DSP']);
    expect(result.data.skills['Vue 2.6']).toEqual({ name: 'Vue 2.6', url: 'https://v2.vuejs.org/', img: '', categoryIDs: [], jobIDs: [] });
    expect(result.data.skills.kafka.url).toBe('https://kafka.apache.org/');
    expect(report.aliasesUsed).toEqual({ 'Aurora PostgreSQL': 'aws-aurora-postgresql', 'data pipeline': 'data-pipelines', Segment: 'segment-cdp', CDP: 'segment-cdp', 'Cortex Search': 'snowflake-cortex-search' });
  });

  it('dates own projects from commit months and everything else from the master', () => {
    expect(jobNamed(result, 'linkage-engine')).toMatchObject({ start: '03/2026', end: '10/2026', matrixMonths: 3, matrixEvidenceIds: ['proj-linkage'] });
    expect(jobNamed(result, 'recruiting-automation')).toMatchObject({ start: '11/2025', end: 'CURRENT_DATE', matrixMonths: 3, role: 'Portfolio Project: recruiting-automation' });
    expect(jobNamed(result, 'SeniorLink (now Careforth)')).toMatchObject({ start: '06/2017', end: '11/2019', matrixMonths: 34 });
    expect(report.dateConflicts).toEqual(['SeniorLink (now Careforth): master 06/2017 – 11/2019, catalog 02/2017 – 11/2019']);
  });

  it('takes role and outline index from the master and keeps resume-flyer fields', () => {
    expect(jobNamed(result, 'AMI')).toMatchObject({ role: 'Data Architect', outlineIndex: '3.1', matrixEvidenceIds: ['eng-sierra'] });
    expect(jobNamed(result, 'AMI').matrixMonths).toBeUndefined();
    expect(jobNamed(result, 'linkage-engine')).toMatchObject({ index: 9, jobID: '9', 'css name': 'teal', projectGithubRepoUrl: 'https://example.test/kept' });
  });

  it('drops the repository link of a job in hideRepoUrls and does not add it back', () => {
    const config = { ...CONFIG, hideRepoUrls: ['linkage-engine'] };
    const first = planSync({ current: current(), master: MASTER, catalog: CATALOG, config });
    expect(jobNamed(first, 'linkage-engine')).not.toHaveProperty('projectGithubRepoUrl');
    const again = planSync({ current: { ...current(), ...first.data }, master: MASTER, catalog: CATALOG, config });
    expect(jobNamed(again, 'linkage-engine')).not.toHaveProperty('projectGithubRepoUrl');
  });

  it('adds degree tags to education and reports what it leaves alone', () => {
    expect(result.data.education[0].skillIDs).toEqual(['Computer Vision', 'DSP']);
    expect(report.educationLinksAdded).toEqual([{ degree: 'PhD', educationKey: '0', skills: ['DSP'] }]);
    expect(report.unlinkedTags).toEqual(['Kubernetes']);
    expect(report.catalogRowsWithoutJob).toEqual(['sms-ripper']);
    expect(report.jobsWithoutCatalogRow).toEqual([]);
  });

  it('produces data the write path accepts, and is a no-op when run again on its own result', () => {
    const normalized = normalizeResumeData(result.data);
    const rebuilt = rebuildEnrichedJobs(normalized);
    expect(rebuilt.ok).toBe(true);
    const findings = checkResumeDataConsistency({ ...normalized, enrichedJobs: rebuilt.rows });
    expect(hasBlockingFindings(findings)).toBe(false);
    const again = plan({ current: normalized });
    expect(again.changed).toBe(false);
    expect(again.data.jobs).toEqual(normalized.jobs);
    expect(result.changed).toBe(true);
  });

  it('does not mutate its inputs and reports an alias that points at no skill', () => {
    const input = current();
    const snapshot = JSON.stringify(input);
    planSync({ current: input, master: MASTER, catalog: CATALOG, config: CONFIG });
    expect(JSON.stringify(input)).toBe(snapshot);
    const master = parseMasterResume(['Experience', '[1] X (01/2020 – 02/2020)', 'Role', 'Uses [skill:Nope].']);
    const out = planSync({ current: { jobs: [], skills: {} }, master, catalog: {}, config: CONFIG });
    expect(out.report.problems[0]).toMatch(/alias "Nope"/);
    expect(out.report.newSkills).toEqual(['Nope']);
    expect(out.report.jobsWithoutCatalogRow).toEqual(['X']);
  });

  it('formats a report that names the changes', () => {
    const text = formatSyncReport(report, { verbose: true });
    expect(text).toContain('[2] SeniorLink (now Careforth)');
    expect(text).toContain('dates: 02/2017 – 11/2019 → 06/2017 – 11/2019 (master)');
    expect(text).toContain('dates: 03/2026 – 07/2026 → 03/2026 – 10/2026 (commit history)');
    expect(text).toContain('NuSkin: Vuelidate — not in the repos');
    expect(text).toContain('Bash (1): linkage-engine');
    expect(text).toContain('now: • Pages in [Vue 2.6]; [property history]');
    expect(text).toContain('Jobs the master does not have (left untouched)');
  });
});

describe('planSync employer aliases', () => {
  const renamed = parseMasterResume([
    'Experience',
    '[1] Sierra Vista Group (12/2002 – 12/2011)',
    'Co-founder',
    'Lead.',
    '[1.1] • AMI Entertainment (06/2004 – 06/2005) — Data Architect: [skill:Java] systems.',
    'Education',
  ]);
  const config = { employerAliases: { 'AMI Entertainment': 'AMI' } };
  const job = (employer) => ({ employer, role: 'CTO', start: '06/2004', end: '06/2005', Description: '', skillIDs: ['java'], 'css name': 'teal' });
  const data = (employer) => ({ jobs: [job(employer)], skills: { java: skill('Java') }, education: {}, categories: {}, enrichedJobs: [], meta: {} });
  const amiJobs = (result) => result.data.jobs.filter((j) => j.employer.startsWith('AMI'));

  it('renames the job that still carries the old name, keeping its other fields', () => {
    const result = planSync({ master: renamed, catalog: CATALOG, current: data('AMI'), config });
    expect(amiJobs(result)).toHaveLength(1);
    expect(amiJobs(result)[0]).toMatchObject({ employer: 'AMI Entertainment', 'css name': 'teal' });
    expect(result.report.flyerOnlyJobs).toEqual([]);
  });

  it('still finds the job on the next run, after the rename', () => {
    const result = planSync({ master: renamed, catalog: CATALOG, current: data('AMI Entertainment'), config });
    expect(amiJobs(result)).toHaveLength(1);
    expect(amiJobs(result)[0]['css name']).toBe('teal');
  });
});

describe('planSync generic tags and confirmed links', () => {
  const master = parseMasterResume([
    'Experience',
    '[1] Acme (01/2020 – 12/2020)',
    'Engineer',
    'Built [skill:PyTorch] [skill:model]s and [skill:data model]s behind an [skill:admin] page.',
    '[2] Older Co (01/1999 – 12/2002)',
    'Engineer',
    'Built [skill:Java] services.',
    'Education',
    'PhD, Media Arts, [skill:model]',
  ]);
  const catalog = { engagements: [
    { id: 'eng-acme', name: 'Acme', first: '01/2020', last: '12/2020', credited_months: null, evidence: 'PyTorch.' },
    { id: 'eng-older', name: 'Older Co', first: '01/1999', last: '12/2002', credited_months: null, evidence: 'Java.' },
  ] };
  const config = {
    genericTags: ['model', 'Admin'],
    confirmedLinks: [
      { job: 'Older Co', skill: 'AWS CloudWatch', reason: 'stated by the owner' },
      { job: 'Acme', skill: 'bash', reason: 'stated by the owner' },
      { job: 'Acme', skill: 'No Such Skill' },
    ],
  };
  const before = () => ({
    jobs: [
      { employer: 'Acme', role: 'Engineer', start: '01/2020', end: '12/2020', Description: '• Built [PyTorch] [model]s.', skillIDs: ['pytorch', 'model', 'admin'] },
      { employer: 'Older Co', role: 'Engineer', start: '01/1999', end: '12/2002', Description: '• Built [Java] services.', skillIDs: ['java', 'AWS CloudWatch', 'Terraform'] },
      { employer: 'Side Gig', role: 'Engineer', start: '01/1995', end: '01/1996', Description: '• An [admin] tool in [Java].', skillIDs: ['admin', 'java'] },
    ],
    skills: {
      pytorch: skill('PyTorch'), model: skill('model'), admin: skill('admin'), java: skill('Java'),
      'AWS CloudWatch': skill('AWS CloudWatch'), Terraform: skill('Terraform'), bash: skill('Bash'),
    },
    education: { 0: { index: 0, degree: 'PhD, Media Arts & Sciences', institution: 'MIT', start: '1990-01-01', end: '1997-12-31', description: '', skillIDs: ['model', 'java'] } },
    categories: {},
  });
  const result = planSync({ current: before(), master, catalog, config });
  const { report } = result;

  it('leaves a generic tag as plain text and makes no card for it', () => {
    expect(jobNamed(result, 'Acme').Description).toBe('• Built [PyTorch] models and [data model]s behind an admin page.');
    expect(report.genericTagsLeftAsText).toEqual(['model', 'admin']);
    expect(report.newSkills).toEqual(['data model']);
  });

  it('removes an existing card of that name with its job and education links', () => {
    expect(report.removedSkills).toEqual(['model', 'admin']);
    expect(Object.keys(result.data.skills)).not.toContain('model');
    expect(Object.keys(result.data.skills)).not.toContain('admin');
    expect(jobNamed(result, 'Acme').skillIDs).toEqual(['pytorch', 'data model', 'bash']);
    expect(jobNamed(result, 'Side Gig')).toMatchObject({ skillIDs: ['java'], Description: '• An admin tool in [Java].' });
    expect(result.data.education[0].skillIDs).toEqual(['java']);
    expect(report.jobs.find((j) => j.name === 'Acme').skillsRemoved).toEqual(['model', 'admin']);
  });

  it('keeps a confirmed link without judging it, adds one that is missing, and reports an unknown skill', () => {
    expect(jobNamed(result, 'Older Co').skillIDs).toEqual(['java', 'AWS CloudWatch', 'Terraform']);
    expect(report.unsupportedLocalLinks).toEqual({ Terraform: ['Older Co'] });
    expect(report.confirmedLinks).toEqual([
      { job: 'Acme', skill: 'Bash', reason: 'stated by the owner' },
      { job: 'Older Co', skill: 'AWS CloudWatch', reason: 'stated by the owner' },
    ]);
    expect(report.jobs.find((j) => j.name === 'Acme').skillsAdded).toEqual(['data model', 'Bash']);
    expect(report.problems).toEqual(['confirmedLinks: "No Such Skill" on Acme: no such skill']);
  });

  it('gives data the write path accepts, settles in one run, and reports both rules', () => {
    const normalized = normalizeResumeData(result.data);
    const rebuilt = rebuildEnrichedJobs(normalized);
    expect(rebuilt.ok).toBe(true);
    expect(hasBlockingFindings(checkResumeDataConsistency({ ...normalized, enrichedJobs: rebuilt.rows }))).toBe(false);
    const again = planSync({ current: normalized, master, catalog, config });
    expect(again.changed).toBe(false);
    expect(again.report.removedSkills).toEqual([]);
    const text = formatSyncReport(report);
    expect(text).toContain('Cards removed with their links: model, admin');
    expect(text).toContain('Older Co: AWS CloudWatch — stated by the owner');
  });
});

describe('helpers', () => {
  it('monthIndex reads both date forms', () => {
    expect(monthIndex('06/2017')).toBe(monthIndex('2017-06'));
    expect(monthIndex('2017-07') - monthIndex('6/2017')).toBe(1);
    expect(Number.isNaN(monthIndex('CURRENT_DATE'))).toBe(true);
  });

  it('evidenceMentions matches whole names, keys, and names without a vendor prefix', () => {
    expect(evidenceMentions('ECS Fargate; Docker Compose', 'Amazon ECS', { name: 'Amazon ECS' })).toBe(true);
    expect(evidenceMentions('JavaScript page', 'java', { name: 'Java' })).toBe(false);
    expect(evidenceMentions('C++ packet analysis', 'C++', { name: 'C++' })).toBe(true);
    expect(evidenceMentions('', 'java', { name: 'Java' })).toBe(false);
  });
});

describe('planSync card names, added links and part-of-job months', () => {
  const master = parseMasterResume([
    'Experience',
    '[1] Acme (01/2020 – 12/2020)',
    'Engineer',
    'Trained a [skill:CNN] and wrote [skill:PHP] reports.',
    '[2] Older Co (01/1999 – 12/2002)',
    'Engineer',
    'Built [skill:Java] services.',
    'Education',
  ]);
  const current = () => ({
    jobs: [
      { employer: 'Acme', role: 'Engineer', start: '01/2020', end: '12/2020', Description: '', skillIDs: ['cnn', 'tls', 'Bash'] },
      { employer: 'Older Co', role: 'Engineer', start: '01/1999', end: '12/2002', Description: '', skillIDs: ['java', 'Bash'] },
    ],
    skills: { cnn: skill('CNN'), tls: skill('TLS'), Bash: skill('Bash'), java: skill('Java') },
    education: {}, categories: {}, enrichedJobs: [], meta: {},
  });
  const config = {
    skillNames: { cnn: 'Convolutional Neural Networks (CNN)' },
    removeSkills: ['TLS'],
    removeLinks: [{ skill: 'Bash', jobs: ['Older Co'], reason: 'not recorded' }],
    addLinks: [{ skill: 'Git', jobs: ['Acme', 'Older Co'], reason: 'repositories' }],
    linkMonths: [{ job: 'Acme', skill: 'PHP', months: 6, reason: 'half the job' }],
  };
  const run = (data = current(), settings = config) => planSync({ master, catalog: { engagements: [], projects: [] }, current: data, config: settings });
  const jobNamed = (result, name) => result.data.jobs.find((j) => j.employer === name);

  it('renames a card and writes the new name in the description, and finds it again next run', () => {
    const first = run();
    expect(first.data.skills.cnn.name).toBe('Convolutional Neural Networks (CNN)');
    expect(jobNamed(first, 'Acme').Description).toContain('[Convolutional Neural Networks (CNN)]');
    const second = run({ ...current(), ...first.data });
    expect(Object.keys(second.data.skills).filter((key) => /cnn/i.test(key))).toEqual(['cnn']);
    expect(second.report.renamedSkills).toEqual([]);
  });

  it('gives a renamed card a slug key when its key was its old name, and moves its links', () => {
    const data = current();
    data.skills.MCP = skill('MCP');
    data.jobs[0].skillIDs.push('MCP');
    data.categories = { ai: { name: 'AI', skillIDs: ['MCP', 'cnn'] } };
    const result = run(data, { skillNames: { MCP: 'Model Context Protocol (MCP)' } });
    expect(result.data.skills.MCP).toBeUndefined();
    expect(result.data.skills.mcp.name).toBe('Model Context Protocol (MCP)');
    expect(jobNamed(result, 'Acme').skillIDs).toContain('mcp');
    expect(result.data.categories.ai.skillIDs).toEqual(['mcp', 'cnn']);
    expect(result.report.problems).toEqual([]);
  });

  it('drops an unwanted card with its links, and a link a rule removes', () => {
    const result = run();
    expect(result.data.skills.tls).toBeUndefined();
    expect(jobNamed(result, 'Acme').skillIDs).not.toContain('tls');
    expect(jobNamed(result, 'Acme').skillIDs).toContain('Bash');
    expect(jobNamed(result, 'Older Co').skillIDs).not.toContain('Bash');
  });

  it('removes a link from the education entries a rule names', () => {
    const data = current();
    data.education = { 0: { degree: 'PhD, Media Arts', skillIDs: ['Bash', 'java'] }, 1: { degree: 'MS, Computer Science', skillIDs: ['Bash'] } };
    const result = run(data, { removeLinks: [{ skill: 'Bash', degrees: ['PhD', 'BA'] }] });
    expect(result.data.education[0].skillIDs).toEqual(['java']);
    expect(result.data.education[1].skillIDs).toEqual(['Bash']);
    expect(result.report.problems.join('\n')).toMatch(/on degree "BA": no such degree/);
  });

  it('adds a backed link to each named job, creating the card once', () => {
    const result = run();
    expect(result.data.skills.Git).toMatchObject({ name: 'Git' });
    expect(jobNamed(result, 'Acme').skillIDs).toContain('Git');
    expect(jobNamed(result, 'Older Co').skillIDs).toContain('Git');
    expect(result.report.newSkills.filter((name) => name === 'Git')).toHaveLength(1);
    expect(result.report.problems).toEqual([]);
  });

  it('records months for a skill used for part of a job, only where the skill is linked', () => {
    const result = run();
    expect(jobNamed(result, 'Acme').skillMonths).toEqual({ PHP: 6 });
    expect(jobNamed(result, 'Older Co').skillMonths).toBeUndefined();
    const bad = run(current(), { linkMonths: [{ job: 'Older Co', skill: 'PHP', months: 6 }, { job: 'Nowhere', skill: 'Java', months: 3 }] });
    expect(jobNamed(bad, 'Older Co').skillMonths).toBeUndefined();
    expect(bad.report.problems.join('\n')).toMatch(/"PHP" is not linked to Older Co/);
    expect(bad.report.problems.join('\n')).toMatch(/"Nowhere": the master has no such job/);
  });
});

describe('skill definitions', () => {
  const plan = (skill_definitions, edit = () => {}) => {
    const cur = current();
    edit(cur.skills);
    return planSync({ current: cur, master: MASTER, catalog: { ...CATALOG, ...(skill_definitions && { skill_definitions }) }, config: CONFIG });
  };

  it('puts a definition on the matching skill, ignoring case, and keeps it through the write path', () => {
    const { data, report, changed } = plan({ TERRAFORM: '  Infrastructure\n as code. ', Nonesuch: 'x' });
    expect(data.skills.Terraform.definition).toBe('Infrastructure as code.');
    expect(normalizeResumeData(data).skills.Terraform.definition).toBe('Infrastructure as code.');
    expect(report.definitions).toMatchObject({ added: ['Terraform'], unmatched: ['Nonesuch'] });
    expect(changed).toBe(true);
    expect(formatSyncReport(report)).toContain('no such skill: Nonesuch');
  });

  it('reports a changed definition and removes one the catalog dropped', () => {
    const { data, report } = plan({ Terraform: 'New.' }, (skills) => {
      skills.Terraform.definition = 'Old.';
      skills.Bash.definition = 'Gone.';
    });
    expect(data.skills.Terraform.definition).toBe('New.');
    expect(data.skills.Bash).not.toHaveProperty('definition');
    expect(report.definitions).toMatchObject({ changed: ['Terraform'], removed: ['Bash'] });
  });

  it('leaves definitions alone when the catalog has no skill_definitions', () => {
    const { data } = plan(null, (skills) => { skills.Terraform.definition = 'Kept.'; });
    expect(data.skills.Terraform.definition).toBe('Kept.');
  });
});
