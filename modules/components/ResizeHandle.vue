<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted, type Ref, type ComputedRef } from 'vue';
// useAimPoint removed during Vue 3 migration cleanup
import { FOCALPOINT_MODES } from '@/modules/composables/useFocalPointVue3.mjs';
import { useAppStore } from '@/modules/stores/appStore.mjs';
import { useResizeHandle } from '@/modules/composables/useResizeHandle.mjs';
import { useLayoutToggle } from '@/modules/composables/useLayoutToggle.mjs';
import { useAppState } from '@/modules/composables/useAppState';
import { getGlobalJobsDependency } from '@/modules/composables/useJobsDependency.mjs';
import { usePointerDragOffset } from '@/modules/composables/usePointerDragOffset.mjs';
import type { ResizeHandleProps, ResizeHandleEmits } from '@/modules/types/components';
import { reportError } from '@/modules/utils/errorReporting.mjs';
import {
  buildJobSearchOptions,
  buildSkillSearchOptions,
  canonicalSkillCardId,
  filterSearchOptionsByQuery,
} from '@/modules/utils/skillCardIdentity.mjs';
import { selectionManager } from '@/modules/core/selectionManager.mjs';
import { getSkillUrlCatalog } from '@/modules/utils/skillUrlSync.mjs';
import { getResumeData as getEditorResumeData } from '@/modules/resume-details-editor/api.mjs';
import Scene3DSettings from './Scene3DSettings.vue';

// Local type definitions
interface StepButton {
  id: string;
  action: (event: MouseEvent) => Promise<void>;
  disabled: boolean;
  title: string;
  icon: string;
}

// Component props and emits with type safety
const props = withDefaults(defineProps<ResizeHandleProps>(), {});
const emit = defineEmits<ResizeHandleEmits>();

// --- Composables ---
const { 
  percentage: scenePercentage, 
  isLeftCollapsed, 
  isRightCollapsed, 
  startDrag, 
  collapseLeft, 
  collapseRight, 
  toggleStepping 
} = useResizeHandle();

// Local reactive step count - simpler approach
const stepCount: Ref<number> = ref(1);

const { orientation } = useLayoutToggle();
const { updateAppState, appState } = useAppState();
const { store, actions: appStoreActions } = useAppStore();

// Sync stepCount from AppState (correct path: user-settings.resizeHandle.stepCount)
watch(
  () => appState.value?.['user-settings']?.resizeHandle?.stepCount,
  (newCount) => {
    if (newCount !== undefined && stepCount.value !== newCount) {
      stepCount.value = newCount;
    }
  },
  { immediate: true }
);

// Computed properties for button states - orientation aware
const isLeftDisabled: ComputedRef<boolean> = computed(() => {
  if (stepCount.value === 1) return true; // Always disabled in free drag mode
  
  if (orientation.value === 'scene-right') {
    // In scene-right: left button increases scene, disable when scene is at max (100%)
    return scenePercentage.value >= 95;
  } else {
    // In scene-left: left button decreases scene, disable when scene is at min (0%)
    return scenePercentage.value <= 5;
  }
});

const isRightDisabled: ComputedRef<boolean> = computed(() => {
  if (stepCount.value === 1) return true; // Always disabled in free drag mode
  
  if (orientation.value === 'scene-right') {
    // In scene-right: right button decreases scene, disable when scene is at min (0%)
    return scenePercentage.value <= 5;
  } else {
    // In scene-left: right button increases scene, disable when scene is at max (100%)
    return scenePercentage.value >= 95;
  }
});

// Step button click handlers with debug logging
async function handleStepLeft(event: MouseEvent): Promise<void> {
  // console.log('[ResizeHandle] Step left clicked');
  // console.log('[ResizeHandle] Orientation:', orientation.value);
  // console.log('[ResizeHandle] Current percentage:', scenePercentage.value);
  // console.log('[ResizeHandle] Step count:', stepCount.value);
  // console.log('[ResizeHandle] IsLeftDisabled:', isLeftDisabled.value);
  event.stopPropagation();
  
  // In scene-left: left button decreases scene percentage
  // In scene-right: left button increases scene percentage (mirrored behavior)
  if (orientation.value === 'scene-right') {
    // console.log('[ResizeHandle] Scene-right: Calling collapseRight to increase scene percentage');
    await collapseRight();
  } else {
    // console.log('[ResizeHandle] Scene-left: Calling collapseLeft to decrease scene percentage');
    await collapseLeft();
  }
  
  // Bulls-eye recenters via resize-handle-changed (dispatched by collapseLeft/Right)
}

