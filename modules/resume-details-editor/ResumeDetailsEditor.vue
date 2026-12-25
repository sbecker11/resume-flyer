<template>
  <Teleport to="body">
    <div v-if="isOpen" class="rde-overlay" @click.self="onOverlayClick">
      <div
        ref="modalRef"
        class="rde-modal"
        :style="modalStyle"
        @keydown="onModalTabNavigate"
      >
        <div
          class="rde-header rde-drag-handle"
          @pointerdown="startDrag"
        >
          <div class="rde-title">Resume Details</div>
          <div class="rde-subtitle" :title="resumeId">{{ resumeName || resumeId }}</div>
        </div>

        <div v-if="!canPersistToServer" class="rde-static-mode-banner" role="status">
          Static mode: edits are allowed, but saves are session-local only (not persisted to backend).
        </div>
        <div v-if="masterLock" class="rde-static-mode-banner rde-master-lock-banner" role="status">
          This résumé is generated from the master résumé. Employer, title, dates and descriptions are read-only here,
          and jobs cannot be added, deleted or re-parsed. Skill links, skill URLs, categories and project links stay editable.
          <template v-if="masterLock.hint"><br />{{ masterLock.hint }}</template>
        </div>

        <div class="rde-tabs" role="tablist" aria-label="Resume details sections">
          <button
            v-for="t in tabs"
            :key="t.id"
            type="button"
            class="rde-tab"
            role="tab"
            tabindex="-1"
            :aria-selected="activeTab === t.id"
            :data-rde-tab-id="t.id"
            :class="{ active: activeTab === t.id }"
            :disabled="saving || reparsing || restoring || otherSectionsAutosaving || fieldAutosaving"
            @click="selectTab(t.id)"
          >
            {{ t.label }}
          </button>
        </div>

        <div class="rde-body">
          <MetaTab
            v-if="activeTab === 'meta'"
            :meta="meta"
            @update:meta="onMetaUpdate"
            @autosave="onMetaAutosave"
          />
          <OtherSectionsTab
            v-if="activeTab === 'other-sections'"
            :data="otherSections"
            @update:data="onOtherSectionsUpdate"
            @autosave="onOtherSectionsAutosave"
          />
          <EducationTab
            v-if="activeTab === 'education'"
            :data="education"
            :scroll-to-entry-key="educationScrollKey"
            @update:data="onEducationUpdate"
            @autosave="onEducationAutosave"
          />
          <JobsTab
            v-if="activeTab === 'resume-jobs'"
            ref="jobsTabRef"
            :resume-id="resumeId"
            :reload-nonce="reloadNonce"
            :selected-job-index="sharedJobIndex"
            :master-locked="Boolean(masterLock)"
            @update:selected-job-index="sharedJobIndex = $event"
            @saved="onJobsSaved"
            @open-skills-for-job="openSkillsForJob"
            @open-education-for-job="onOpenEducationForJob"
            @content-ready="onResumeJobsOrSkillsPanelReady"
          />
          <SkillsTab
            v-if="activeTab === 'job-skills'"
            ref="skillsTabRef"
            :resume-id="resumeId"
            :reload-nonce="reloadNonce"
            :selected-job-index="sharedJobIndex"
            @update:selected-job-index="sharedJobIndex = $event"
            @saved="onSkillsSaved"
            @content-ready="onResumeJobsOrSkillsPanelReady"
          />
          <SkillJobsTab
            v-if="activeTab === 'skill-jobs'"
            :resume-id="resumeId"
            :reload-nonce="reloadNonce"
            @content-ready="onResumeJobsOrSkillsPanelReady"
            @saved="onSkillsSaved"
          />
        </div>

        <div v-if="reparsing || reparseOutput" class="rde-parser-output-wrap">
          <textarea
            class="rde-parser-output"
            v-model="reparseOutput"
            readonly
            rows="10"
            spellcheck="false"
            ref="reparseTextareaRef"
          ></textarea>
        </div>

        <div class="rde-footer">
          <button type="button" class="rde-btn cancel" @click="cancel">Cancel</button>
          <button
            type="button"
            class="rde-btn restore"
            @click="openRestoreHistory"
            :disabled="restoreButtonDisabled"
            :title="restoreButtonTitle"
          >
            {{ restoring ? 'Restoring…' : 'Restore previous' }}
          </button>
          <button
            type="button"
            class="rde-btn reparse"
            @click="requestReparse"
            :disabled="reparseButtonDisabled"
            :title="reparseButtonTitle"
          >
            {{ reparsing ? 'Reparsing…' : 'Reparse…' }}
          </button>
          <div class="rde-save-wrap">
            <button
              type="button"
              class="rde-btn save"
              @click="save"
              :disabled="saveButtonDisabled"
              :title="saveButtonTitle"
            >
              {{ saving ? 'Saving…' : 'Save' }}
            </button>
            <div v-if="!canPersistToServer && !saving" class="rde-save-session-hint">session only</div>
          </div>
        </div>

        <div
          v-if="showReparseWarning"
          class="rde-confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rde-reparse-warning-title"
        >
          <div class="rde-confirm-card">
            <h2 id="rde-reparse-warning-title" class="rde-confirm-title">Reparse this resume?</h2>
            <p class="rde-confirm-copy">
              This deletes the jobs, skills, and other data gathered for this resume in the app and reloads them from the original file. Edits made here will be overwritten.
            </p>
            <p class="rde-confirm-copy">
              A dated backup of the current data is saved first. Use Restore previous to put a backup back.
            </p>
            <div class="rde-confirm-actions">
              <button type="button" class="rde-btn cancel" @click="showReparseWarning = false">Cancel</button>
              <button type="button" class="rde-btn reparse" @click="confirmReparse">Reparse anyway</button>
            </div>
          </div>
        </div>

        <div
          v-if="showRestoreHistory"
          class="rde-confirm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rde-restore-title"
        >
          <div class="rde-confirm-card">
            <h2 id="rde-restore-title" class="rde-confirm-title">Restore a previous backup</h2>
            <p class="rde-confirm-copy">
              The previous resume data is saved each time a reparse or a master sync succeeds. Restoring a backup puts those files back and saves the current data as a new backup first.
            </p>
            <p v-if="historyLoading" class="rde-confirm-copy">Loading backups…</p>
            <p v-if="historyError" class="rde-confirm-copy rde-confirm-error">{{ historyError }}</p>
            <p v-if="!historyLoading && !historyError && historyEntries.length === 0" class="rde-confirm-copy">
              No backups yet. A backup is created each time a reparse or a master sync succeeds.
            </p>
            <ul v-if="!historyLoading && historyEntries.length" class="rde-history-list">
              <li v-for="entry in historyEntries" :key="entry.id" class="rde-history-row">
                <div class="rde-history-meta">
                  <div>{{ formatBackupWhen(entry.createdAt) }}</div>
                  <div class="rde-history-reason">{{ backupReasonLabel(entry.reason) }}</div>
                </div>
                <button
                  type="button"
                  class="rde-btn restore"
                  :disabled="restoring"
                  @click="restoreBackup(entry.id)"
                >
                  Restore
                </button>
              </li>
            </ul>
            <div class="rde-confirm-actions">
              <button type="button" class="rde-btn cancel" :disabled="restoring" @click="showRestoreHistory = false">Close</button>
            </div>
          </div>
        </div>

        <!-- Resize handles: edges and corner (no top to avoid conflicting with drag) -->
        <div class="rde-resize-handle rde-resize-left" @pointerdown="startResize($event, 'w')" title="Resize from left" />
        <div class="rde-resize-handle rde-resize-right" @pointerdown="startResize($event, 'e')" title="Resize from right" />
        <div class="rde-resize-handle rde-resize-bottom" @pointerdown="startResize($event, 's')" title="Resize from bottom" />
        <div class="rde-resize-handle rde-resize-corner" @pointerdown="startResize($event, 'se')" title="Resize" />
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, shallowRef, computed, watch, nextTick } from 'vue';
import { hasServer } from '@/modules/core/hasServer.mjs';
import MetaTab from './tabs/MetaTab.vue';
import OtherSectionsTab from './tabs/OtherSectionsTab.vue';
import EducationTab from './tabs/EducationTab.vue';
import JobsTab from './tabs/JobsTab.vue';
import SkillsTab from './tabs/SkillsTab.vue';
import SkillJobsTab from './tabs/SkillJobsTab.vue';
import * as api from './api.mjs';
import {
  listReparseHistory,
  reparseResumeWithParserStream,
  restoreReparseHistory
} from '@/modules/api/resumeManagerApi.mjs';
import { reportError } from '@/modules/utils/errorReporting.mjs';
import * as savedPayload from './savedPayload.mjs';
import { backupReasonLabel } from './backupLabels.mjs';

