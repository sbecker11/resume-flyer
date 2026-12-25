import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import EducationTab from './EducationTab.vue';

const education = () => ({
    bsc: { index: 0, degree: 'BS', institution: 'MIT', start: '1990-01-01', end: '1997-12-31', description: '', skillIDs: ['cv', 'dsp'] },
    ms: { index: 1, degree: 'MS', institution: 'BYU', start: '1987/01', end: '1990', description: '', skillIDs: ['graphics'] },
});

async function mountTab() {
    const w = mount(EducationTab, { props: { data: education() } });
    await nextTick();
    return w;
}

describe('EducationTab.vue', () => {
    it('opening the tab, or reloading the same data, is not an edit', async () => {
        const w = await mountTab();
        await w.setProps({ data: education() });
        await nextTick();
        expect(w.emitted('update:data')).toBeUndefined();
    });

    it('an edit changes only its own field: skill links, keys and date text are kept', async () => {
        const w = await mountTab();
        await w.findAll('input[placeholder="Stanford University"]')[0].setValue('MIT Media Lab');
        const expected = education();
        expected.bsc.institution = 'MIT Media Lab';
        expect(w.emitted('update:data').at(-1)[0]).toEqual(expected);
    });

    it('an edited date keeps the separator the entry already used', async () => {
        const w = await mountTab();
        await w.findAll('input.rde-date-input')[0].setValue('1991');
        const saved = w.emitted('update:data').at(-1)[0];
        expect(saved.bsc.start).toBe('1991-01-01');
        expect(saved.bsc.end).toBe('1997-12-31');
        expect(saved.bsc.skillIDs).toEqual(['cv', 'dsp']);
    });
});