async function handleStepRight(event: MouseEvent): Promise<void> {
  // console.log('[ResizeHandle] Step right clicked');
  // console.log('[ResizeHandle] Orientation:', orientation.value);
  // console.log('[ResizeHandle] Current percentage:', scenePercentage.value);
  // console.log('[ResizeHandle] Step count:', stepCount.value);
  // console.log('[ResizeHandle] IsRightDisabled:', isRightDisabled.value);
  event.stopPropagation();
  
  // In scene-left: right button increases scene percentage
  // In scene-right: right button decreases scene percentage (mirrored behavior)
  if (orientation.value === 'scene-right') {
    // console.log('[ResizeHandle] Scene-right: Calling collapseLeft to decrease scene percentage');
    await collapseLeft();
  } else {
    // console.log('[ResizeHandle] Scene-left: Calling collapseRight to increase scene percentage');
    await collapseRight();
  }
  
  // Bulls-eye recenters via resize-handle-changed (dispatched by collapseLeft/Right)
}

// Step buttons for resize handle movement
const stepLeftButton: ComputedRef<StepButton> = computed(() => {
  if (orientation.value === 'scene-right') {
    // In scene-right: left button increases scene size (points away from scene)
    return {
      id: 'step-left',
      action: handleStepLeft,
      disabled: isLeftDisabled.value, // Disabled when scene is collapsed
      title: 'Increase Scene Size (Point Away From Scene)',
      icon: '‹'
    };
  } else {
    // In scene-left: left button decreases scene size (points away from scene)
    return {
      id: 'step-left',
      action: handleStepLeft,
      disabled: isLeftDisabled.value, // Disabled when scene is collapsed (0%)
      title: 'Decrease Scene Size (Point Away From Scene)',
      icon: '‹'
    };
  }
});

const stepRightButton: ComputedRef<StepButton> = computed(() => {
  if (orientation.value === 'scene-right') {
    // In scene-right: right button decreases scene size (points away from resume)
    return {
      id: 'step-right',
      action: handleStepRight,
      disabled: isRightDisabled.value, // Disabled when resume is collapsed
      title: 'Decrease Scene Size (Point Away From Resume)',
      icon: '›'
    };
  } else {
    // In scene-left: right button increases scene size (points away from resume)
    return {
      id: 'step-right',
      action: handleStepRight,
      disabled: isRightDisabled.value, // Disabled when resume is collapsed (scene at 100%)
      title: 'Increase Scene Size (Point Away From Resume)',
      icon: '›'
    };
  }
});

// Focal tri-state: use shared app store only (avoid a second useFocalPoint() instance in this component).
const focalPointMode = computed(() => store.focalPoint.mode);

const FOCAL_CYCLE_ORDER = [
  FOCALPOINT_MODES.LOCKED,
  FOCALPOINT_MODES.FOLLOWING,
  FOCALPOINT_MODES.DRAGGING,
] as const;

function cycleFocalPointMode(): void {
  const modes = FOCAL_CYCLE_ORDER;
  const i = modes.indexOf(store.focalPoint.mode as (typeof modes)[number]);
  const currentIndex = i >= 0 ? i : 0;
  const next = modes[(currentIndex + 1) % modes.length];
  appStoreActions.setFocalPointMode(next);
}

const {
  toggleOrientation,
  getToggleButtonText,
  getOrientationLabel
} = useLayoutToggle();

const isHovering = ref(false);
const isSteppingHovering = ref(false);
const isLayoutHovering = ref(false);
const hasJustClicked = ref(false); // Track if we just clicked (to maintain hover state)
const skillSearchOpen = ref(false);
const skillSearchModalRef = ref<HTMLElement | null>(null);
const ignoreNextSkillSearchOverlayClick = ref(false);
const {
  isDragging: skillSearchDragging,
  startPointerDrag: startSkillSearchDrag,
  resetDragOffset: resetSkillSearchDrag,
  topCenterTransformStyle: skillSearchTransformStyle,
} = usePointerDragOffset({
  anchor: 'top-center',
  getTopInset: () => 48,
  getModalSize: () => {
    const el = skillSearchModalRef.value;
    if (el) {
      const r = el.getBoundingClientRect();
      return { width: r.width || 340, height: r.height || 400 };
    }
    return { width: 340, height: 400 };
  },
});

