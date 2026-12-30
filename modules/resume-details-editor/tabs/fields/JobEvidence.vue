<template>
  <section v-if="info.available || loadError" class="rde-section rde-evidence">
    <p v-if="loadError" class="rde-evidence-status error" role="alert">{{ loadError }}</p>
    <div v-for="item in items" :key="item.row" class="rde-evidence-row">
      <label :for="`rde-evidence-${item.index}`" class="rde-evidence-label">Evidence<template v-if="item.row">: {{ item.row }}</template></label>
      <textarea
        :id="`rde-evidence-${item.index}`"
        :name="`evidence-${item.index}`"
        class="rde-evidence-text"
        rows="5"
        placeholder="What you did on this job, and with which tools"
        :value="item.draft"
        :disabled="saving"
        @input="setDraft(item.row, $event.target.value)"
      />
      <div class="rde-evidence-actions">
        <button type="button" class="rde-evidence-save" :disabled="saving || !item.dirty || !item.draft.trim()" @click="save(item)">Save evidence</button>
        <span class="rde-evidence-status" :class="{ error: status.error }" role="status">{{ status.row === item.row && status.text ? status.text : item.dirty ? 'Not saved yet' : '' }}</span>
      </div>
    </div>
    <p v-if="info.available" class="rde-evidence-note">
      <template v-if="info.shared">Shared by every {{ info.jobName }} client. </template>Saved in jobs_skills_map.yaml. Not printed in any résumé.
    </p>
  </section>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { getJobEvidence, saveJobEvidence } from '@/modules/api/resumeManagerApi.mjs';
import { reportError } from '@/modules/utils/errorReporting.mjs';

const props = defineProps({
  resumeId: { type: String, default: '' },
  jobIndex: { type: Number, default: null }
});

const info = ref({ available: false });
const loadError = ref('');
const saving = ref(false);
const status = reactive({ row: '', text: '', error: false });
/** Unsaved text by "job row", kept while the tab is open so switching jobs loses nothing. */
const drafts = reactive({});
const draftKey = (row) => `${props.resumeId} ${props.jobIndex} ${row}`;
const normal = (text) => text.replace(/\s+/g, ' ').trim();

const items = computed(() => (info.value.rows ?? []).map(({ row, text }, index) => {
  const draft = drafts[draftKey(row)] ?? text;
  return { row, text, index, draft, dirty: normal(draft) !== normal(text) };
}));

function setStatus(row = '', text = '', error = false) {
  Object.assign(status, { row, text, error });
}

function setDraft(row, text) {
  drafts[draftKey(row)] = text;
  setStatus();
}

watch(() => [props.resumeId, props.jobIndex], async ([id, index]) => {
  info.value = { available: false };
  loadError.value = '';
  setStatus();
  if (!id || id === 'default' || index == null) return;
  try {
    const loaded = await getJobEvidence(id, index);
    if (id === props.resumeId && index === props.jobIndex) info.value = loaded;
  } catch (error) {
    reportError(error, '[JobEvidence] Load failed', 'Showing the error above the skills; skills stay editable');
    if (id === props.resumeId && index === props.jobIndex) loadError.value = `Evidence could not be loaded: ${error.message}`;
  }
}, { immediate: true });

async function save(item) {
  const { resumeId, jobIndex } = props;
  const key = draftKey(item.row);
  saving.value = true;
  try {
    const saved = await saveJobEvidence(resumeId, jobIndex, { row: item.row, text: item.draft, previous: item.text });
    delete drafts[key];
    if (resumeId === props.resumeId && jobIndex === props.jobIndex) {
      info.value = saved;
      setStatus(item.row, 'Saved');
    }
  } catch (error) {
    reportError(error, '[JobEvidence] Save failed', 'Keeping the unsaved text in the field');
    if (resumeId === props.resumeId && jobIndex === props.jobIndex) setStatus(item.row, `Not saved: ${error.message}`, true);
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.rde-evidence { margin-bottom: 12px; }
.rde-evidence-row { margin-bottom: 8px; }
.rde-evidence-label { display: block; margin-bottom: 4px; font-size: 0.85rem; }
.rde-evidence-text { width: 100%; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; padding: 6px 10px; color: #e0e0e0; font-size: 0.9rem; resize: vertical; box-sizing: border-box; font-family: Arial, sans-serif; }
.rde-evidence-actions { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
.rde-evidence-save { padding: 5px 12px; border: 1px solid rgba(255,255,255,0.3); border-radius: 4px; background: rgba(255,255,255,0.12); color: #e0e0e0; font-size: 0.85rem; cursor: pointer; }
.rde-evidence-save:disabled { opacity: 0.45; cursor: default; }
.rde-evidence-status, .rde-evidence-note { font-size: 0.8rem; color: #b0b0b0; margin: 0; }
.rde-evidence-status.error { color: #ff9a9a; }
</style>
