<script setup>
import { ref, onMounted, onUnmounted, watch, computed, nextTick } from 'vue';
import { getGlobalJobsDependency } from '@/modules/composables/useJobsDependency.mjs';
import { selectionManager } from '@/modules/core/selectionManager.mjs';
import { useColorPalette } from '@/modules/composables/useColorPalette.mjs';
import { applyPaletteToElement, syncSkillCardBackLinkPresentation } from '@/modules/composables/useColorPalette.mjs';
import { useResizeHandle } from '@/modules/composables/useResizeHandle.mjs';
import { useResumeListController } from '@/modules/core/globalServices';
import {
  canonicalSkillCardId,
  findExistingResumeSkillCopy,
  resolveSceneSkillCardElement,
  resumeSkillYearsMatchingScene,
} from '@/modules/utils/skillCardIdentity.mjs';
import { listResumes, getResumeOtherSections, getResumeEducation, getResumeData, updateSkillUrl } from '@/modules/api/resumeManagerApi.mjs';
import { reportError } from '@/modules/utils/errorReporting.mjs';
import { buildPrintHtml } from '@/modules/utils/buildPrintHtml.mjs';
import ResumeManager from './ResumeManager.vue';
import ResumeManagerDelete from './ResumeManagerDelete.vue';
import { ResumeDetailsEditor } from '@/modules/resume-details-editor';
import {
  REFRESH_ACTION,
  needsResumeListRefetch,
  resumeRefreshAction,
} from '@/modules/resume-details-editor/savedPayload.mjs';
import { hasServer } from '@/modules/core/hasServer.mjs';
import {
  LOCAL_DEV_QUIT_CONFIRM_MESSAGE,
  quitNeedsServerConfirm,
  requestLocalDevQuit,
} from '@/modules/api/localDevQuit.mjs';
import { isEducationDerivedJob, educationKeyOf } from '@/modules/data/ResumeJob.mjs';
import { skillDisplayName, skillLabelHtml, skillLabelText } from '@/modules/utils/skillLabel.mjs';
import { renderSkillCardResumeInnerHtml } from '@/modules/scene/cardMarkup.mjs';
import {
  openSkillInfoModal,
  markFocusedSkillLinkForJob,
  markSourceBizBackLinkForSkill,
  clearSourceBizBackLinkClass,
  scrollFocusedBizCardSkillIntoViewIfCropVisible,
  rememberSkillCardSourceBiz,
  getRememberedSkillCardSourceBiz,
  resolveSkillInfoSourceUrl,
} from '@/modules/utils/skillInfoModal.mjs';
import {
  canEditSkillUrl as canEditSkillUrlForResume,
  normalizeSkillUrlEditInput,
  skillUrlPersistReminder,
} from '@/modules/utils/skillUrlEdit.mjs';
import { effectiveStoredSkillUrl } from '@/modules/utils/skillUrlSync.mjs';
import { createBizCardDivId } from '@/modules/utils/bizCardUtils.mjs';
import { scrollResumeListingElementIntoView } from '@/modules/utils/resumeListScroll.mjs';
import { computeColorGridLayout } from '@/modules/utils/colorGridLayout.mjs';
import { usePointerDragOffset } from '@/modules/composables/usePointerDragOffset.mjs';

function getRuntimeBase() {
  const envBase = (import.meta?.env?.BASE_URL || '/');
  let base = envBase;

  // Runtime safeguard for GitHub Pages / other subpath hosting
  if (typeof window !== 'undefined') {
    const path = window.location.pathname || '/';
    const parts = path.split('/').filter(Boolean);
    const useSubpath = parts.length > 0 && (envBase === '/' || !path.startsWith(envBase));
    if (useSubpath) base = `/${parts[0]}/`;
  }

  return base.endsWith('/') ? base : `${base}/`;
}

function basePathJoin(relPath) {
  const b = getRuntimeBase();
  const p = relPath.startsWith('/') ? relPath.slice(1) : relPath;
  return `${b}${p}`;
}

// Define props
const props = defineProps({
  currentResumeId: { type: String, default: 'default' },
  noJobsLoaded: { type: Boolean, default: false }
});

// Define emits for parent communication
const emit = defineEmits(['resume-selected']);

// Get the same percentage as the resize handle
const { scenePercentage } = useResizeHandle();

// --- Resume dropdown state ---
const resumeList = ref([]);
const isDropdownOpen = ref(false);
const isUploadModalOpen = ref(false);
const isManageModalOpen = ref(false);
const resumeSelectorRef = ref(null);
const canUpload = hasServer();
// The public (static) site cannot save, so it offers no way into the editor.
const canEditResume = hasServer();

async function fetchResumeList() {
  try {
    const data = await listResumes();
    resumeList.value = Array.isArray(data) ? data : (data.resumes || []);
  } catch (error) {
    console.error('[ResumeContainer] Failed to fetch resume list:', error);
  }
}

function toggleDropdown() {
  isDropdownOpen.value = !isDropdownOpen.value;
}

function closeDropdown() {
  isDropdownOpen.value = false;
}

function selectResume(resumeId) {
  closeDropdown();
  if (!isCurrentResume(resumeId)) {
    emit('resume-selected', resumeId);
  }
}

function isCurrentResume(resumeId) {
  const current = props.currentResumeId;
  if (current === 'default' || !current) return resumeId === 'resume-6';
  return resumeId === current;
}

function openUploadModal() {
  closeDropdown();
  if (!canUpload) return;
  isUploadModalOpen.value = true;
}

function openManageModal() {
  closeDropdown();
  isManageModalOpen.value = true;
}

async function handleResumesDeleted(deletedIds) {
  try {
    resumeList.value = await listResumes();
  } catch (e) {
    console.warn('[ResumeContainer] Failed to refresh resume list after delete:', e);
  }
  if (deletedIds.includes(props.currentResumeId)) {
    emit('resume-selected', 'default');
  }
}

function handleResumeSelectedFromManage(resumeId) {
  if (resumeId && resumeId !== props.currentResumeId) {
    emit('resume-selected', resumeId);
  }
}

function handleResumeReparsedFromManage(resumeId) {
  if (resumeId) {
    // Force AppContent to reinitialize the resume system, even if reparse targets
    // the currently-selected resume.
    emit('resume-selected', resumeId);
  }
}

function handleOpenUploadFromManage() {
  isManageModalOpen.value = false;
  if (!canUpload) return;
  isUploadModalOpen.value = true;
}

async function printResume() {
  const id = props.currentResumeId;
  if (!id || id === 'default') return;
  try {
    // Get live jobs from memory
    const liveJobs = getGlobalJobsDependency().getJobsData();
    // Fetch skills/categories, other-sections, and education in parallel
    const [resumeData, otherSections, education] = await Promise.all([
      getResumeData(id),
      getResumeOtherSections(id),
      getResumeEducation(id),
    ]);
    const html = buildPrintHtml(liveJobs, resumeData.skills, resumeData.categories, otherSections, education);
    const win = window.open('', '_blank');
    win.document.write(html);
    win.document.close();
  } catch (err) {
    console.error('[ResumeContainer] printResume failed:', err);
    // Fallback to pre-rendered html
    window.open(`/api/resumes/${encodeURIComponent(id)}/html`, '_blank');
  }
}

// When no jobs are loaded AND no resume is selected: open Manage (if any exist) or Upload.
// If user-settings.currentResumeId (or startup selection) already names a resume, do not force
// the Manage Resumes dialog — the default selected resume is enough.
watch(() => props.noJobsLoaded, async (val) => {
  if (!val) {
    isManageModalOpen.value = false;
    isUploadModalOpen.value = false;
    return;
  }
  const selectedId = props.currentResumeId;
  if (selectedId && selectedId !== 'default') {
    isManageModalOpen.value = false;
    isUploadModalOpen.value = false;
    return;
  }
  try {
    const existing = await listResumes();
    if (existing.length > 0) {
      isManageModalOpen.value = true;
    } else {
      if (canUpload) openUploadModal();
    }
  } catch {
    if (canUpload) openUploadModal();
  }
}, { immediate: true });