watch(skillSearchDragging, (dragging, was) => {
  if (was && !dragging) {
    ignoreNextSkillSearchOverlayClick.value = true;
    setTimeout(() => { ignoreNextSkillSearchOverlayClick.value = false; }, 0);
  }
});
const skillSearchQuery = ref('');
const skillSearchInputRef = ref<HTMLInputElement | null>(null);
const searchMode = ref<'skill' | 'job'>('skill');

/** Tooltip visible only on mouse hover over the tri-state button. */
const showFocalTriStateTooltip = computed(() => isHovering.value);

const FOCAL_MODE_TITLE: Record<string, string> = {
  [FOCALPOINT_MODES.LOCKED]: 'focal point locked at viewport center (bulls eye)\n→ no motion parallax',
  [FOCALPOINT_MODES.FOLLOWING]: 'focal point eases to mouse or finger\n→ smooth motion parallax',
  [FOCALPOINT_MODES.DRAGGING]: 'mouse or finger drags focal point\n→ fast motion parallax',
};

/** Tooltip and aria: current mode only, no "click to cycle". */
const triStateFocalButtonTitle = computed(() => {
  return FOCAL_MODE_TITLE[focalPointMode.value] ?? `Mode: ${focalPointMode.value}`;
});

const triStateFocalAriaLabel = computed(() => {
  return FOCAL_MODE_TITLE[focalPointMode.value] ?? String(focalPointMode.value);
});

// Get layout button text - shows opposite direction on hover
const layoutButtonText = computed(() => {
  if (isLayoutHovering.value) {
    // On hover: show where scene will move to (opposite direction)
    return orientation.value === 'scene-left' ? '→' : '←';
  } else {
    // Normal state: show where scene currently is
    return getToggleButtonText();
  }
});

/** Current mode only (no next-mode preview on hover). */
const displayedIconMode = computed(() => String(focalPointMode.value).toLowerCase());

function getRuntimeBase() {
  const envBase = (import.meta?.env?.BASE_URL || '/');
  let base = envBase;
  if (typeof window !== 'undefined') {
    const path = window.location.pathname || '/';
    const parts = path.split('/').filter(Boolean);
    const useSubpath = parts.length > 0 && (envBase === '/' || !path.startsWith(envBase));
    if (useSubpath) base = `/${parts[0]}/`;
  }
  return base.endsWith('/') ? base : `${base}/`;
}
function basePathJoin(relPath: string) {
  const b = getRuntimeBase();
  const p = relPath.startsWith('/') ? relPath.slice(1) : relPath;
  return `${b}${p}`;
}

/** 15x15 PNG path for LOCKED and DRAGGING only. FOLLOWING keeps SVG (no changes). */
const focalTriStateIconSrc = computed(() => {
  const mode = focalPointMode.value;
  if (mode === FOCALPOINT_MODES.FOLLOWING) return null;
  const variant = isHovering.value ? 'black' : 'white';
  const iconMode = String(mode).toLowerCase();
  return basePathJoin(`static_content/icons/x-hairs/15/${iconMode}-15-${variant}.png`);
});

// CSS classes for the button
const isSkillSearchHovering = ref(false);

const buttonClasses = computed(() => {
    return [
        displayedIconMode.value,
        { hovering: isHovering.value }
    ];
});

const nextStepCount = computed(() => {
  return stepCount.value >= 10 ? 1 : stepCount.value + 1;
});

const displayStepCount = computed(() => {
  const currentStep = isSteppingHovering.value ? nextStepCount.value : stepCount.value;
  return currentStep === 1 ? '∞' : currentStep;
});