const MIN_WIDTH = 320;
const MIN_HEIGHT = 240;

const props = defineProps({
  /** Name shown in the header; the id is a folder name. */
  resumeName: { type: String, default: '' },
  isOpen: { type: Boolean, default: false },
  resumeId: { type: String, default: '' },
  /** When opening, show this tab first (e.g. 'job-skills' when opened from edit icon). */
  initialTab: { type: String, default: 'meta' },
  /** When opening on Job skills tab, preselect this job index (0-based). */
  initialJobIndex: { type: Number, default: null },
  /** When opening on Education tab, scroll to this entry key (education.json object key). */
  initialEducationKey: { type: String, default: '' },
});

const emit = defineEmits(['close', 'saved']);

const tabs = [
  { id: 'meta', label: 'Meta' },
  { id: 'other-sections', label: 'Other sections' },
  { id: 'resume-jobs', label: 'Resume jobs' },
  { id: 'job-skills', label: 'Job skills' },
  { id: 'skill-jobs', label: 'Skill jobs' },
  { id: 'education', label: 'Education' }
];

const activeTab = ref('meta');
/** Shared 0-based job index for Resume jobs + Job skills tabs (kept in sync when switching tabs). */
const sharedJobIndex = ref(null);
const meta = shallowRef({});
const otherSections = shallowRef({});
const education = shallowRef({});
const saving = ref(false);
const reparsing = ref(false);
const restoring = ref(false);
const showReparseWarning = ref(false);
const showRestoreHistory = ref(false);
const historyEntries = ref([]);
const historyLoading = ref(false);
const historyError = ref('');
const canPersistToServer = hasServer();
const canEdit = true;
const reloadNonce = ref(0);
/** Passed to EducationTab to scroll/highlight an entry (from Jobs tab "Skills" on education row or external open). */
const educationScrollKey = ref('');

const jobsTabRef = ref(null);
const skillsTabRef = ref(null);
const otherSectionsAutosaving = ref(false);
const fieldAutosaving = ref(false);
const reparseOutput = ref('');
const reparseTextareaRef = ref(null);
let reparseAbortController = null;

// Pending edits (only save what changed)
const pendingMeta = shallowRef(null);
const pendingOtherSections = shallowRef(null);
const pendingEducation = shallowRef(null);

// Modal dimensions and position (center-based with drag offset)
const modalRef = ref(null);
const modalWidth = ref(720);
const modalHeight = ref(560);
const dragOffset = ref({ x: 0, y: 0 });
const isDragging = ref(false);
const isResizing = ref(false);
/** Ignore next overlay click so resize/drag mouseup doesn't close modal */
const ignoreNextOverlayClick = ref(false);
let dragStart = { x: 0, y: 0, ox: 0, oy: 0 };
let resizeStart = { x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0 };
/** Corner resize: only apply after pointer moved this many px to reduce sensitivity */
const RESIZE_CORNER_THRESHOLD = 6;

function getViewportMaxSize() {
  return { w: window.innerWidth, h: window.innerHeight };
}

/** Clamp drag offset so modal stays fully inside viewport */
function clampDragOffset() {
  const v = getViewportMaxSize();
  const halfW = modalWidth.value / 2;
  const halfH = modalHeight.value / 2;
  const maxX = v.w / 2 - halfW;
  const maxY = v.h / 2 - halfH;
  dragOffset.value = {
    x: Math.max(-maxX, Math.min(maxX, dragOffset.value.x)),
    y: Math.max(-maxY, Math.min(maxY, dragOffset.value.y))
  };
}