function closeUploadModal() {
  isUploadModalOpen.value = false;
}

async function handleUploadSuccess(resumeId) {
  closeUploadModal();
  await fetchResumeList();
  emit('resume-selected', resumeId);
}

// Close dropdown when clicking outside
function handleOutsideClick(event) {
  if (resumeSelectorRef.value && !resumeSelectorRef.value.contains(event.target)) {
    closeDropdown();
  }
}

// Computed display name for current resume
// 9px top padding + 13px font + 14px line-height + 9px bottom padding = ~36px per row
const DROPDOWN_ROW_HEIGHT = 36
const dropdownMenuStyle = computed(() => {
  const rows = resumeList.value.length + 2 // +2 for Upload and Manage items
  const divider = 9 // 1px line + 8px vertical margin
  return { maxHeight: `${rows * DROPDOWN_ROW_HEIGHT + divider}px` }
})

const currentResumeDisplay = computed(() => {
  const current = props.currentResumeId;
  const effectiveId = (!current || current === 'default') ? 'resume-6' : current;
  const found = resumeList.value.find(r => r.id === effectiveId);
  return found?.displayName || current || 'Select Resume';
});

// Watch for currentResumeId prop changes
watch(
  () => props.currentResumeId,
  () => { /* display updates reactively via currentResumeDisplay */ }
);

// Fetch resume list and renderer config on mount
onMounted(async () => {
  try {
    await fetchResumeList();
    document.addEventListener('click', handleOutsideClick);
  } catch (error) {
    console.error('[ResumeContainer] Failed to initialize resume container:', error);
  }
});
const resumeContentWrapperRef = ref(null);
// Use Vue 3 provide/inject instead of window.resumeListController
const resumeListController = useResumeListController();

// Console: filter by "ResumeContainer" or "SkillCard" to see skill-card + resume listing messages (verbose logs use console.debug)

// Calculate resume percentage as 100 minus scene percentage
const resumePercentage = computed(() => {
  return 100 - Math.round(scenePercentage.value);
});

// Use the color palette composable
const {
  orderedPaletteNames,
  filenameToNameMap,
  currentPaletteFilename,
  setCurrentPalette,
  imagePublicUrlByPaletteName,
  currentPalette,
  paletteSaturationMultiplier,
  setPaletteSaturationMultiplier
} = useColorPalette();

const currentPaletteImageUrl = computed(
  () => (currentPaletteFilename.value && imagePublicUrlByPaletteName.value?.[currentPaletteFilename.value]) || null
);
const showPaletteImageModal = ref(false);

const paletteColorMapIconUrl = basePathJoin('static_content/icons/color-map-icon.svg');
const currentPaletteColors = computed(() => (Array.isArray(currentPalette.value) ? currentPalette.value : []));
const showPaletteColorMapModal = ref(false);
/** Grid packing for the color-map modal; content area matches the source-image modal's 300x300px cap. */
const PALETTE_COLORMAP_CONTAINER_SIZE = 300;
const PALETTE_COLORMAP_GAP = 3;
const PALETTE_SATURATION_MIN = 0.0;
const PALETTE_SATURATION_MAX = 3.0;
const paletteColorMapGridLayout = computed(() =>
  computeColorGridLayout(currentPaletteColors.value.length, PALETTE_COLORMAP_CONTAINER_SIZE, PALETTE_COLORMAP_GAP)
);
const paletteSaturationSliderModel = computed({
  get: () => paletteSaturationMultiplier.value,
  set: (val) => setPaletteSaturationMultiplier(val)
});

/**
 * Drag-to-move for the color-map modal; reused from Scene3DSettings' pointer-drag pattern.
 * Unlike Scene3DSettings' modal (position: absolute; left/top: 50%, recentered via
 * centerTransformStyle's translate(-50%, -50%)), this modal is centered by its overlay's
 * flex `align-items/justify-content: center` (same as .palette-image-modal). It must NOT
 * also apply a -50%/-50% transform on top of that — doing so double-centers it (shifts it
 * up-left by half its own size), which is what pushed its header above the viewport on
 * shorter screens once the saturation-slider row made the modal taller. So we read the raw
 * `dragOffset` and build a plain translate(x, y) here instead of using centerTransformStyle.
 */
const paletteColorMapModalRef = ref(null);
const {
  dragOffset: paletteColorMapDragOffset,
  isDragging: isPaletteColorMapDragging,
  startPointerDrag: startPaletteColorMapDrag,
  resetDragOffset: resetPaletteColorMapDragOffset
} = usePointerDragOffset({
  getModalSize: () => {
    const el = paletteColorMapModalRef.value;
    if (el) {
      const r = el.getBoundingClientRect();
      return { width: r.width || 332, height: r.height || 362 };
    }
    return { width: 332, height: 362 };
  }
});
const paletteColorMapTransformStyle = computed(() => ({
  transform: `translate(${paletteColorMapDragOffset.value.x}px, ${paletteColorMapDragOffset.value.y}px)`
}));
/** Reset drag position each time the modal is (re)opened, rather than persisting it across close/reopen. */
watch(showPaletteColorMapModal, (isOpen, wasOpen) => {
  if (isOpen && !wasOpen) {
    resetPaletteColorMapDragOffset();
  }
});
/** Drag from anywhere on the modal chrome except the close button and the saturation slider. */
function onPaletteColorMapPointerDown(e) {
  const el = e.target;
  if (!(el instanceof Element)) return;
  if (el.closest('.palette-colormap-modal-close, .palette-colormap-saturation-input')) return;
  startPaletteColorMapDrag(e);
}

// Debug palette loading
watch(orderedPaletteNames, () => {}, { immediate: true });
watch(currentPaletteFilename, () => {}, { immediate: true });

// Sort dropdown uses string keys because native <select> cannot bind object values reliably
const SORT_OPTIONS = [
  { key: 'outline-asc', rule: { field: 'outline', direction: 'asc' }, text: 'Outline order' },
  { key: 'startDate-desc', rule: { field: 'startDate', direction: 'desc' }, text: 'Start Date (Newest First)' },
  { key: 'startDate-asc', rule: { field: 'startDate', direction: 'asc' }, text: 'Start Date (Oldest First)' },
  { key: 'endDate-desc', rule: { field: 'endDate', direction: 'desc' }, text: 'End Date (Newest First)' },
  { key: 'endDate-asc', rule: { field: 'endDate', direction: 'asc' }, text: 'End Date (Oldest First)' },
  { key: 'employer-asc', rule: { field: 'employer', direction: 'asc' }, text: 'Employer (A-Z)' },
  { key: 'role-asc', rule: { field: 'role', direction: 'asc' }, text: 'Role (A-Z)' },
  { key: 'original-asc', rule: { field: 'original', direction: 'asc' }, text: 'Original order' },
];
const sortRuleKey = ref('startDate-desc');

function sortRuleToKey(rule) {
  if (!rule || !rule.field) return 'startDate-desc';
  const key = `${rule.field}-${rule.direction || 'asc'}`;
  return SORT_OPTIONS.some((o) => o.key === key) ? key : 'startDate-desc';
}

// Watch for sort dropdown change and apply to controller (updates resume list and selection)
watch(sortRuleKey, (key) => {
  const option = SORT_OPTIONS.find((o) => o.key === key);
  if (option && resumeListController) {
    resumeListController.applySortRule(option.rule);
  }
}, { immediate: false });