// --- Component Methods ---
function toggleFocalLock(event: MouseEvent): void {
  console.log('ResizeHandle: tri-state focal point toggle clicked');
  console.log('ResizeHandle: Current mode before cycling:', focalPointMode.value);
  event.stopPropagation();
  cycleFocalPointMode();
  console.log('ResizeHandle: Current mode after cycling:', focalPointMode.value);
  // Mark that we just clicked (don't reset hover state yet)
  hasJustClicked.value = true;
  
  setTimeout(() => {
    // This setTimeout ensures the DOM and computeds have updated
    // The isHovering state remains true, so we'll show the next mode of the NEW current mode
  }, 0);
}

async function handleSteppingClick(event: MouseEvent): Promise<void> {
  event.stopPropagation();
  
  // Cycle through step counts: 1 -> 2 -> 3 -> ... -> 10 -> 1
  const currentSteps = stepCount.value;
  const nextSteps = currentSteps >= 10 ? 1 : currentSteps + 1;
  
  // Update local reactive state immediately
  stepCount.value = nextSteps;
  
  try {
    // Save to AppState (must include 'user-settings' wrapper)
    await updateAppState({
      'user-settings': {
        resizeHandle: {
          stepCount: nextSteps
        }
      }
    });
    
    console.log(`[ResizeHandle] Step count changed: ${currentSteps} -> ${nextSteps}`);
  } catch (error) {
    reportError(error, '[ResizeHandle] Failed to update step count', 'Reverting step count to previous value');
    stepCount.value = currentSteps;
    throw error;
  }
  
  // Reset hover state when step changes to prevent immediate hover preview
  isSteppingHovering.value = false;
}

function handleLayoutToggle(event: MouseEvent): void {
  event.stopPropagation();
  console.log('[ResizeHandle] BEFORE toggle:', orientation.value);
  toggleOrientation();
  console.log('[ResizeHandle] AFTER toggle:', orientation.value);
}

function handleResizeHandleClick(event: MouseEvent): void {
  // Prevent resize handle clicks from propagating to parent containers
  event.stopPropagation();
}

type SkillSearchOption = { kind: 'skill'; id: string; label: string; sublabel: string };
type JobSearchOption = { kind: 'job'; id: number; label: string; sublabel: string };
type SearchOption = SkillSearchOption | JobSearchOption;

const skillUrlRevision = ref(0);
function onSkillUrlsChanged(): void {
  skillUrlRevision.value += 1;
}
onMounted(() => window.addEventListener('skill-urls-changed', onSkillUrlsChanged));
onUnmounted(() => window.removeEventListener('skill-urls-changed', onSkillUrlsChanged));

/** Same jobs and skills the Skill jobs tab loads, so the parenthetical month totals match that grid. */
const searchExperienceJobs = ref<unknown[]>([]);
const searchExperienceSkills = ref<Record<string, { name?: string; url?: string }>>({});
const searchExperienceReady = ref(false);
let searchExperienceToken = 0;

const searchResumeId = computed(() => appState.value?.['user-settings']?.currentResumeId || 'default');

async function refreshSearchExperience(): Promise<void> {
  const token = ++searchExperienceToken;
  const id = searchResumeId.value;
  const jobsDep = getGlobalJobsDependency();
  if (!id || id === 'default') {
    if (token !== searchExperienceToken) return;
    searchExperienceJobs.value = jobsDep.getJobsData() || [];
    searchExperienceSkills.value = jobsDep.getSkillsData() || {};
    searchExperienceReady.value = true;
    return;
  }
  try {
    const data = await getEditorResumeData(id);
    if (token !== searchExperienceToken) return;
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    const rawSkills = data?.skills && typeof data.skills === 'object' ? data.skills : {};
    const sceneSkills = jobsDep.getSkillsData() || {};
    const skills: Record<string, { name?: string; url?: string }> = {};
    for (const [key, skill] of Object.entries(rawSkills)) {
      const row = skill && typeof skill === 'object' ? skill as { name?: string; url?: string } : {};
      const sceneUrl = sceneSkills[key]?.url;
      skills[key] = {
        ...row,
        url: row.url || sceneUrl || '',
      };
    }
    searchExperienceJobs.value = jobs;
    searchExperienceSkills.value = skills;
    searchExperienceReady.value = true;
  } catch (err) {
    if (token !== searchExperienceToken) return;
    reportError(err, '[ResizeHandle] Skill search experience load failed', 'Using scene job data');
    searchExperienceJobs.value = jobsDep.getJobsData() || [];
    searchExperienceSkills.value = jobsDep.getSkillsData() || {};
    searchExperienceReady.value = true;
  }
}