/** Clamp size so modal fits in viewport and enforce min size */
function clampSize() {
  const v = getViewportMaxSize();
  const centerX = window.innerWidth / 2 + dragOffset.value.x;
  const centerY = window.innerHeight / 2 + dragOffset.value.y;
  const maxW = Math.min(v.w, Math.min(centerX * 2, (v.w - centerX) * 2));
  const maxH = Math.min(v.h, Math.min(centerY * 2, (v.h - centerY) * 2));
  modalWidth.value = Math.max(MIN_WIDTH, Math.min(modalWidth.value, maxW));
  modalHeight.value = Math.max(MIN_HEIGHT, Math.min(modalHeight.value, maxH));
  clampDragOffset();
}

const modalStyle = computed(() => ({
  width: `${modalWidth.value}px`,
  height: `${modalHeight.value}px`,
  transform: `translate(calc(-50% + ${dragOffset.value.x}px), calc(-50% + ${dragOffset.value.y}px))`
}));

function isRdeModalFocusable(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
  if (el.hasAttribute('disabled')) return false;
  if (el.getAttribute('tabindex') === '-1') return false;
  const tag = el.tagName;
  if (tag === 'INPUT' && el.type === 'hidden') return false;
  if (!['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return false;
  const s = getComputedStyle(el);
  if (s.visibility === 'hidden' || s.display === 'none') return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 && r.height <= 0) return false;
  return true;
}

/**
 * Focusables in tree/document order under `root` (matches reading order when markup follows layout).
 */
function walkFocusablesInDocumentOrder(root) {
  if (!root) return [];
  const list = [];
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode(node) {
        if (node.nodeType !== Node.ELEMENT_NODE) return NodeFilter.FILTER_SKIP;
        const tag = node.tagName;
        if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) {
          if (isRdeModalFocusable(node)) return NodeFilter.FILTER_ACCEPT;
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      }
    }
  );
  let n = walker.nextNode();
  while (n) {
    list.push(n);
    n = walker.nextNode();
  }
  return list;
}

/**
 * Content + footer: DOM order in .rde-body, then parser output (if shown), then footer (through Save).
 * Section tab buttons use tabindex=-1. Tab from Save switches section and focuses the next panel’s first
 * field. Last panel’s Save wraps to Meta’s first field. See onModalTabNavigate.
 */
function collectContentFocusablesReadingOrder(modalEl) {
  const parts = [];
  const body = modalEl.querySelector('.rde-body');
  if (body) parts.push(...walkFocusablesInDocumentOrder(body));
  const parserWrap = modalEl.querySelector('.rde-parser-output-wrap');
  if (parserWrap) parts.push(...walkFocusablesInDocumentOrder(parserWrap));
  const footer = modalEl.querySelector('.rde-footer');
  if (footer) parts.push(...walkFocusablesInDocumentOrder(footer));
  return parts;
}

function isTabStripButton(el) {
  return Boolean(el?.classList?.contains('rde-tab') && el.closest?.('.rde-tabs'));
}

function isInsideRdeSkillGrid(el) {
  return Boolean(el?.closest?.('.rde-skill-grid'));
}

function focusLastContentFocusable(modalEl) {
  const list = collectContentFocusablesReadingOrder(modalEl);
  if (!list.length) return;
  const last = list[list.length - 1];
  try {
    last.focus({ preventScroll: false });
  } catch {
    last.focus();
  }
}

function onModalTabNavigate(e) {
  if (e.key !== 'Tab' || !props.isOpen) return;
  const modal = modalRef.value;
  if (!modal?.contains(document.activeElement)) return;

  const active = document.activeElement;
  // Job skills / skill grid: SkillsTab may handle Tab (letter-cycle). Otherwise native Tab within grid;
  // from the last grid focusable, forward Tab must reach footer (browser order can skip it).
  if (activeTab.value === 'job-skills' && isInsideRdeSkillGrid(active) && !isTabStripButton(active)) {
    const grid = active.closest('.rde-skill-grid');
    if (grid && modal.contains(grid)) {
      const gridFocusables = walkFocusablesInDocumentOrder(grid);
      if (gridFocusables.length) {
        if (e.shiftKey && gridFocusables[0] === active) {
          e.preventDefault();
          const fullList = collectContentFocusablesReadingOrder(modal);
          const gi = fullList.indexOf(active);
          if (gi > 0) {
            try {
              fullList[gi - 1].focus({ preventScroll: false });
            } catch {
              fullList[gi - 1].focus();
            }
          }
          return;
        }
        if (!e.shiftKey && gridFocusables[gridFocusables.length - 1] === active) {
          e.preventDefault();
          const footer = modal.querySelector('.rde-footer');
          const footerList = footer ? walkFocusablesInDocumentOrder(footer) : [];
          if (footerList.length) {
            try {
              footerList[0].focus({ preventScroll: false });
            } catch {
              footerList[0].focus();
            }
          }
          return;
        }
      }
    }
    return;
  }

  const contentList = collectContentFocusablesReadingOrder(modal);
  const onStrip = isTabStripButton(active);

  /**
   * Section tab buttons use tabindex=-1 and are not in the Tab cycle. Order is panel body → parser (if any)
   * → footer through Save; Tab from Save runs selectTab(next) and focuses that panel’s first field.
   */
  if (e.shiftKey) {
    if (onStrip) {
      const stripId = active.getAttribute('data-rde-tab-id');
      const curIdx = stripId ? tabs.findIndex((t) => t.id === stripId) : -1;
      if (curIdx < 0) return;
      e.preventDefault();
      if (curIdx > 0) {
        const prevId = tabs[curIdx - 1].id;
        void (async () => {
          await selectTab(prevId);
          if (!props.isOpen || activeTab.value !== prevId) return;
          await nextTick();
          await nextTick();
          const m = modalRef.value;
          if (m) focusLastContentFocusable(m);
        })();
        return;
      }
      const lastId = tabs[tabs.length - 1].id;
      void (async () => {
        await selectTab(lastId);
        if (!props.isOpen || activeTab.value !== lastId) return;
        await nextTick();
        await nextTick();
        const m = modalRef.value;
        if (m) focusLastContentFocusable(m);
      })();
      return;
    }

    const idx = contentList.indexOf(active);
    if (idx > 0) {
      e.preventDefault();
      contentList[idx - 1].focus();
      return;
    }
    if (idx === 0) {
      e.preventDefault();
      const curIdx = tabs.findIndex((t) => t.id === activeTab.value);
      if (curIdx <= 0) {
        const lastId = tabs[tabs.length - 1].id;
        void (async () => {
          await selectTab(lastId);
          if (!props.isOpen || activeTab.value !== lastId) return;
          await nextTick();
          await nextTick();
          const m = modalRef.value;
          if (m) focusLastContentFocusable(m);
        })();
        return;
      }
      const prevId = tabs[curIdx - 1].id;
      void (async () => {
        await selectTab(prevId);
        if (!props.isOpen || activeTab.value !== prevId) return;
        await nextTick();
        await nextTick();
        const m = modalRef.value;
        if (m) focusLastContentFocusable(m);
      })();
    }
    return;
  }

  // Forward Tab
  if (onStrip) {
    const stripId = active.getAttribute('data-rde-tab-id');
    if (!stripId) return;
    e.preventDefault();
    void (async () => {
      await selectTab(stripId);
      if (!props.isOpen || activeTab.value !== stripId) return;
      scheduleFocusTopLeftAfterTabChange();
    })();
    return;
  }

  const idx = contentList.indexOf(active);
  if (idx < 0) return;
  if (idx < contentList.length - 1) {
    e.preventDefault();
    contentList[idx + 1].focus();
    return;
  }

  const curIdx = tabs.findIndex((t) => t.id === activeTab.value);
  if (curIdx < 0) return;
  e.preventDefault();
  if (curIdx < tabs.length - 1) {
    const nextId = tabs[curIdx + 1].id;
    void (async () => {
      await selectTab(nextId);
      if (!props.isOpen || activeTab.value !== nextId) return;
      scheduleFocusTopLeftAfterTabChange();
    })();
    return;
  }

  void (async () => {
    await selectTab('meta');
    if (!props.isOpen || activeTab.value !== 'meta') return;
    scheduleFocusTopLeftAfterTabChange();
  })();
}