// Watch for changes in the color palette selection and save them
watch(currentPaletteFilename, async (newFilename) => {
  if (newFilename) {
    await setCurrentPalette(newFilename);
  }
});

const sortOptions = SORT_OPTIONS;

const resumeListingActiveCount = ref(0);
const canRestoreAllResumeDivs = ref(false);
const canNavigateResumeListing = computed(() => resumeListingActiveCount.value > 0);
const canClearResumeDivs = computed(() => resumeListingActiveCount.value > 0);

function syncResumeListingControls() {
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (!controller || typeof controller.getActiveOrderedEntries !== 'function') {
    resumeListingActiveCount.value = 0;
    canRestoreAllResumeDivs.value = false;
    return;
  }
  resumeListingActiveCount.value = controller.getActiveOrderedEntries().length;
  canRestoreAllResumeDivs.value = typeof controller.canRestoreAllResumeDivs === 'function'
    ? controller.canRestoreAllResumeDivs()
    : false;
}

function onResumeListingChanged() {
  syncResumeListingControls();
}

// Methods for buttons - these will now call the legacy controller via provide/inject
function selectFirst() {
  if (!canNavigateResumeListing.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller) {
    controller.goToFirstResumeItem();
  } else {
    console.error('[ResumeContainer] ResumeListController not available via provide/inject or window!');
  }
}
function selectLast() {
  if (!canNavigateResumeListing.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller) {
    controller.goToLastResumeItem();
  } else {
    console.error('[ResumeContainer] ResumeListController not available for selectLast!');
  }
}
function clearAllResumeDivs() {
  if (!canClearResumeDivs.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller && typeof controller.clearAllResumeDivsFromListing === 'function') {
    controller.clearAllResumeDivsFromListing();
  } else {
    console.error('[ResumeContainer] ResumeListController not available for clearAllResumeDivs!');
  }
}
function loadAllResumeDivs() {
  if (!canRestoreAllResumeDivs.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller && typeof controller.restoreAllResumeDivsToListing === 'function') {
    controller.restoreAllResumeDivsToListing();
  } else {
    console.error('[ResumeContainer] ResumeListController not available for loadAllResumeDivs!');
  }
}
function selectNext() {
  if (!canNavigateResumeListing.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller) {
    controller.goToNextResumeItem();
  } else {
    console.error('[ResumeContainer] ResumeListController not available for selectNext!');
  }
}
function selectPrevious() {
  if (!canNavigateResumeListing.value) return;
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller) {
    controller.goToPreviousResumeItem();
  } else {
    console.error('[ResumeContainer] ResumeListController not available for selectPrevious!');
  }
}

// Resume-view skill card: one card per skill. Years match the scene card
// (data-total-years-experience, else inclusive durationMonths).
const selectedCardSnapshot = ref(null);
/** When true, the skill card is removed from the resume listing container (hidden) until selection changes. */
const resumeSkillCardDismissed = ref(false);
function updateSelectedCardSnapshot() {
  selectedCardSnapshot.value = selectionManager?.selectedCard ?? null;
  resumeSkillCardDismissed.value = false;
  nextTick(syncSkillResumeDivSelection);
}

/** Keep skill-resume-div .selected in sync with selection (scene and resume state identical). */
function syncSkillResumeDivSelection() {
  const sel = selectionManager?.selectedCard;
  const selectedSkillId = sel?.type === 'skill' ? sel?.skillCardId : null;
  const list = document.getElementById('resume-content-div-list') || document.getElementById('resume-content-div');
  if (!list) return;
  list.querySelectorAll('.skill-resume-div, .appended-skill-resume-div').forEach((el) => {
    const id = el.getAttribute('data-skill-card-id') ?? '';
    if (id === selectedSkillId) {
      el.classList.add('selected');
      el.classList.remove('hovered');
    } else {
      el.classList.remove('selected');
    }
    // .selected toggle changes which --data-foreground-color-* var paints the text;
    // back-arrow icon variant must be recomputed every time, not just at row creation.
    syncSkillCardBackLinkPresentation(el);
  });
}
function referencingJobsFromBizCardIds(idsStr) {
  if (!idsStr) return { referencingJobNumbers: [], jobs: [] };
  const bizCardIds = idsStr.split(',').map(s => s.trim()).filter(Boolean);
  const referencingJobNumbers = [];
  const jobs = [];
  const jobsList = getGlobalJobsDependency().getJobsData();
  for (const bizCardId of bizCardIds) {
    const bizEl = document.getElementById(bizCardId) || document.querySelector(`[id="${bizCardId}"]`);
    const jobNum = bizEl != null ? parseInt(bizEl.getAttribute('data-job-number'), 10) : NaN;
    if (Number.isNaN(jobNum) || jobNum < 0 || !Array.isArray(jobsList) || jobNum >= jobsList.length) continue;
    referencingJobNumbers.push(jobNum);
    jobs.push(jobsList[jobNum]);
  }
  return { referencingJobNumbers, jobs };
}
const selectedSkillCard = computed(() => {
  const card = selectedCardSnapshot.value;
  if (card?.type !== 'skill' || typeof card.skillCardId !== 'string') return null;
  const el = resolveSceneSkillCardElement(card.skillCardId);
  const skillName = el?.getAttribute('data-skill-name') ?? '';
  const idsStr = el?.getAttribute('data-referencing-biz-card-ids');
  if (!idsStr) return { skillName, referencingJobNumbers: [], totalYearsExperience: 0 };
  const { referencingJobNumbers, jobs } = referencingJobsFromBizCardIds(idsStr);
  const totalYearsExperience = resumeSkillYearsMatchingScene(el, jobs, skillName);
  return { skillName, referencingJobNumbers, totalYearsExperience };
});
/** Red X: remove the skill card from the resume listing container (hide it); does not clear scene selection. */
function removeSkillCardFromResumeListing() {
  resumeSkillCardDismissed.value = true;
}
function goToJob(jobNumber) {
  const skillCardId = selectionManager?.selectedCard?.type === 'skill'
    ? selectionManager.selectedCard.skillCardId
    : (selectedCardSnapshot.value?.type === 'skill' ? selectedCardSnapshot.value.skillCardId : null);
  const slug = selectedSkillCard.value?.skillName;
  const bizCardId = createBizCardDivId(jobNumber);
  // Highlight back-arrow first so the two-way link is visible before scroll.
  if (skillCardId && bizCardId) {
    markSourceBizBackLinkForSkill(skillCardId, bizCardId);
  }
  selectionManager?.selectCard({ type: 'biz', jobNumber }, 'ResumeContainer.skillCardJobClick');
  if (slug) {
    markFocusedSkillLinkForJob(jobNumber, slug);
    scrollFocusedBizCardSkillIntoViewIfCropVisible(jobNumber, slug);
  }
}

// --- Resume Details Editor state ---
const isDetailsEditorOpen = ref(false);
const detailsEditorInitialTab = ref('meta');
const detailsEditorInitialJobIndex = ref(null);
/** Education object key (e.g. "0") when opening the editor on the Education tab from an education-as-job row. */
const detailsEditorInitialEducationKey = ref('');

// --- About modal (hero phrase) ---
const isAboutModalOpen = ref(false);
const isQuitting = ref(false);
const quitConfirmOpen = ref(false);
const quitNotice = ref('');
const quitFailed = ref(false);
const README_PREVIEW_PATH = 'readme-preview.html';
const aboutHtml = `
<p><strong>resume-flyer</strong> is an interactive resume explorer. Business and skill cards glide into place as you browse your career in 3D or in a linear list. Upload a DOCX or PDF resume and it is parsed into your employment experience and technical skills. You explore them as <strong>business cards</strong> (one per job) and <strong>skill cards</strong> (one per skill). Add details, dates, and skills for each job, then print your revised resume as a new HTML file.</p>
<p>Open github project: <a href="https://github.com/sbecker11/resume-flyer" target="_blank" rel="noopener noreferrer">github.com/sbecker11/resume-flyer</a></p>
`.trim();