watch([skillSearchOpen, searchResumeId], ([open]) => {
  if (open) void refreshSearchExperience();
});

/**
 * Full option list, built when the finder opens or its mode / experience data / URL
 * catalog changes. It must not depend on the query: building it walks every scene
 * card and resolves every job's skill links, which is far too slow per keystroke.
 */
const searchOptions = computed<SearchOption[]>(() => {
  skillUrlRevision.value;
  if (!skillSearchOpen.value) return [];
  const jobs = searchExperienceReady.value ? searchExperienceJobs.value : null;
  const skillsData = searchExperienceReady.value
    ? searchExperienceSkills.value
    : (getGlobalJobsDependency().getSkillsData() || {});
  if (searchMode.value === 'skill') {
    const cards = Array.from(document.querySelectorAll('.skill-card-div[data-skill-name]:not(.clone)'));
    return buildSkillSearchOptions(cards, skillsData, getSkillUrlCatalog(), jobs);
  }

  const cards = Array.from(document.querySelectorAll('.biz-card-div[id^="biz-card-div-"]:not(.clone)'));
  return buildJobSearchOptions(cards, jobs, skillsData);
});

const filteredSearchOptions = computed<SearchOption[]>(
  () => filterSearchOptionsByQuery(searchOptions.value, skillSearchQuery.value),
);

function openSkillSearch(event: MouseEvent): void {
  event.stopPropagation();
  resetSkillSearchDrag();
  skillSearchOpen.value = true;
  nextTick(() => skillSearchInputRef.value?.focus());
}

function closeSkillSearch(): void {
  skillSearchOpen.value = false;
  resetSkillSearchDrag();
}

function focusSkillSearchInput(): void {
  const input = skillSearchInputRef.value;
  if (input && document.activeElement !== input) input.focus();
}

/**
 * A mousedown anywhere in the modal except the text field (mode radios, their labels,
 * results padding) would move focus off the field and typing would go nowhere.
 * Radios still toggle on click; preventing default only keeps focus where typing lands.
 */
function onSkillSearchModalMousedown(event: MouseEvent): void {
  const target = event.target as Element | null;
  if (target?.closest?.('.skill-search-input')) return;
  event.preventDefault();
}

watch(searchMode, () => {
  if (!skillSearchOpen.value) return;
  nextTick(focusSkillSearchInput);
});

function onSkillSearchOverlayClick(): void {
  if (ignoreNextSkillSearchOverlayClick.value || skillSearchDragging.value) {
    if (ignoreNextSkillSearchOverlayClick.value) ignoreNextSkillSearchOverlayClick.value = false;
    return;
  }
  closeSkillSearch();
}

function selectSearchResult(option: SearchOption): void {
  if (!option) return;
  const sm = selectionManager || (window as any)?.resumeFlyer?.selectionManager;
  if (!sm?.selectCard) return;
  if (option.kind === 'skill') {
    const skillCardId = canonicalSkillCardId(option.id);
    if (!skillCardId) return;
    sm.selectCard({ type: 'skill', skillCardId }, 'ResizeHandle.skillSearch');
    const sceneEl = document.getElementById(skillCardId) || document.getElementById(`${skillCardId}-clone`);
    if (sceneEl) sceneEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  } else {
    sm.selectCard({ type: 'biz', jobNumber: option.id }, 'ResizeHandle.jobSearch');
    const sceneEl = document.getElementById(`biz-card-div-${option.id}`) || document.getElementById(`biz-card-div-${option.id}-clone`);
    if (sceneEl) sceneEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }
  closeSkillSearch();
}

function selectFirstMatch(): void {
  const first = filteredSearchOptions.value[0];
  if (first) selectSearchResult(first);
}

watch(skillSearchOpen, (open) => {
  if (!open) {
    skillSearchQuery.value = '';
    searchMode.value = 'skill';
  }
});
</script>