/** First focusable in .rde-body area (reading order), excluding the section tab strip. */
function focusTopLeftContentField() {
  if (!props.isOpen) return false;
  const modal = modalRef.value;
  if (!modal) return false;
  // Jobs / Job skills: job dropdown is always first (see JobsTab / SkillsTab DOM order).
  if (activeTab.value === 'resume-jobs') {
    const el = modal.querySelector('#rde-jobs-job-select');
    if (el && isRdeModalFocusable(el)) {
      try {
        el.focus({ preventScroll: false });
      } catch {
        el.focus();
      }
      return true;
    }
  }
  if (activeTab.value === 'job-skills') {
    const el = modal.querySelector('#rde-skills-job-select');
    if (el && isRdeModalFocusable(el)) {
      try {
        el.focus({ preventScroll: false });
      } catch {
        el.focus();
      }
      return true;
    }
  }
  if (activeTab.value === 'skill-jobs') {
    const el = modal.querySelector('#rde-skill-jobs-root');
    if (el instanceof HTMLElement) {
      try {
        el.focus({ preventScroll: false });
      } catch {
        el.focus();
      }
      return true;
    }
  }
  const list = collectContentFocusablesReadingOrder(modal);
  if (!list.length) return false;
  const el = list[0];
  try {
    el.focus({ preventScroll: false });
  } catch {
    el.focus();
  }
  return true;
}

/**
 * After switching section tab or opening the modal, move focus to the panel's top-left field.
 * Deferred pass helps Jobs/Skills tabs that mount inputs after fetch.
 */
/** JobsTab / SkillsTab / SkillJobsTab: deferred mount or fetch — re-run focus into panel. */
function onResumeJobsOrSkillsPanelReady() {
  if (!props.isOpen) return;
  if (
    activeTab.value !== 'resume-jobs' &&
    activeTab.value !== 'job-skills' &&
    activeTab.value !== 'skill-jobs'
  ) {
    return;
  }
  scheduleFocusTopLeftAfterTabChange();
}

function scheduleFocusTopLeftAfterTabChange() {
  if (!props.isOpen) return;
  nextTick(() => {
    nextTick(() => {
      requestAnimationFrame(() => {
        if (!props.isOpen) return;
        focusTopLeftContentField();
        setTimeout(() => {
          if (!props.isOpen) return;
          const modal = modalRef.value;
          if (!modal) return;
          const ae = document.activeElement;
          if (ae?.id === 'rde-skill-jobs-root') return;
          const list = collectContentFocusablesReadingOrder(modal);
          if (!list.length) return;
          const first = list[0];
          if (isTabStripButton(ae)) {
            first.focus();
            return;
          }
          if (!list.includes(ae)) {
            first.focus();
          }
        }, 0);
      });
    });
  });
}

watch(
  () => [props.isOpen, activeTab.value],
  ([open]) => {
    if (!open) return;
    scheduleFocusTopLeftAfterTabChange();
  },
  { flush: 'post' }
);

function onOverlayClick() {
  if (ignoreNextOverlayClick.value || isDragging.value || isResizing.value) {
    if (ignoreNextOverlayClick.value) ignoreNextOverlayClick.value = false;
    return;
  }
  cancel();
}

function startDrag(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  isDragging.value = true;
  dragStart = { x: e.clientX, y: e.clientY, ox: dragOffset.value.x, oy: dragOffset.value.y };
  try { e.currentTarget?.setPointerCapture?.(e.pointerId); } catch (_) { /* ignore */ }
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragEnd);
  document.addEventListener('pointercancel', onDragEnd);
}

function onDragMove(e) {
  const v = getViewportMaxSize();
  const halfW = modalWidth.value / 2;
  const halfH = modalHeight.value / 2;
  let x = dragStart.ox + (e.clientX - dragStart.x);
  let y = dragStart.oy + (e.clientY - dragStart.y);
  const maxX = v.w / 2 - halfW;
  const maxY = v.h / 2 - halfH;
  x = Math.max(-maxX, Math.min(maxX, x));
  y = Math.max(-maxY, Math.min(maxY, y));
  dragOffset.value = { x, y };
}