function openAboutModal() {
  // Avoid stacking modals; keep UX simple.
  isDetailsEditorOpen.value = false;
  if (!isQuitting.value) {
    quitConfirmOpen.value = false;
    quitNotice.value = '';
    quitFailed.value = false;
  }
  isAboutModalOpen.value = true;
}

function closeAboutModal() {
  if (!isQuitting.value) quitConfirmOpen.value = false;
  isAboutModalOpen.value = false;
}

function cancelQuitConfirm() {
  quitConfirmOpen.value = false;
}

async function performLocalQuit() {
  if (isQuitting.value) return;
  isQuitting.value = true;
  quitFailed.value = false;
  quitNotice.value = '';
  try {
    const result = await requestLocalDevQuit();
    const accepted = result?.message || 'Stopping the local resume-flyer dev servers for this checkout.';
    quitNotice.value = `${accepted} This page will go offline once those servers exit.`;
  } catch (error) {
    reportError(error, '[ResumeContainer] Failed to quit local resume-flyer');
    quitFailed.value = true;
    quitNotice.value = error instanceof Error ? error.message : String(error);
    isQuitting.value = false;
  }
}

async function quitLocalApp() {
  if (isQuitting.value || quitConfirmOpen.value) return;
  if (!quitNeedsServerConfirm(hasServer)) {
    await performLocalQuit();
    return;
  }
  quitFailed.value = false;
  quitNotice.value = '';
  quitConfirmOpen.value = true;
}

async function confirmQuitLocalApp() {
  if (isQuitting.value) return;
  quitConfirmOpen.value = false;
  await performLocalQuit();
}

function openReadmePreview() {
  window.open(basePathJoin(README_PREVIEW_PATH), '_blank', 'noopener,noreferrer');
}

function handleGlobalKeyDown(e) {
  if (!isAboutModalOpen.value) return;
  if (e?.key !== 'Escape') return;
  if (quitConfirmOpen.value) {
    cancelQuitConfirm();
    return;
  }
  closeAboutModal();
}

function openDetailsModal(tab = 'meta', jobIndex = null, educationKey = null) {
  detailsEditorInitialTab.value = tab;
  detailsEditorInitialJobIndex.value = jobIndex;
  detailsEditorInitialEducationKey.value =
    educationKey != null && String(educationKey).length ? String(educationKey) : '';
  isDetailsEditorOpen.value = true;
}

async function handleEditJobSkills(e) {
  const { jobNumber } = e.detail || {};
  if (jobNumber == null) return;
  const id = props.currentResumeId;
  if (!id || id === 'default') return;
  const current = selectionManager?.getSelectedJobNumber?.() ?? null;
  if (current !== jobNumber) {
    selectionManager?.selectJobNumber(jobNumber, 'ResumeContainer.handleEditJobSkills');
  }
  const jobs = getGlobalJobsDependency().getJobsData();
  const job = jobs[jobNumber];
  if (isEducationDerivedJob(job)) {
    openDetailsModal('education', null, educationKeyOf(job));
    return;
  }
  openDetailsModal('job-skills', jobNumber);
}

function handleOpenResumeDetails(e) {
  if (!canEditResume) return;
  const d = e.detail || {};
  const { tab, jobIndex, educationKey } = d;
  if (!tab) return;
  if (tab === 'education') {
    setTimeout(() => openDetailsModal('education', null, educationKey ?? ''), 0);
    return;
  }
  if (jobIndex == null) return;
  setTimeout(() => openDetailsModal(tab, jobIndex), 0);
}

async function handleDetailsSaved(payload) {
  // Only refetch resume list when Meta was saved (display name etc.); refetching on job/skills save
  // would re-render the container and wipe the imperatively-built resume item listing (rDivs).
  if (needsResumeListRefetch(payload)) {
    try {
      await fetchResumeList();
    } catch (err) {
      reportError(err, '[ResumeContainer] handleDetailsSaved fetchResumeList failed', 'Continuing with the stale resume list');
    }
  }
  const action = resumeRefreshAction(payload);
  switch (action) {
    case REFRESH_ACTION.RELOAD:
      // Skill identity or job membership changed; scene skill cards and bizCard titles are built
      // once, so force AppContent to reload the currently-selected resume in-place.
      emit('resume-selected', props.currentResumeId);
      return;
    case REFRESH_ACTION.PATCH_JOB:
      await patchJobSkillsFromSavedPayload(payload);
      return;
    case REFRESH_ACTION.REFETCH_LIST:
    case REFRESH_ACTION.NONE:
      return;
    default:
      throw new Error(`[ResumeContainer] handleDetailsSaved: unknown refresh action "${action}"`);
  }
}

async function patchJobSkillsFromSavedPayload(payload) {
  const { jobIndex, skillIDs, jobSkills: payloadJobSkills } = payload;
  const jobs = getGlobalJobsDependency().getJobsData();
  if (!jobs[jobIndex]) return;
  const oldSkillIDs = jobs[jobIndex].skillIDs || [];
  jobs[jobIndex].skillIDs = skillIDs;
  try {
    let newJobSkills = payloadJobSkills;
    if (!newJobSkills || typeof newJobSkills !== 'object') {
      const resumeData = await getResumeData(props.currentResumeId);
      const skillsMap = resumeData?.skills || {};
      newJobSkills = {};
      for (const sid of skillIDs) {
        const skill = skillsMap[sid];
        newJobSkills[sid] = skill?.name ?? sid;
      }
    }
    jobs[jobIndex]['job-skills'] = newJobSkills;
    window.dispatchEvent(new CustomEvent('job-skills-updated', {
      detail: { jobIndex, skillIDs, oldSkillIDs, jobSkills: newJobSkills }
    }));
  } catch (err) {
    reportError(err, `[ResumeContainer] patchJobSkillsFromSavedPayload failed for job ${jobIndex}`, 'Reverting skillIDs to the previous value');
    jobs[jobIndex].skillIDs = oldSkillIDs;
    throw err;
  }
}

const resumeSkillCardRef = ref(null);
async function applyPaletteToResumeSkillCard() {
  await nextTick();
  const el = resumeSkillCardRef.value;
  if (el && selectedSkillCard.value?.referencingJobNumbers?.length) {
    try {
      await applyPaletteToElement(el);
    } catch (e) {
      console.warn('[ResumeContainer] applyPaletteToResumeSkillCard:', e);
    }
  }
}
watch([selectedSkillCard, resumeSkillCardDismissed, currentPaletteFilename], applyPaletteToResumeSkillCard);

function scrollResumeSkillCardIntoView() {
  nextTick(() => {
    const el = resumeSkillCardRef.value;
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  });
}

/** Get skill card data from the canonical scene card (never the hidden clone). */
function getSkillCardDataFromId(skillCardId) {
  const canonicalId = canonicalSkillCardId(skillCardId);
  let el = resolveSceneSkillCardElement(canonicalId || skillCardId);
  if (!el && canonicalId) {
    el = document.querySelector(`[id="${canonicalId}"], [id="${canonicalId}-clone"]`);
  }
  if (!el && canonicalId) {
    const scenePlane = document.getElementById('scene-plane');
    if (scenePlane) {
      el = scenePlane.querySelector(`[id="${canonicalId}"], [id="${canonicalId}-clone"]`) || scenePlane.querySelector(`.skill-card-div[id="${canonicalId}"], .skill-card-div[id="${canonicalId}-clone"]`);
    }
  }
  if (el?.classList?.contains('clone') && canonicalId) {
    const original = document.getElementById(canonicalId);
    if (original && !original.classList.contains('clone')) el = original;
  }
  if (!el) return null;
  let skillName = el.getAttribute('data-skill-name') ?? '';
  if (!skillName && el.querySelector) {
    const label = el.querySelector('.skill-card-label');
    if (label) skillName = (label.textContent || '').trim();
  }
  const idsStr = el.getAttribute('data-referencing-biz-card-ids');
  if (!idsStr) return { skillName, referencingJobNumbers: [], totalYearsExperience: resumeSkillYearsMatchingScene(el, []) };
  const { referencingJobNumbers, jobs } = referencingJobsFromBizCardIds(idsStr);
  const totalYearsExperience = resumeSkillYearsMatchingScene(el, jobs, skillName);
  return { skillName, referencingJobNumbers, totalYearsExperience };
}