<template>
    <div id="resize-handle" class="resize-handle" @mousedown="startDrag" @click="handleResizeHandleClick">
        <div class="button-container" @click.stop @mousedown.stop>
            <span class="toggle-circle-ring" :class="{ 'ring-disabled': stepLeftButton.disabled }">
              <button :id="stepLeftButton.id" class="toggle-circle" @click.stop="stepLeftButton.action" :disabled="stepLeftButton.disabled" :title="stepLeftButton.title">{{ stepLeftButton.icon }}</button>
            </span>
            <div class="tri-state-wrap">
              <span class="toggle-circle-ring" :class="{ 'ring-hover': isHovering }">
              <button id="tri-state-toggle" 
                      type="button"
                      class="toggle-circle" 
                      :class="buttonClasses"
                      @click.stop="toggleFocalLock" 
                      @mouseenter="isHovering = true; hasJustClicked = false"
                      @mouseleave="isHovering = false; hasJustClicked = false"
                      :aria-label="triStateFocalAriaLabel">
                <img
                  v-if="focalTriStateIconSrc"
                  :src="focalTriStateIconSrc"
                  class="tri-state-icon-img"
                  width="15"
                  height="15"
                  alt=""
                  aria-hidden="true"
                />
                <!-- FOLLOWING: unchanged (SVG reticle, inverted on hover via currentColor) -->
                <svg
                  v-else
                  class="tri-state-reticle"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5" />
                  <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1" />
                  <line x1="12" y1="2" x2="12" y2="6" stroke="currentColor" stroke-width="1" />
                  <line x1="12" y1="18" x2="12" y2="22" stroke="currentColor" stroke-width="1" />
                  <line x1="2" y1="12" x2="6" y2="12" stroke="currentColor" stroke-width="1" />
                  <line x1="18" y1="12" x2="22" y2="12" stroke="currentColor" stroke-width="1" />
                </svg>
              </button>
              </span>
              <div
                v-show="showFocalTriStateTooltip"
                id="tri-state-tooltip-text"
                class="tri-state-tooltip"
                role="tooltip"
              >
                {{ triStateFocalButtonTitle }}
              </div>
            </div>
            <span class="toggle-circle-ring" :class="{ 'ring-hover': isLayoutHovering }">
            <button id="layout-toggle" 
                    class="toggle-circle" 
                    :class="{ 'hovering': isLayoutHovering }"
                    @click.stop="handleLayoutToggle" 
                    @mouseenter="isLayoutHovering = true"
                    @mouseleave="isLayoutHovering = false"
                    :title="`Scene is ${orientation === 'scene-left' ? 'on the left' : 'on the right'} (click to move scene ${orientation === 'scene-left' ? 'right' : 'left'})`">
                {{ layoutButtonText }}
            </button>
            </span>
            <span class="toggle-circle-ring" :class="{ 'ring-hover': isSteppingHovering }">
            <button id="stepping-indicator" 
                    class="toggle-circle" 
                    :class="{ 'hovering': isSteppingHovering, 'infinity-mode': stepCount === 1 }"
                    @click.stop="handleSteppingClick" 
                    @mouseenter="isSteppingHovering = true"
                    @mouseleave="isSteppingHovering = false"
                    :title="stepCount === 1 ? 'Free dragging (no steps)' : `Stepping: ${stepCount} steps`">{{ displayStepCount }}</button>
            </span>
            <Scene3DSettings />
            <span class="toggle-circle-ring" :class="{ 'ring-disabled': stepRightButton.disabled }">
            <button :id="stepRightButton.id" class="toggle-circle" @click.stop="stepRightButton.action" :disabled="stepRightButton.disabled" :title="stepRightButton.title">{{ stepRightButton.icon }}</button>
            </span>
            <span class="toggle-circle-ring" :class="{ 'ring-hover': isSkillSearchHovering }">
            <button
              id="skill-search-toggle"
              type="button"
              class="toggle-circle"
              title="Find skill in scene"
              aria-label="Find skill in scene"
              @mouseenter="isSkillSearchHovering = true"
              @mouseleave="isSkillSearchHovering = false"
              @click.stop="openSkillSearch"
            ><span class="skill-search-icon" aria-hidden="true">
              <svg class="skill-search-icon-svg" viewBox="0 0 16 16" width="14" height="14" focusable="false">
                <circle cx="6.5" cy="6.5" r="4" fill="none" stroke="currentColor" stroke-width="1.5" />
                <line x1="9.5" y1="9.5" x2="13" y2="13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
              </svg>
            </span></button>
            </span>
        </div>
        <div
          v-if="skillSearchOpen"
          class="skill-search-modal-overlay"
          @pointerdown.stop.prevent
          @mousedown.stop
          @click.self="onSkillSearchOverlayClick"
        >
          <div
            ref="skillSearchModalRef"
            class="skill-search-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Skill search"
            :style="skillSearchTransformStyle"
            @pointerdown.stop
            @mousedown.stop="onSkillSearchModalMousedown"
            @click.stop
          >
            <div
              class="skill-search-modal-header skill-search-drag-handle"
              @pointerdown="startSkillSearchDrag"
            >
              <strong>Find skill</strong>
              <button type="button" class="skill-search-close" aria-label="Close skill search" @click="closeSkillSearch" @pointerdown.stop>×</button>
            </div>
            <div class="skill-search-mode-row" role="radiogroup" aria-label="Search type">
              <label class="skill-search-mode-option">
                <input v-model="searchMode" type="radio" value="skill" />
                Skill
              </label>
              <label class="skill-search-mode-option">
                <input v-model="searchMode" type="radio" value="job" />
                Job
              </label>
            </div>
            <input
              ref="skillSearchInputRef"
              v-model="skillSearchQuery"
              type="text"
              class="skill-search-input"
              :placeholder="searchMode === 'job' ? 'Type employer or role...' : 'Type skill name...'"
              @keydown.enter.prevent="selectFirstMatch"
            />
            <div class="skill-search-results">
              <button
                v-for="item in filteredSearchOptions"
                :key="`${item.kind}-${item.id}`"
                type="button"
                class="skill-search-result-item"
                @click="selectSearchResult(item)"
              >
                <span class="skill-search-result-title">{{ item.label }}</span>
                <span v-if="item.sublabel" class="skill-search-result-sub">{{ item.sublabel }}</span>
              </button>
              <div v-if="!filteredSearchOptions.length" class="skill-search-empty">
                No matching {{ searchMode === 'job' ? 'jobs' : 'skills' }}.
              </div>
            </div>
          </div>
        </div>
    </div>
