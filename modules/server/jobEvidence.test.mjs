// @vitest-environment node
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readJobEvidence, readJobsMapSettings, writeJobEvidence } from './jobEvidence.mjs';

const MAP = `# header comment
jobs:

  # ── Portfolio ──
  - key: pipeline
    display: "pipeline (portfolio)"
    bullet: >-
      pipeline (07/2026 – Present) — [skill:Python]
      (example.test/pipeline)
    evidence:
      tracker: >-
        Python and
        SQLite.
      "mail, sorter": >-
        Z3.

  - key: acme
    display: "Acme"
    bullet: >-
      Acme (05/2023 – 12/2023) — Kafka.   # part of the text
    evidence: >-
      Kafka; Airflow.

  - key: group
    display: "Group (co-founder)"
    heading: "Group"
    bullets:
      # dates are estimates
      - >-
        Client One (12/2002 – 12/2003) — Java.

  # a note after the last job
skill_categories:
  Python: Languages
`;

let dir;
let file;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evidence-'));
  file = path.join(dir, 'map.yaml');
  await fs.writeFile(file, MAP);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));
const text = () => fs.readFile(file, 'utf-8');

describe('job evidence in jobs_skills_map.yaml', () => {
  it('reads one text, several rows, a shared job, and nothing', async () => {
    expect(await readJobEvidence(file, 'Acme')).toEqual({ jobName: 'Acme', shared: false, rows: [{ row: '', text: 'Kafka; Airflow.' }] });
    expect((await readJobEvidence(file, 'pipeline')).rows).toEqual([{ row: 'tracker', text: 'Python and SQLite.' }, { row: 'mail, sorter', text: 'Z3.' }]);
    expect(await readJobEvidence(file, 'Client One')).toEqual({ jobName: 'Group', shared: true, rows: [{ row: '', text: '' }] });
    expect(await readJobEvidence(file, 'Client')).toBeNull();
  });

  it('replaces only that text, and putting it back restores the file exactly', async () => {
    const odd = 'New: "quoted" # not a comment, {x} [y] — é';
    await writeJobEvidence(file, { employer: 'Acme', text: `  ${odd}\n `, previous: 'Kafka; Airflow.' });
    expect(await text()).toBe(MAP.replace('Kafka; Airflow.', odd));
    await writeJobEvidence(file, { employer: 'Acme', text: 'Kafka; Airflow.', previous: odd });
    expect(await text()).toBe(MAP);
    await writeJobEvidence(file, { employer: 'pipeline', row: 'mail, sorter', text: 'Z3 solver.', previous: 'Z3.' });
    expect(await text()).toBe(MAP.replace('Z3.', 'Z3 solver.'));
  });

  it('adds evidence to a job that has none, before the comments that follow it', async () => {
    const long = 'word '.repeat(30).trim();
    const saved = await writeJobEvidence(file, { employer: 'Client One', text: long, previous: '' });
    expect(saved.rows).toEqual([{ row: '', text: long }]);
    const after = await text();
    expect(after).toContain('— Java.\n    evidence: >-\n      word word');
    expect(after.split('\n').every((line) => line.length <= 78)).toBe(true);
    expect(after).toContain('\n\n  # a note after the last job\nskill_categories:');
  });

  it.each([
    [{ employer: 'Acme', text: 'x', previous: 'older text' }, 409],
    [{ employer: 'Acme', text: '  ', previous: 'Kafka; Airflow.' }, 400],
    [{ employer: 'Acme', text: 'x'.repeat(8001), previous: 'Kafka; Airflow.' }, 400],
    [{ employer: 'Acme', row: 'nope', text: 'x', previous: '' }, 404],
    [{ employer: 'pipeline', text: 'x', previous: '' }, 404],
    [{ employer: 'Nobody', text: 'x', previous: '' }, 404],
  ])('refuses %j with %i and leaves the file alone', async (edit, status) => {
    await expect(writeJobEvidence(file, edit)).rejects.toMatchObject({ statusCode: status });
    expect(await text()).toBe(MAP);
  });

  it('is off without the settings, and expands ~', async () => {
    const config = path.join(dir, 'config.json');
    expect(await readJobsMapSettings(config, dir)).toBeNull();
    await fs.writeFile(config, '{"resumeId":"r"}');
    expect(await readJobsMapSettings(config, dir)).toBeNull();
    await fs.writeFile(config, '{"resumeId":"r","jobsMapPath":"~/a.yaml"}');
    expect(await readJobsMapSettings(config, dir)).toEqual({ resumeId: 'r', filePath: path.join(os.homedir(), 'a.yaml') });
  });
});