// Dedupe: only append one copy per skill selection (multiple sources fire: event, watch, direct call)
let _lastAppendedSkillCardId = '';
let _lastAppendedAt = 0;
const APPEND_DEBOUNCE_MS = 500;

/** Append a copy of the selected skill card (skillDiv) to the end of the resume listing and scroll it into view. If a copy is already in the list, only scroll it into view. Returns true if a new copy was appended, false if only scrolled to existing. */
function appendSkillCardCopyToResumeListing(skillCardId, retryCount = 0) {
  skillCardId = canonicalSkillCardId(skillCardId);
  if (!skillCardId) return false;
  const data = getSkillCardDataFromId(skillCardId);
  if (!data) {
    if (retryCount < 2) {
      setTimeout(() => appendSkillCardCopyToResumeListing(skillCardId, retryCount + 1), 80);
    }
    return false;
  }
  if (!data.skillName) {
    if (retryCount < 2) {
      setTimeout(() => appendSkillCardCopyToResumeListing(skillCardId, retryCount + 1), 80);
    } else {
      console.warn('[ResumeContainer] appendSkillCardCopyToResumeListing: no skill name for', skillCardId);
    }
    return false;
  }
  // Single ordered list = scroll container's contentHolder (#resume-content-div-list).
  const scroller = (resumeListController || window.resumeFlyer?.resumeListController)?.scrollContainer;
  const listEl = document.getElementById('resume-content-div-list');
  const appendTarget = listEl || document.getElementById('resume-content-div');
  if (!appendTarget) {
    console.warn('[ResumeContainer] appendSkillCardCopyToResumeListing: container not found');
    return false;
  }
  const list = (scroller && scroller.contentHolder) ? scroller.contentHolder : appendTarget;
  const existingCopy = findExistingResumeSkillCopy(list, skillCardId, data.skillName);
  if (existingCopy) {
    const scrollport = document.getElementById('resume-content-listing');
    scrollResumeListingElementIntoView(existingCopy, scrollport, { behavior: 'smooth' });
    return false;
  }
  const now = Date.now();
  if (skillCardId === _lastAppendedSkillCardId && now - _lastAppendedAt < APPEND_DEBOUNCE_MS) {
    return false; // already appended this card recently (same click)
  }
  _lastAppendedSkillCardId = skillCardId;
  _lastAppendedAt = now;

  const colorIndex = data.referencingJobNumbers?.[0] ?? 0;
  const backIconUrl = basePathJoin('static_content/icons/anchors/icons8-back-16-black.png');

  const copy = document.createElement('div');
  copy.className = 'skill-resume-div appended-skill-resume-div';
  copy.setAttribute('data-color-index', String(colorIndex));
  if (skillCardId) copy.setAttribute('data-skill-card-id', skillCardId);
  if (data.skillName) copy.setAttribute('data-skill-name', data.skillName);
  const skillSlug = data.skillName;
  const skillObj = getGlobalJobsDependency().getSkillsData()[skillSlug];
  // Pencil only in local run mode (Express backend). Static/GitHub Pages is read-only.
  const canEditSkillUrl = canEditSkillUrlForResume(hasServer(), props.currentResumeId);
  const infoUrl = resolveSkillInfoSourceUrl(
    skillSlug,
    skillObj?.name || skillSlug,
    skillObj ? { [skillSlug]: skillObj } : null
  );
  copy.innerHTML = renderSkillCardResumeInnerHtml({
    skillSlug,
    skillObj,
    totalYears: data.totalYearsExperience,
    referencingJobNumbers: data.referencingJobNumbers || [],
    backIconUrl,
    bizCardIdForJob: (jobNum) => createBizCardDivId(jobNum),
    infoUrl,
    showUrlEdit: canEditSkillUrl,
  });

  const urlLink = copy.querySelector('.skill-card-info-url');
  if (urlLink) {
    urlLink.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }

  const urlEditBtn = copy.querySelector('.skill-url-edit-btn');
  if (urlEditBtn) {
    urlEditBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSkillUrlEditPrompt(skillSlug);
    });
  }

  const closeBtn = copy.querySelector('.skill-resume-div-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rlc = resumeListController || window.resumeFlyer?.resumeListController;
      if (rlc && typeof rlc.removeSkillFromResumeListOrder === 'function') {
        rlc.removeSkillFromResumeListOrder(skillCardId);
      }
      const allDivs = window.resumeFlyer?.allDivs;
      if (allDivs && Array.isArray(allDivs.skillResumeDivs)) {
        const i = allDivs.skillResumeDivs.indexOf(copy);
        if (i !== -1) allDivs.skillResumeDivs.splice(i, 1);
      }
      const nextSibling = copy.nextElementSibling;
      copy.remove();
      if (nextSibling) {
        nextTick(() => {
          const scrollport = document.getElementById('resume-content-listing');
          if (scrollport) {
            const elTop = nextSibling.getBoundingClientRect().top;
            const portTop = scrollport.getBoundingClientRect().top;
            scrollport.scrollTop += elTop - portTop - 5;
          }
        });
      }
    });
  }
  copy.querySelectorAll('.skill-resume-div-back-link').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const jobNum = parseInt(btn.getAttribute('data-job-number'), 10);
      if (!Number.isNaN(jobNum)) {
        const bizCardId = btn.getAttribute('data-biz-card-id') || createBizCardDivId(jobNum);
        // Highlight back-arrow first so the two-way link is visible before scroll.
        if (skillCardId && bizCardId) {
          markSourceBizBackLinkForSkill(skillCardId, bizCardId);
        }
        rememberSkillCardSourceBiz(skillCardId, bizCardId);
        selectionManager?.selectCard({ type: 'biz', jobNumber: jobNum }, 'ResumeContainer.appendedCopyBackLink');
        markFocusedSkillLinkForJob(jobNum, skillSlug);
        scrollFocusedBizCardSkillIntoViewIfCropVisible(jobNum, skillSlug);
      }
    });
  });
  // Hover: keep scene skill-card-div and resume skill-resume-div in sync (same as biz pair)
  copy.addEventListener('mouseenter', () => {
    const sel = selectionManager?.selectedCard;
    const isSelected = sel?.type === 'skill' && sel?.skillCardId === skillCardId;
    if (!isSelected) {
      copy.classList.add('hovered');
      syncSkillCardBackLinkPresentation(copy);
      const sceneCard = document.getElementById(skillCardId) || document.getElementById(`${skillCardId}-clone`);
      if (sceneCard?.classList.contains('skill-card-div')) {
        sceneCard.classList.add('hovered');
        syncSkillCardBackLinkPresentation(sceneCard);
      }
    }
  });
  copy.addEventListener('mouseleave', () => {
    copy.classList.remove('hovered');
    syncSkillCardBackLinkPresentation(copy);
    const sceneCard = document.getElementById(skillCardId) || document.getElementById(`${skillCardId}-clone`);
    if (sceneCard?.classList.contains('skill-card-div')) {
      sceneCard.classList.remove('hovered');
      syncSkillCardBackLinkPresentation(sceneCard);
    }
  });
  // Click: same as biz-resume-div — unselected → select; selected → unselect
  copy.addEventListener('click', (e) => {
    if (e.target.closest('.skill-resume-div-close') || e.target.closest('.skill-resume-div-back-link') || e.target.closest('.skill-info-modal-btn') || e.target.closest('.skill-url-edit-btn') || e.target.closest('.skill-card-info-url')) return;
    if (!skillCardId) return;
    const sel = selectionManager?.selectedCard;
    if (sel?.type === 'skill' && sel?.skillCardId === skillCardId) {
      clearSourceBizBackLinkClass();
      selectionManager.clearSelection('ResumeContainer.skillResumeDivClick');
    } else {
      const remembered = getRememberedSkillCardSourceBiz(skillCardId);
      if (remembered == null) clearSourceBizBackLinkClass();
      selectionManager.selectCard({ type: 'skill', skillCardId }, 'ResumeContainer.skillResumeDivClick');
      if (remembered != null) markSourceBizBackLinkForSkill(skillCardId, remembered);
    }
  });

  if (scroller && typeof scroller.appendFooterItem === 'function') {
    scroller.appendFooterItem(copy);
  } else {
    appendTarget.appendChild(copy);
  }
  const allDivs = window.resumeFlyer?.allDivs;
  if (allDivs && Array.isArray(allDivs.skillResumeDivs)) allDivs.skillResumeDivs.push(copy);

  const rlc = resumeListController || window.resumeFlyer?.resumeListController;
  if (rlc && typeof rlc.notifySkillAddedToResumeListing === 'function') {
    rlc.notifySkillAddedToResumeListing(skillCardId);
  }

  applyPaletteToElement(copy)
    .then(() => {
      syncSkillCardBackLinkPresentation(copy);
    })
    .catch((e) => console.warn('[ResumeContainer] applyPaletteToElement for appended copy:', e));
  nextTick(() => {
    syncSkillResumeDivSelection();
    const scrollport = document.getElementById('resume-content-listing');
    scrollResumeListingElementIntoView(copy, scrollport, { behavior: 'smooth' });
  });
  return true;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function onResumeSkillCardScrollIntoView(event) {
  const skillCardId = event?.detail?.skillCardId;
  if (!skillCardId) return;
  appendSkillCardCopyToResumeListing(skillCardId);
}