</template>

<style scoped>
.resize-handle {
    position: relative;
    height: 100%;
    cursor: col-resize;
    background-color: var(--resize-handle-bg-color, #444);
    z-index: 10000;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    padding-bottom: 20px;
    box-sizing: border-box;
    flex-shrink: 0;
    overflow: visible;
}

/* Add drop shadow on the scene-facing edge */
/* When scene is on left, shadow on left edge of handle */
.scene-left .resize-handle {
    box-shadow: -3px 0 8px rgba(0, 0, 0, 0.3);
}

/* When scene is on right, shadow on right edge of handle */
.scene-right .resize-handle {
    box-shadow: 3px 0 8px rgba(0, 0, 0, 0.3);
}



.button-container {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    pointer-events: auto; /* Ensure buttons can receive clicks */
    overflow: visible; /* tooltip must not shrink to ~24px strip width */
}

.toggle-circle {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    appearance: none;
    -webkit-appearance: none;
    border: none;
    background-color: var(--button-bg-color, #555);
    color: var(--button-text-color, white);
    cursor: pointer;
    display: flex;
    justify-content: center;
    align-items: center;
    font-size: 14px;
    font-weight: bold;
    padding: 0;
    flex-shrink: 0;
    transition: all 0.2s ease;
}

.tri-state-wrap {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    flex-shrink: 0;
    overflow: visible;
}

/*
 * Focal-mode tooltip: parent column is only ~24px wide; without explicit width,
 * shrink-to-fit can crush the box (serif fallback + “chimney” wrapping).
 */
.tri-state-tooltip {
    position: absolute;
    left: calc(100% + 6px);
    top: 50%;
    transform: translateY(-50%);
    margin: 0;
    box-sizing: border-box;
    width: clamp(200px, min(268px, calc(100vw - 32px)), 268px);
    padding: 10px 12px;
    background: rgba(32, 32, 32, 0.98);
    color: #f2f2f2;
    border: 1px solid #777;
    border-radius: 6px;
    font-family: Arial, sans-serif;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.45;
    letter-spacing: 0.01em;
    -webkit-font-smoothing: antialiased;
    z-index: 10002;
    pointer-events: none;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
    text-align: left;
    white-space: pre-line;
    hyphens: none;
    overflow-wrap: break-word;
    word-break: normal;
}

/* 15x15 PNG; -1px vertical nudge for optical center in 24px circle */
#tri-state-toggle {
    min-width: 0;
    min-height: 0;
    border-radius: 50%;
    appearance: none;
    -webkit-appearance: none;
    background-color: rgba(0,0,0,0.5);
    background-image: none;
    cursor: pointer;
    transition: all 0.2s ease;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
}

#tri-state-toggle .tri-state-icon-img,
#tri-state-toggle .tri-state-reticle {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    display: block;
    transform: translate(-0.46875px, -1px);
}

