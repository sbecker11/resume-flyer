import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/modules/api/resumeManagerApi.mjs', () => ({ getJobEvidence: vi.fn(), saveJobEvidence: vi.fn() }));
vi.mock('@/modules/utils/errorReporting.mjs', () => ({ reportError: vi.fn() }));
const { getJobEvidence, saveJobEvidence } = await import('@/modules/api/resumeManagerApi.mjs');
const { default: JobEvidence } = await import('./JobEvidence.vue');

const evidence = (text, extra = {}) => ({ available: true, jobName: 'Acme', shared: false, rows: [{ row: '', text }], ...extra });
async function open(props = {}) {
  const w = mount(JobEvidence, { props: { resumeId: 'r', jobIndex: 0, ...props } });
  await flushPromises();
  return w;
}

describe('JobEvidence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getJobEvidence.mockImplementation(async (_id, index) => evidence(`Job ${index}.`));
  });

  it('shows nothing where evidence is not available', async () => {
    getJobEvidence.mockResolvedValue({ available: false });
    expect((await open()).find('textarea').exists()).toBe(false);
  });

  it('saves an edit with the text it started from', async () => {
    const w = await open();
    expect(w.find('button').element.disabled).toBe(true);
    await w.find('textarea').setValue('Kafka.');
    expect(w.text()).toContain('Not saved yet');
    saveJobEvidence.mockResolvedValue(evidence('Kafka.'));
    await w.find('button').trigger('click');
    await flushPromises();
    expect(saveJobEvidence).toHaveBeenCalledWith('r', 0, { row: '', text: 'Kafka.', previous: 'Job 0.' });
    expect(w.text()).toContain('Saved');
    expect(w.find('button').element.disabled).toBe(true);
  });

  it('keeps the text when a save is refused, and when switching jobs', async () => {
    const w = await open();
    await w.find('textarea').setValue('Draft.');
    saveJobEvidence.mockRejectedValue(new Error('changed'));
    await w.find('button').trigger('click');
    await flushPromises();
    expect(w.text()).toContain('Not saved: changed');
    await w.setProps({ jobIndex: 1 });
    await flushPromises();
    expect(w.find('textarea').element.value).toBe('Job 1.');
    await w.setProps({ jobIndex: 0 });
    await flushPromises();
    expect(w.find('textarea').element.value).toBe('Draft.');
  });

  it('says when a parent job shares its evidence', async () => {
    getJobEvidence.mockResolvedValue(evidence('x', { jobName: 'Group', shared: true }));
    expect((await open()).text()).toContain('Shared by every Group client');
  });
});