function onResumeContentWrapperScroll() {
  // Scroll position is content-dependent (geometry changes on each resume load) — not persisted.
}

watch(resumeContentWrapperRef, (_newRef) => {
  // No scroll restoration — scroll position is not persisted across loads.
}, { immediate: true });

// When selection becomes a skill card, append copy and scroll (primary path; event is fallback)
watch(
  selectedCardSnapshot,
  (newCard, oldCard) => {
    if (newCard?.type !== 'skill' || !newCard?.skillCardId) return;
    if (oldCard?.skillCardId === newCard.skillCardId) return; // same card, avoid duplicate append
    nextTick(() => {
      appendSkillCardCopyToResumeListing(newCard.skillCardId);
    });
  },
  { flush: 'post' }
);

function syncSortRuleKeyFromController() {
  const controller = resumeListController || window.resumeFlyer?.resumeListController;
  if (controller && typeof controller.getCurrentSortRule === 'function') {
    const rule = controller.getCurrentSortRule();
    sortRuleKey.value = sortRuleToKey(rule);
  }
}
function onSortRuleChanged(e) {
  if (e.detail?.sortRule) sortRuleKey.value = sortRuleToKey(e.detail.sortRule);
}
function onAppStateLoadedForSort() {
  nextTick(syncSortRuleKeyFromController);
}

onMounted(() => {
  updateSelectedCardSnapshot();
  selectionManager?.eventTarget?.addEventListener('card-selected', updateSelectedCardSnapshot);
  selectionManager?.eventTarget?.addEventListener('selection-cleared', updateSelectedCardSnapshot);
  selectionManager?.eventTarget?.addEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  window.addEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  document.addEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  window.addEventListener('sort-rule-changed', onSortRuleChanged);
  window.addEventListener('resume-listing-changed', onResumeListingChanged);
  window.addEventListener('app-state-loaded', onAppStateLoadedForSort);
  window.addEventListener('edit-job-skills', handleEditJobSkills);
  window.addEventListener('open-resume-details', handleOpenResumeDetails);
  window.addEventListener('skill-urls-changed', onSharedSkillUrlsChanged);
  document.addEventListener('keydown', handleGlobalKeyDown);
  nextTick(() => { setTimeout(() => { syncSortRuleKeyFromController(); syncResumeListingControls(); }, 100); });
  window.__resumeAppendSkillCardCopy = appendSkillCardCopyToResumeListing;
});
onUnmounted(() => {
  document.removeEventListener('click', handleOutsideClick);
  document.removeEventListener('keydown', handleGlobalKeyDown);
  selectionManager?.eventTarget?.removeEventListener('card-selected', updateSelectedCardSnapshot);
  selectionManager?.eventTarget?.removeEventListener('selection-cleared', updateSelectedCardSnapshot);
  selectionManager?.eventTarget?.removeEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  window.removeEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  document.removeEventListener('skill-resume-div-scrollIntoView', onResumeSkillCardScrollIntoView);
  window.removeEventListener('sort-rule-changed', onSortRuleChanged);
  window.removeEventListener('resume-listing-changed', onResumeListingChanged);
  window.removeEventListener('app-state-loaded', onAppStateLoadedForSort);
  window.removeEventListener('edit-job-skills', handleEditJobSkills);
  window.removeEventListener('open-resume-details', handleOpenResumeDetails);
  window.removeEventListener('skill-urls-changed', onSharedSkillUrlsChanged);
  delete window.__resumeAppendSkillCardCopy;
});

function scrollSceneSkillCardIntoView() {
  const card = selectedCardSnapshot.value;
  if (card?.type !== 'skill' || !card.skillCardId) return;
  const sceneSkillCard = document.getElementById(card.skillCardId);
  if (sceneSkillCard) sceneSkillCard.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
}
function onResumeSkillCardClick(event) {
  if (event.target.closest('.skill-resume-div-close') || event.target.closest('.skill-resume-div-back-link') || event.target.closest('.skill-info-modal-btn') || event.target.closest('.skill-url-edit-btn') || event.target.closest('.skill-card-info-url')) return;
  scrollSceneSkillCardIntoView();
}

/**
 * Refresh displayed info URLs on all resume copies of a skill after edit/clear.
 * @param {string} skillSlug
 */
function syncResumeSkillInfoUrlDisplay(skillSlug) {
  if (!skillSlug || typeof document === 'undefined') return;
  const skillsData = getGlobalJobsDependency().getSkillsData();
  const skillObj = skillsData[skillSlug];
  const displayUrl = resolveSkillInfoSourceUrl(
    skillSlug,
    skillObj?.name || skillSlug,
    skillObj ? { [skillSlug]: skillObj } : null
  );
  const esc = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(skillSlug) : String(skillSlug).replace(/"/g, '\\"');
  document.querySelectorAll(
    `.skill-resume-div[data-skill-name="${esc}"] .skill-card-info-url, .appended-skill-resume-div[data-skill-name="${esc}"] .skill-card-info-url`
  ).forEach((link) => {
    link.setAttribute('href', displayUrl);
    link.setAttribute('title', displayUrl);
    link.textContent = displayUrl;
  });
}

function onSharedSkillUrlsChanged() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll(
    '.skill-resume-div[data-skill-name], .appended-skill-resume-div[data-skill-name]'
  ).forEach((el) => {
    const slug = el.getAttribute('data-skill-name');
    if (slug) syncResumeSkillInfoUrlDisplay(slug);
  });
}