function onDragEnd() {
  document.removeEventListener('pointermove', onDragMove);
  document.removeEventListener('pointerup', onDragEnd);
  document.removeEventListener('pointercancel', onDragEnd);
  isDragging.value = false;
  ignoreNextOverlayClick.value = true;
  setTimeout(() => { ignoreNextOverlayClick.value = false; }, 0);
}

function startResize(e, direction) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  isResizing.value = true;
  resizeStart = {
    x: e.clientX,
    y: e.clientY,
    w: modalWidth.value,
    h: modalHeight.value,
    ox: dragOffset.value.x,
    oy: dragOffset.value.y,
    direction,
    cornerActivated: false
  };
  try { e.currentTarget?.setPointerCapture?.(e.pointerId); } catch (_) { /* ignore */ }
  document.addEventListener('pointermove', onResizeMove);
  document.addEventListener('pointerup', onResizeEnd);
  document.addEventListener('pointercancel', onResizeEnd);
}

function onResizeMove(e) {
  const v = getViewportMaxSize();
  const dx = e.clientX - resizeStart.x;
  const dy = e.clientY - resizeStart.y;
  const dir = resizeStart.direction;

  // For corner (se), require threshold before applying so it's less sensitive
  if (dir === 'se') {
    if (!resizeStart.cornerActivated) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < RESIZE_CORNER_THRESHOLD) return;
      resizeStart.cornerActivated = true;
    }
  }

  let w = resizeStart.w;
  let h = resizeStart.h;
  let ox = resizeStart.ox;
  let oy = resizeStart.oy;

  if (dir === 'e' || dir === 'se') {
    w = Math.max(MIN_WIDTH, Math.min(resizeStart.w + dx, v.w));
  }
  if (dir === 'w') {
    const newW = Math.max(MIN_WIDTH, Math.min(resizeStart.w - dx, v.w));
    const deltaW = newW - resizeStart.w;
    w = newW;
    ox = resizeStart.ox - deltaW / 2;
  }
  if (dir === 's' || dir === 'se') {
    h = Math.max(MIN_HEIGHT, Math.min(resizeStart.h + dy, v.h));
  }

  modalWidth.value = w;
  modalHeight.value = h;
  if (dir === 'w') dragOffset.value = { ...dragOffset.value, x: ox };
  clampSize();
}

function onResizeEnd() {
  document.removeEventListener('pointermove', onResizeMove);
  document.removeEventListener('pointerup', onResizeEnd);
  document.removeEventListener('pointercancel', onResizeEnd);
  isResizing.value = false;
  ignoreNextOverlayClick.value = true;
  setTimeout(() => { ignoreNextOverlayClick.value = false; }, 0);
}

watch(() => [props.isOpen, props.resumeId], ([open, id]) => {
  if (!open || !id || id === 'default') return;
  const tab = props.initialTab && tabs.some(t => t.id === props.initialTab) ? props.initialTab : 'meta';
  activeTab.value = tab;
  sharedJobIndex.value = props.initialJobIndex != null && props.initialJobIndex >= 0
    ? Number(props.initialJobIndex)
    : null;
  educationScrollKey.value = props.initialEducationKey ? String(props.initialEducationKey) : '';
  dragOffset.value = { x: 0, y: 0 };
  const v = getViewportMaxSize();
  modalWidth.value = Math.max(MIN_WIDTH, Math.min(720, Math.floor(v.w * 0.92)));
  modalHeight.value = Math.max(MIN_HEIGHT, Math.min(Math.floor(v.h * 0.8), 720));
  clampDragOffset();
  pendingMeta.value = null;
  pendingOtherSections.value = null;
  pendingEducation.value = null;
  reparseOutput.value = '';
  reloadNonce.value++;
  setTimeout(async () => {
    try {
      const [metaRes, otherRes, educationRes] = await Promise.all([
        api.getResumeMeta(id).catch(() => ({})),
        api.getResumeOtherSections(id).catch(() => ({})),
        api.getResumeEducation(id).catch(() => ({}))
      ]);
      meta.value = typeof metaRes === 'object' && metaRes !== null ? { ...metaRes } : metaRes;
      otherSections.value = typeof otherRes === 'object' && otherRes !== null ? { ...otherRes } : otherRes;
      education.value = typeof educationRes === 'object' && educationRes !== null ? { ...educationRes } : {};
    } catch (err) {
      reportError(err, '[ResumeDetailsEditor] Load failed', 'Leaving the meta, other-sections, and education fields at their previous values');
    }
  }, 0);
}, { immediate: true });

const canReparse = computed(() => {
  return Boolean(props.resumeId && props.resumeId !== 'default');
});

/** Set by the server (GET meta) for a résumé that scripts/sync-from-master.mjs keeps in step with a master résumé. */
const masterLock = computed(() => (meta.value?.masterLock?.locked ? meta.value.masterLock : null));

const saveButtonDisabled = computed(() => saving.value);
const saveButtonTitle = computed(() => {
  if (!canPersistToServer) return 'Save changes for this session only (no backend write in static mode).';
  if (saving.value) return 'Saving in progress…';
  return 'Save pending changes and close';
});

const reparseButtonDisabled = computed(
  () => saving.value || reparsing.value || restoring.value || !canPersistToServer || !canReparse.value || Boolean(masterLock.value)
);
const reparseButtonTitle = computed(() => {
  if (!canPersistToServer) return 'Reparse requires a server with the resume API.';
  if (masterLock.value) return 'This résumé is generated from the master résumé; re-parsing would replace the synced jobs and skills.';
  if (saving.value) return 'Wait until save finishes.';
  if (reparsing.value) return 'Reparsing in progress…';
  if (restoring.value) return 'Wait until restore finishes.';
  if (!canReparse.value) return 'Select a saved resume (not the default placeholder) to reparse.';
  return 'Ask before deleting derived files and reloading this resume from the original .docx/.pdf. A dated backup is kept.';
});
const restoreButtonDisabled = computed(
  () => saving.value || reparsing.value || restoring.value || !canPersistToServer || !canReparse.value
);
const restoreButtonTitle = computed(() => {
  if (!canPersistToServer) return 'Restore requires a server with the resume API.';
  if (saving.value) return 'Wait until save finishes.';
  if (reparsing.value) return 'Wait until reparse finishes.';
  if (restoring.value) return 'Restoring in progress…';
  if (!canReparse.value) return 'Select a saved resume (not the default placeholder) to restore.';
  return 'List dated backups and put one back over the current resume data.';
});