#tri-state-toggle .tri-state-icon-img {
    object-fit: contain;
}

#tri-state-toggle .tri-state-reticle {
    color: inherit;
}

#tri-state-toggle.hovering .tri-state-reticle {
    color: black;
}

/* Hover: inverted icon (black on white) via PNG variant */
#tri-state-toggle.hovering {
    background-color: white;
}

#stepping-indicator.hovering {
    background-color: white;
    color: black;
}

#layout-toggle.hovering {
    background-color: white;
    color: black;
    transform: scale(1.1);
}

/* Hover effects for step buttons only */
#step-left:hover:not(:disabled),
#step-right:hover:not(:disabled) {
    background-color: var(--button-text-color, white);
    color: var(--button-bg-color, #555);
}

/* Disabled state for step buttons */
#step-left:disabled,
#step-right:disabled {
    opacity: 0.6;
    cursor: not-allowed;
    background-color: #444;
    color: #999;
    transform: scale(0.95);
    pointer-events: none;
}

#skill-search-toggle:hover {
    background-color: white;
    color: black;
}

#stepping-indicator {
    font-size: 12px;
}

#stepping-indicator.infinity-mode {
    font-size: 16px;
}

#layout-toggle {
    font-size: 16px;
    font-weight: bold;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    line-height: 1;
    transition: all 0.2s ease;
}

#skill-search-toggle .skill-search-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    line-height: 0;
    color: inherit;
}

#skill-search-toggle .skill-search-icon-svg {
    display: block;
}

.skill-search-modal-overlay {
    position: fixed;
    inset: 0;
    z-index: 10030;
    background: rgba(0, 0, 0, 0.35);
}

.skill-search-modal {
    position: absolute;
    left: 50%;
    top: 48px;
    width: min(340px, calc(100vw - 24px));
    max-height: min(460px, calc(100vh - 24px));
    overflow: hidden;
    background: #161b22;
    color: #f7f7f7;
    font-family: Arial, sans-serif;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    display: flex;
    flex-direction: column;
}

.skill-search-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
}

.skill-search-drag-handle {
    cursor: move;
    user-select: none;
    touch-action: none;
}

.skill-search-close {
    border: none;
    background: transparent;
    color: #fff;
    font-size: 20px;
    cursor: pointer;
}

.skill-search-input {
    margin: 0 10px 8px;
    padding: 8px;
    border-radius: 6px;
    border: 1px solid #3e4a57;
    background: #0f141a;
    color: #fff;
}

.skill-search-mode-row {
    display: flex;
    gap: 12px;
    padding: 0 10px 6px;
    font-size: 13px;
}

.skill-search-mode-option {
    display: inline-flex;
    align-items: center;
    gap: 4px;
}

.skill-search-results {
    overflow: auto;
    padding: 0 6px 8px;
}

.skill-search-result-item {
    width: 100%;
    text-align: left;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    cursor: pointer;
}

.skill-search-result-item:hover {
    background: rgba(255, 255, 255, 0.12);
}

.skill-search-result-title {
    font-weight: 600;
}

.skill-search-result-sub {
    font-size: 12px;
    opacity: 0.78;
    overflow-wrap: anywhere;
}

.skill-search-empty {
    padding: 8px;
    opacity: 0.7;
}
</style> 