/**
 * Prompt to set/clear a skill's custom info URL.
 * Static mode saves into the shared catalog; a reachable sync API publishes it to other apps.
 * @param {string} skillSlug
 */
async function openSkillUrlEditPrompt(skillSlug) {
  if (!skillSlug) return;
  const resumeId = props.currentResumeId;
  if (!canEditSkillUrlForResume(hasServer(), resumeId)) {
    alert('Select a saved resume to edit skill URLs.');
    return;
  }
  const jobsDep = getGlobalJobsDependency();
  const skillsData = jobsDep.getSkillsData();
  const skillName = skillDisplayName(skillSlug, skillsData[skillSlug]);
  const current = effectiveStoredSkillUrl(skillSlug, skillsData);
  const next = window.prompt(
    `This URL is used for ${skillName}.\nSkill info URL (http/https). Leave blank to use the Wikipedia fallback.`,
    current
  );
  const parsed = normalizeSkillUrlEditInput(next, current);
  if (parsed.status === 'cancelled' || parsed.status === 'unchanged') return;
  if (parsed.status === 'invalid') {
    alert(parsed.message || 'Invalid skill URL.');
    return;
  }
  const trimmed = parsed.url;
  try {
    const result = await updateSkillUrl(resumeId, skillSlug, trimmed);
    if (typeof jobsDep.patchSkillData === 'function') {
      jobsDep.patchSkillData(skillSlug, { url: trimmed });
    } else if (skillsData[skillSlug]) {
      skillsData[skillSlug].url = trimmed;
    }
    syncResumeSkillInfoUrlDisplay(skillSlug);
    const reminder = skillUrlPersistReminder({
      skillSlug,
      url: trimmed,
      synced: result?.synced !== false,
    });
    console.info(`[ResumeContainer] ${reminder}`);
    alert(reminder);
  } catch (err) {
    reportError(err, '[ResumeContainer] Failed to update skill URL');
    alert('Failed to update skill URL: ' + (err?.message || err));
  }
}

</script>