/** Clear stale async flags when the modal opens or closes so footer actions are not stuck disabled. */
watch(
  () => props.isOpen,
  (open) => {
    saving.value = false;
    reparsing.value = false;
    restoring.value = false;
    fieldAutosaving.value = false;
    otherSectionsAutosaving.value = false;
    if (!open) {
      showReparseWarning.value = false;
      showRestoreHistory.value = false;
      return;
    }
    if (!canPersistToServer) {
      console.warn(
        '[ResumeDetailsEditor] Static mode: editing is enabled, but persistence is session-local only and reparse is disabled.'
      );
    } else if (!props.resumeId || props.resumeId === 'default') {
      console.warn(
        '[ResumeDetailsEditor] Reparse is disabled: resumeId is missing or "default". Save may still run for in-memory edits.'
      );
    }
  }
);

function onMetaUpdate(updates) {
  pendingMeta.value = updates;
}

async function onMetaAutosave() {
  if (!canPersistToServer) return;
  if (!props.resumeId || props.resumeId === 'default') return;
  if (fieldAutosaving.value) return;
  if (!pendingMeta.value) return;

  fieldAutosaving.value = true;
  try {
    const id = props.resumeId;
    const u = pendingMeta.value;
    const saved = await api.updateResumeMeta(id, u);
    meta.value = { ...meta.value, ...saved };
    pendingMeta.value = null;
    emit('saved', savedPayload.metaSaved());
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] autosave meta failed', '');
    alert('Failed to autosave meta: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    fieldAutosaving.value = false;
  }
}

function onOtherSectionsUpdate(data) {
  if (otherSectionsAutosaving.value) return;
  pendingOtherSections.value = data;
}

async function onOtherSectionsAutosave(snapshot) {
  if (!canPersistToServer) return;
  if (!props.resumeId || props.resumeId === 'default') return;
  if (otherSectionsAutosaving.value) return;
  if (!snapshot || typeof snapshot !== 'object') return;

  otherSectionsAutosaving.value = true;
  try {
    const id = props.resumeId;
    await api.updateResumeOtherSections(id, snapshot);
    otherSections.value = snapshot;
    pendingOtherSections.value = null;
    // Do not use `metaSaved` so the resume list doesn't unnecessarily refetch.
    emit('saved', savedPayload.otherSectionsSaved());
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] autosave other sections failed', '');
    alert('Failed to autosave other sections: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    otherSectionsAutosaving.value = false;
  }
}
function onEducationUpdate(data) {
  pendingEducation.value = data;
}

async function onEducationAutosave() {
  if (!canPersistToServer) return;
  if (!props.resumeId || props.resumeId === 'default') return;
  if (fieldAutosaving.value) return;
  if (pendingEducation.value === null) return;

  fieldAutosaving.value = true;
  try {
    const id = props.resumeId;
    const data = pendingEducation.value;
    await api.updateResumeEducation(id, data);
    education.value = typeof data === 'object' && data !== null ? { ...data } : data;
    pendingEducation.value = null;
    emit('saved', savedPayload.educationSaved());
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] autosave education failed', '');
    alert('Failed to autosave education: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    fieldAutosaving.value = false;
  }
}

/**
 * Persist edits for the tab that is currently visible before switching away.
 * @returns {Promise<boolean>} false if a job/skills save failed (caller should not change tab)
 */
async function flushCurrentTabBeforeLeave() {
  const id = props.resumeId;
  if (!id || id === 'default') return true;
  const tab = activeTab.value;

  if (tab === 'meta' && pendingMeta.value) {
    const u = pendingMeta.value;
    const saved = await api.updateResumeMeta(id, u);
    pendingMeta.value = null;
    meta.value = { ...meta.value, ...saved };
    emit('saved', savedPayload.metaSaved());
  }
  if (tab === 'other-sections' && pendingOtherSections.value !== null) {
    const data = pendingOtherSections.value;
    await api.updateResumeOtherSections(id, data);
    pendingOtherSections.value = null;
    otherSections.value = typeof data === 'object' && data !== null ? { ...data } : data;
    emit('saved', savedPayload.metaSaved());
  }
  if (tab === 'education' && pendingEducation.value !== null) {
    const data = pendingEducation.value;
    await api.updateResumeEducation(id, data);
    pendingEducation.value = null;
    education.value = typeof data === 'object' && data !== null ? { ...data } : data;
    emit('saved', savedPayload.educationSaved());
  }
  if (tab === 'resume-jobs' && jobsTabRef.value?.saveCurrentJob) {
    const ok = await jobsTabRef.value.saveCurrentJob();
    if (ok === false) return false;
  }
  if (tab === 'job-skills' && skillsTabRef.value?.saveForCurrentJob) {
    const ok = await skillsTabRef.value.saveForCurrentJob();
    if (ok === false) return false;
  }
  return true;
}

async function selectTab(nextId) {
  if (nextId === activeTab.value) return;
  if (!tabs.some(t => t.id === nextId)) return;
  if (!props.isOpen || !props.resumeId || props.resumeId === 'default') {
    activeTab.value = nextId;
    return;
  }
  if (!canPersistToServer) {
    activeTab.value = nextId;
    return;
  }
  saving.value = true;
  try {
    const ok = await flushCurrentTabBeforeLeave();
    if (!ok) return;
    activeTab.value = nextId;
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] flush before tab switch', '');
    alert('Failed to save: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    saving.value = false;
  }
}