<template>
    <div id="resume-content">
        <div id="resume-content-header">
            <div class="hero-row">
                <p class="intro">
                    resume-flyer
                </p>
                <button
                    type="button"
                    class="about-pill-btn"
                    aria-label="Open about dialog"
                    @click="openAboutModal"
                >
                    about
                </button>
            </div>
            <!-- Resume Selector + Print Button Row -->
            <div class="resume-selector-row">
                <div class="resume-selector" ref="resumeSelectorRef">
                    <button
                        type="button"
                        class="resume-selector-trigger"
                        :class="{ open: isDropdownOpen }"
                        @click.stop="toggleDropdown"
                        :title="currentResumeDisplay"
                        :aria-expanded="isDropdownOpen"
                        aria-haspopup="listbox"
                        :aria-label="`Resume: ${currentResumeDisplay}`"
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" flex-shrink="0" aria-hidden="true">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                        </svg>
                        <span class="selector-name">{{ currentResumeDisplay }}</span>
                        <svg class="chevron" :class="{ up: isDropdownOpen }" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                        </svg>
                    </button>
                    <div v-if="isDropdownOpen" class="resume-selector-menu" :style="dropdownMenuStyle">
                        <div
                            v-for="resume in resumeList"
                            :key="resume.id"
                            class="resume-selector-item"
                            :class="{ active: isCurrentResume(resume.id) }"
                            @click.stop="selectResume(resume.id)"
                        >
                            <span class="item-name">{{ resume.displayName }}</span>
                            <svg v-if="isCurrentResume(resume.id)" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                <polyline points="20 6 9 17 4 12" />
                            </svg>
                        </div>
                        <div v-if="canUpload" class="resume-selector-divider"></div>
                        <div
                            v-if="canUpload"
                            class="resume-selector-item upload-option"
                            @click.stop="openUploadModal()"
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="17 8 12 3 7 8" />
                                <line x1="12" y1="3" x2="12" y2="15" />
                            </svg>
                            <span>Upload Resume…</span>
                        </div>
                        <div
                            v-if="canEditResume"
                            class="resume-selector-item upload-option"
                            @click.stop="openManageModal()"
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M12 20h9" />
                                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                            </svg>
                            <span>Manage Resumes…</span>
                        </div>
                    </div>
                </div>
                <button
                    v-if="canEditResume && currentResumeId && currentResumeId !== 'default'"
                    class="resume-details-btn"
                    @click="openDetailsModal('meta')"
                    title="Edit resume metadata, contact, certifications, categories"
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                    Details
                </button>
                <button
                    v-if="currentResumeId && currentResumeId !== 'default'"
                    class="print-resume-btn"
                    @click="printResume"
                    title="Open printable resume in new tab"
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 6 2 18 2 18 9" />
                        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                        <rect x="6" y="14" width="12" height="8" />
                    </svg>
                    Print
                </button>
            </div>

            <!-- Upload Resume Modal -->
            <ResumeManager
                :isOpen="isUploadModalOpen"
                @close="closeUploadModal"
                @resume-selected="handleUploadSuccess"
            />
            <!-- Manage Resumes Modal -->
            <ResumeManagerDelete
                :isOpen="isManageModalOpen"
                :currentResumeId="currentResumeId"
                @close="isManageModalOpen = false"
                @deleted="handleResumesDeleted"
                @selected="handleResumeSelectedFromManage"
                @reparsed="handleResumeReparsedFromManage"
                @open-upload="handleOpenUploadFromManage"
            />
            <!-- Color Palette Row -->
            <div class="header-controls-row">
                <div id="color-palette-container" tabindex="-1">
                    <select
                        id="color-palette-selector"
                        v-model="currentPaletteFilename"
                        tabindex="0"
                    >
                        <option v-for="name in orderedPaletteNames" :key="name" :value="Object.keys(filenameToNameMap).find(key => filenameToNameMap[key] === name)">
                            {{ name }}
                        </option>
                    </select>
                    <button
                        type="button"
                        class="palette-image-btn"
                        :disabled="!currentPaletteImageUrl"
                        :title="currentPaletteImageUrl ? 'View palette source image' : 'No image for this palette'"
                        @click="showPaletteImageModal = true"
                    >
                        🖼️
                    </button>
                    <button
                        type="button"
                        class="palette-colormap-btn"
                        :disabled="!currentPaletteColors.length"
                        :title="currentPaletteColors.length ? 'view palette color map' : 'No colors for this palette'"
                        @click="showPaletteColorMapModal = true"
                    >
                        <img :src="paletteColorMapIconUrl" alt="" width="20" height="20" aria-hidden="true" />
                    </button>
                </div>
            </div>
            <div id="resume-divs-sorting-container" tabindex="-1">
                <select id="resume-divs-sorting-selector" v-model="sortRuleKey" tabindex="0">
                    <option v-for="option in sortOptions" :key="option.key" :value="option.key">
                        {{ option.text }}
                    </option>
                </select>
            </div>
            <div id="resume-divs-controls">
                <button
                    id="resume-divs-first-btn"
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canNavigateResumeListing"
                    @click="selectFirst"
                >
                    First
                </button>
                <button
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canNavigateResumeListing"
                    @click="selectPrevious"
                >
                    Prev
                </button>
                <button
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canNavigateResumeListing"
                    @click="selectNext"
                >
                    Next
                </button>
                <button
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canNavigateResumeListing"
                    @click="selectLast"
                >
                    Last
                </button>
                <button
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canClearResumeDivs"
                    @click="clearAllResumeDivs"
                >
                    Clear
                </button>
                <button
                    type="button"
                    class="resume-divs-control-button"
                    :disabled="!canRestoreAllResumeDivs"
                    title="Restore all jobs to the resume listing"
                    @click="loadAllResumeDivs"
                >
                    Load all
                </button>
            </div>
        </div>

        <teleport to="body">
          <div
            v-if="isAboutModalOpen"
            class="about-modal-overlay"
            @click.self="closeAboutModal"
          >
            <div
              class="about-modal"
              role="dialog"
              aria-modal="true"
              aria-label="About resume-flyer"
            >
              <button
                type="button"
                class="about-modal-close"
                aria-label="Close about modal"
                @click="closeAboutModal"
              >
                ×
              </button>
              <div class="about-modal-body" v-html="aboutHtml"></div>
              <div class="about-modal-actions">
                <a
                  class="about-readme-link"
                  :href="basePathJoin(README_PREVIEW_PATH)"
                  aria-label="Open README in preview mode"
                  @click.prevent="openReadmePreview"
                >
                  Open README preview
                </a>
                <button
                  type="button"
                  class="about-quit-btn"
                  :disabled="isQuitting || quitConfirmOpen"
                  aria-label="Quit resume-flyer and stop the local dev servers"
                  @click="quitLocalApp"
                >
                  {{ isQuitting ? 'Stopping…' : 'Quit' }}
                </button>
              </div>
              <div
                v-if="quitConfirmOpen"
                class="about-quit-confirm"
                role="alertdialog"
                aria-labelledby="about-quit-confirm-title"
                aria-describedby="about-quit-confirm-copy"
              >
                <p id="about-quit-confirm-title" class="about-quit-confirm-title">Quit resume-flyer?</p>
                <p id="about-quit-confirm-copy" class="about-quit-confirm-copy">{{ LOCAL_DEV_QUIT_CONFIRM_MESSAGE }}</p>
                <div class="about-quit-confirm-actions">
                  <button
                    type="button"
                    class="about-quit-btn about-quit-cancel"
                    @click="cancelQuitConfirm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="about-quit-btn"
                    :disabled="isQuitting"
                    @click="confirmQuitLocalApp"
                  >
                    Stop both servers
                  </button>
                </div>
              </div>
              <p
                v-if="quitNotice"
                class="about-quit-notice"
                :class="{ 'is-error': quitFailed }"
                role="status"
              >
                {{ quitNotice }}
              </p>
            </div>
          </div>
        </teleport>

        <!-- Palette source image modal -->
        <teleport to="body">
          <div
            v-if="showPaletteImageModal && currentPaletteImageUrl"
            class="palette-image-modal-overlay"
            @click.self="showPaletteImageModal = false"
          >
            <div
              class="palette-image-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Palette source image"
            >
              <button
                type="button"
                class="palette-image-modal-close"
                aria-label="Close"
                @click="showPaletteImageModal = false"
              >
                ×
              </button>
              <img
                :src="currentPaletteImageUrl"
                :alt="'Source image for ' + (currentPaletteFilename || 'palette')"
                class="palette-image-modal-img"
              />
            </div>
          </div>
        </teleport>

        <!-- Palette color map modal -->
        <teleport to="body">
          <div
            v-if="showPaletteColorMapModal"
            class="palette-colormap-modal-overlay"
            @click.self="showPaletteColorMapModal = false"
          >
            <div
              ref="paletteColorMapModalRef"
              class="palette-colormap-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Palette color map"
              :class="{ 'is-dragging': isPaletteColorMapDragging }"
              :style="paletteColorMapTransformStyle"
              @pointerdown="onPaletteColorMapPointerDown"
            >
              <button
                type="button"
                class="palette-colormap-modal-close"
                aria-label="Close"
                @click="showPaletteColorMapModal = false"
              >
                ×
              </button>
              <div class="palette-colormap-grid-container">
                <div
                  v-if="currentPaletteColors.length"
                  class="palette-colormap-grid"
                  :style="{
                    gridTemplateColumns: `repeat(${paletteColorMapGridLayout.cols}, ${paletteColorMapGridLayout.squareSize}px)`,
                    gridAutoRows: `${paletteColorMapGridLayout.squareSize}px`,
                  }"
                >
                  <div
                    v-for="(color, i) in currentPaletteColors"
                    :key="i"
                    class="palette-colormap-swatch"
                    :style="{ backgroundColor: color }"
                  ></div>
                </div>
                <div v-else class="palette-colormap-empty">No colors available for this palette.</div>
              </div>
              <div class="palette-colormap-saturation-row">
                <label class="palette-colormap-saturation-label" for="palette-colormap-saturation-input">
                  Saturation: {{ paletteSaturationMultiplier.toFixed(1) }}×
                </label>
                <input
                  id="palette-colormap-saturation-input"
                  v-model.number="paletteSaturationSliderModel"
                  type="range"
                  :min="PALETTE_SATURATION_MIN"
                  :max="PALETTE_SATURATION_MAX"
                  step="0.1"
                  class="palette-colormap-saturation-input"
                  aria-label="Saturation multiplier"
                />
              </div>
            </div>
          </div>
        </teleport>

        <!-- Resume Details Editor Modal (Meta, Other sections, Skills tabs) -->
        <ResumeDetailsEditor
            :resume-id="currentResumeId"
            :resume-name="currentResumeDisplay"
            :is-open="isDetailsEditorOpen"
            :initial-tab="detailsEditorInitialTab"
            :initial-job-index="detailsEditorInitialJobIndex"
            :initial-education-key="detailsEditorInitialEducationKey"
            @close="isDetailsEditorOpen = false"
            @saved="handleDetailsSaved"
        />

        <div id="resume-content-listing" ref="resumeContentWrapperRef" class="scrollable-container" @scroll="onResumeContentWrapperScroll">
            <div id="resume-content-div" class="resume-content-div-container">
                <!-- Skill cards only appear as appended copies in the list below; top panel hidden to avoid duplicate. -->
                <div v-if="false" id="skill-resume-divs-panel" class="skill-resume-divs-panel">
                    <div ref="resumeSkillCardRef" class="skill-resume-div" :data-color-index="selectedSkillCard?.referencingJobNumbers?.[0] ?? 0" @click="onResumeSkillCardClick">
                        <div class="skill-card-content">
                            <span class="skill-card-label" v-html="skillLabelHtml(selectedSkillCard.skillName, getGlobalJobsDependency().getSkillsData()[selectedSkillCard.skillName])"></span>
                            <div v-if="selectedSkillCard.referencingJobNumbers?.length" class="skill-card-back-icons">
                                <span
                                    v-for="jobNum in selectedSkillCard.referencingJobNumbers"
                                    :key="jobNum"
                                    class="skill-card-biz-title skill-card-back-icon biz-back-link skill-resume-div-back-link"
                                    style="cursor: pointer; display: inline-flex;"
                                    :data-job-number="jobNum"
                                    :data-biz-card-id="createBizCardDivId(jobNum)"
                                    role="button"
                                    tabindex="0"
                                    aria-label="Go to job"
                                    @click="goToJob(jobNum)"
                                >
                                    <img class="back-icon" src="/static_content/icons/anchors/icons8-back-16-black.png" alt="" width="16" height="16" aria-hidden="true" />
                                </span>
                            </div>
                            <span v-if="selectedSkillCard.totalYearsExperience > 0" class="skill-card-years">({{ selectedSkillCard.totalYearsExperience }} yr{{ selectedSkillCard.totalYearsExperience !== 1 ? 's' : '' }} exp.)</span>
                        </div>
                        <button type="button" class="skill-resume-div-close" aria-label="Remove skill card from resume listing" @click.prevent="removeSkillCardFromResumeListing">×</button>
                    </div>
                </div>
                <!-- Resume listing: rDivs are injected here; appended skill-card copies are also added here. -->
                <div id="resume-content-div-list"></div>
            </div>
        </div>
    </div>
</template>


<style scoped src="./ResumeContainer.scoped.css"></style>

<style src="./ResumeContainer.css"></style> 