function onJobsSaved(payload) {
  if (savedPayload.hasSavedKind(payload, savedPayload.SAVED_KIND.JOBS_MUTATED)) reloadNonce.value++;
  emit('saved', payload);
}

function openSkillsForJob(jobIndex) {
  sharedJobIndex.value = jobIndex;
  activeTab.value = 'job-skills';
}

function onOpenEducationForJob(payload) {
  educationScrollKey.value = String(payload?.educationKey ?? '');
  activeTab.value = 'education';
}

function onSkillsSaved(payload) {
  emit('saved', payload);
}

function cancel() {
  if (reparseAbortController) {
    try { reparseAbortController.abort(); } catch {}
  }
  reparseAbortController = null;
  emit('close');
}

function formatBackupWhen(createdAt) {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return String(createdAt || '');
  return d.toLocaleString();
}

async function reloadDetailsFromServer() {
  const id = props.resumeId;
  const [metaRes, otherRes, educationRes] = await Promise.all([
    api.getResumeMeta(id).catch(() => ({})),
    api.getResumeOtherSections(id).catch(() => ({})),
    api.getResumeEducation(id).catch(() => ({}))
  ]);
  meta.value = typeof metaRes === 'object' && metaRes !== null ? { ...metaRes } : metaRes;
  otherSections.value = typeof otherRes === 'object' && otherRes !== null ? { ...otherRes } : otherRes;
  education.value = typeof educationRes === 'object' && educationRes !== null ? { ...educationRes } : {};
  pendingMeta.value = null;
  pendingOtherSections.value = null;
  pendingEducation.value = null;
  reloadNonce.value++;
}

function requestReparse() {
  if (reparseButtonDisabled.value) return;
  showReparseWarning.value = true;
}

async function confirmReparse() {
  showReparseWarning.value = false;
  await reparse();
}

async function openRestoreHistory() {
  if (restoreButtonDisabled.value) return;
  showRestoreHistory.value = true;
  historyEntries.value = [];
  historyError.value = '';
  historyLoading.value = true;
  try {
    historyEntries.value = await listReparseHistory(props.resumeId);
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] Failed to list resume backups');
    historyError.value = err instanceof Error ? err.message : String(err);
  } finally {
    historyLoading.value = false;
  }
}

async function restoreBackup(backupId) {
  if (!backupId || restoring.value) return;
  restoring.value = true;
  historyError.value = '';
  try {
    await restoreReparseHistory(props.resumeId, backupId);
    await reloadDetailsFromServer();
    emit('saved', savedPayload.restored());
    showRestoreHistory.value = false;
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] Failed to restore resume backup', 'Reopen Restore previous; a snapshot taken just before this restore may be in the list');
    historyError.value = err instanceof Error ? err.message : String(err);
  } finally {
    restoring.value = false;
  }
}

async function reparse() {
  if (!canPersistToServer) {
    console.warn('[ResumeDetailsEditor] reparse: ignored (no API server).');
    return;
  }
  if (!props.resumeId || props.resumeId === 'default') {
    console.warn('[ResumeDetailsEditor] reparse: ignored (invalid resumeId).');
    return;
  }
  reparsing.value = true;
  reparseOutput.value = '';
  let reparseSucceeded = false;
  try {
    const controller = new AbortController();
    reparseAbortController = controller;

    await reparseResumeWithParserStream(props.resumeId, {
      signal: controller.signal,
      onStatus: (status) => {
        reparseOutput.value += `${status}\n`;
        nextTick(() => {
          const el = reparseTextareaRef.value;
          if (el) el.scrollTop = el.scrollHeight;
        });
      },
      onOutput: (line) => {
        reparseOutput.value += `${line}\n`;
        nextTick(() => {
          const el = reparseTextareaRef.value;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    });

    reparseOutput.value += 'Resume parsed successfully!\n';
    await reloadDetailsFromServer();
    emit('saved', savedPayload.reparsed());
    reparseSucceeded = true;
  } catch (err) {
    if (err?.name === 'AbortError') {
      reparseOutput.value = '';
      return;
    }
    reportError(err, '[ResumeDetailsEditor] reparse failed');
    alert('Failed to reparse: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    reparsing.value = false;
    reparseAbortController = null;
    if (reparseSucceeded) reparseOutput.value = '';
  }
}

async function save() {
  if (!props.resumeId || props.resumeId === 'default') {
    console.warn('[ResumeDetailsEditor] save: ignored (invalid resumeId).');
    return;
  }
  if (!canPersistToServer) {
    alert('Data changes are only stored in this session - not to the backend.');
    emit('saved', savedPayload.sessionOnly());
    emit('close');
    return;
  }
  saving.value = true;
  try {
    const id = props.resumeId;

    // Autosave tab-specific changes (no per-tab save buttons).
    if (activeTab.value === 'resume-jobs' && jobsTabRef.value?.saveCurrentJob) {
      await jobsTabRef.value.saveCurrentJob();
    }
    if (activeTab.value === 'job-skills' && skillsTabRef.value?.saveForCurrentJob) {
      await skillsTabRef.value.saveForCurrentJob();
    }

    // Emit only what actually flushed. Other-sections deliberately reuses metaSaved
    // (same as flushCurrentTabBeforeLeave); education changes scene job membership.
    let payload = null;
    if (pendingMeta.value) {
      await api.updateResumeMeta(id, pendingMeta.value);
      pendingMeta.value = null;
      payload = { ...payload, ...savedPayload.metaSaved() };
    }
    if (pendingOtherSections.value !== null) {
      await api.updateResumeOtherSections(id, pendingOtherSections.value);
      pendingOtherSections.value = null;
      payload = { ...payload, ...savedPayload.metaSaved() };
    }
    if (pendingEducation.value !== null) {
      await api.updateResumeEducation(id, pendingEducation.value);
      pendingEducation.value = null;
      payload = { ...payload, ...savedPayload.educationSaved() };
    }
    if (payload) emit('saved', payload);
    emit('close');
  } catch (err) {
    reportError(err, '[ResumeDetailsEditor] Save failed', 'Keeping the editor open; nothing further written');
    alert('Failed to save: ' + (err instanceof Error ? err.message : String(err)));
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.rde-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 20000;
  overflow: hidden;
}
.rde-modal {
  --rde-inner-padding-x: 20px;
  position: absolute;
  left: 50%;
  top: 50%;
  background: #1e1e1e;
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 8px;
  min-width: 320px;
  min-height: 240px;
  display: flex;
  flex-direction: column;
  overflow: auto;
  color: #e0e0e0;
  font-size: 0.85rem;
  font-family: Arial, sans-serif;
  box-sizing: border-box;
}

/* Resize handles: edges and bottom-right corner */
.rde-resize-handle {
  position: absolute;
  z-index: 1;
  background: transparent;
  touch-action: none;
}
.rde-resize-left {
  left: 0;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: ew-resize;
}
.rde-resize-right {
  right: 0;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: ew-resize;
}
.rde-resize-bottom {
  left: 0;
  right: 0;
  bottom: 0;
  height: 6px;
  cursor: ns-resize;
}
.rde-resize-corner {
  right: 0;
  bottom: 0;
  width: 20px;
  height: 20px;
  cursor: nwse-resize;
}
.rde-static-mode-banner {
  background: rgba(255, 180, 0, 0.15);
  border-bottom: 1px solid rgba(255, 180, 0, 0.4);
  color: rgba(255, 220, 100, 0.95);
  font-size: 0.78rem;
  padding: 7px var(--rde-inner-padding-x, 16px);
  line-height: 1.5;
}
.rde-header {
  padding: 14px var(--rde-inner-padding-x) 10px;
  border-bottom: 1px solid rgba(255,255,255,0.1);
}
.rde-drag-handle {
  cursor: move;
  user-select: none;
  touch-action: none;
}
.rde-title {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: rgba(255,255,255,0.45);
  margin-bottom: 4px;
}
.rde-subtitle { font-size: 1rem; font-weight: 600; color: #fff; }
.rde-tabs {
  display: flex;
  gap: 4px;
  padding: 8px var(--rde-inner-padding-x) 0;
  border-bottom: 1px solid rgba(255,255,255,0.1);
}
.rde-tab {
  padding: 8px 14px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: rgba(255,255,255,0.5);
  cursor: pointer;
  font-size: 0.85rem;
}
.rde-tab:hover { color: rgba(255,255,255,0.8); }
.rde-tab.active { color: #4a9eff; border-bottom-color: #4a9eff; }
.rde-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: 16px var(--rde-inner-padding-x);
  box-sizing: border-box;
}
.rde-parser-output-wrap {
  padding: 0 var(--rde-inner-padding-x) 10px;
}
.rde-parser-output {
  width: 100%;
  box-sizing: border-box;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  font-size: 12px;
  color: #ddd;
  background: #121212;
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 8px;
  padding: 10px 12px;
  resize: none;
  overflow-y: auto;
  overflow-x: hidden;
  line-height: 1.1;
  min-height: 11em;
  max-height: 220px;
}
.rde-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: flex-start;
  gap: 8px;
  padding: 12px var(--rde-inner-padding-x);
  border-top: 1px solid rgba(255,255,255,0.1);
}
.rde-save-wrap {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.rde-save-session-hint {
  font-size: 0.68rem;
  line-height: 1;
  color: rgba(255, 255, 255, 0.65);
}
.rde-btn {
  padding: 6px 18px;
  border-radius: 4px;
  font-size: 0.85rem;
  cursor: pointer;
  border: 1px solid transparent;
}
.rde-btn.cancel {
  background: transparent;
  border-color: rgba(255,255,255,0.2);
  color: rgba(255,255,255,0.6);
}
.rde-btn.cancel:hover { border-color: rgba(255,255,255,0.4); color: #fff; }
.rde-btn.reparse {
  background: transparent;
  border-color: rgba(46, 204, 113, 0.45);
  color: rgba(46, 204, 113, 0.9);
}
.rde-btn.reparse:hover:not(:disabled) {
  border-color: rgba(46, 204, 113, 0.75);
  color: #2ecc71;
}
.rde-btn.reparse:disabled { opacity: 0.5; cursor: default; }
.rde-btn.restore {
  background: transparent;
  border-color: rgba(241, 196, 15, 0.5);
  color: rgba(241, 196, 15, 0.95);
}
.rde-btn.restore:hover:not(:disabled) {
  border-color: rgba(241, 196, 15, 0.85);
  color: #f1c40f;
}
.rde-btn.restore:disabled { opacity: 0.5; cursor: default; }
.rde-confirm {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.55);
  box-sizing: border-box;
}
.rde-confirm-card {
  width: min(440px, 100%);
  max-height: 100%;
  overflow: auto;
  background: #1e1e1e;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 8px;
  padding: 16px;
  box-sizing: border-box;
}
.rde-confirm-title {
  margin: 0 0 10px;
  font-size: 1rem;
  font-weight: 600;
}
.rde-confirm-copy {
  margin: 0 0 10px;
  line-height: 1.35;
  color: rgba(255, 255, 255, 0.82);
}
.rde-confirm-error { color: #ff8a80; }
.rde-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.rde-history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 240px;
  overflow: auto;
}
.rde-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
}
.rde-history-reason {
  margin-top: 2px;
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.55);
}
.rde-btn.save { background: #4a9eff; color: #fff; }
.rde-btn.save:hover:not(:disabled) { background: #6ab0ff; }
.rde-btn.save:disabled { opacity: 0.5; cursor: default; }
</style>

<style>
.rde-top-label {
  display: block;
  font-size: 0.7rem;
  text-transform: none;
  letter-spacing: 0.05em;
  color: rgba(255, 255, 255, 0.5);
  margin-bottom: 4px;
}

/* One focus treatment for all modal fields (matches Education textarea prominence: border + ring). */
.rde-modal .rde-input:focus,
.rde-modal .rde-textarea:focus,
.rde-modal .rde-select:focus,
.rde-modal .rde-parser-output:focus,
.rde-skill-edit-modal .rde-input:focus {
  outline: none;
  border-color: rgba(74, 158, 255, 0.85);
  box-shadow: 0 0 0 2px rgba(74, 158, 255, 0.35);
}
</style>
