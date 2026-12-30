# resume-flyer

**resume-flyer** is an interactive resume explorer. Upload a DOCX or PDF resume and it is parsed into your employment experience, education, and technical skills. You explore them as **business cards** (one per job) and **skill cards** (one per skill) in 3D or as a chronological list. Add details, dates, and skills for each job, then print your revised resume as a new HTML file.

<a href="https://sbecker11.github.io/resume-flyer/" target="_blank" rel="noopener noreferrer"><img src="./static_content/resume-flyer.gif" alt="resume-flyer jobs and skills card explorer"></a>

Vue 3 + TypeScript + Vite SPA with an Express.js backend that parses an uploaded résumé (via resume-parser) into an interactive jobs × skills 3D card explorer.

**RunMe:** [https://sbecker11.github.io/resume-flyer/](https://sbecker11.github.io/resume-flyer/)

**Skills:** Vue 3 · TypeScript · JavaScript · Vite · Node.js · Express.js · Python (Programming Language) · HTML · CSS · Full-Stack Development · 3D Data Visualization · Motion Parallax / Perspective Projection · WCAG Color Contrast · Vitest · GitHub Pages · Automated Software Testing (JUnit/Jest/Vitest/PyTest)

### High-level functionality

- **resume-parser** — Parses uploaded DOCX/PDF resumes at runtime into jobs and skills (via the resume-parser package). Optional **LLM-based skill merging** can normalize and merge skill names during or after parsing.
- **resume-upload-from-url** — Parse directly from a public resume URL (in addition to file upload) using the same server parse pipeline.
- **resume-selector** — Choose which resume to view when you have multiple resumes; switch between them from the header dropdown.
- **resume-management** — Manage parsed resumes from the UI: list, select, delete, and open the upload flow.
- **color-palette-selection** — Pick the active color theme from the palette dropdown in the resume header; applies to business/skill cards, timeline, badges, and related UI.
- **palette-image-source-preview** — When the current palette has a source image, use the 🖼️ control next to the palette dropdown to open a modal and preview the source image that was sampled to create the color swatches.
- **resume-details-editor** — Modal to edit resume-level and job-level data across tabs: **Meta**, **Other sections**, **Education**, **Resume jobs**, and **Job skills**.
- **job-details-editor** — Edit each job’s employer, title, dates, and description from the resume-details-editor Jobs tab.
- **job evidence** — On the **Job skills** tab, edit what was done on a job and with which tools. Saved in `jobs_skills_map.yaml`; only for the resume generated from that file.
- **job-skills-selector** — Assign or change skills per job in the Resume Details editor; skills are merged with parser-extracted job-skills and shown on the resume list.
- **resume-print** — Build a printable HTML resume from the current in-memory data and open it in a new tab (Print button in the resume header).

#### Additional features

Additional capabilities you may use alongside the items above include:

- **resume-view sorting** — Reorder jobs and appended skill cards in the resume list via the sort dropdown (e.g. by start date or other fields), keeping navigation and selection aligned with the chosen order.
- **header lifecycle controls** — The resume selector menu includes quick actions for **Upload Resume...** and **Manage Resumes...**.
- **details/print gating** — **Details** and **Print** appear only when the current resume is not `default`, preventing edits/print actions against static fallback content.
- **print fallback path** — Print first builds HTML from live in-memory data; if that fails, it falls back to opening `/api/resumes/:id/html`.
- **static-hosting session saves** — On static hosting (no backend API), the details editor remains editable and Save stores changes for the current browser session only (no backend persistence).
- **focal point modalities** — Tri-state focal point control: **locked** (pinned to the bulls-eye), **following** (tracks aim), and **dragging** (manual placement); drives parallax and how the scene responds to pointer position.
- **3D depth rendering** — Tune **blur**, **saturation**, and **brightness** at maximum scene depth (far Z), plus parallax scale near/far, from **3D Settings** in the color-palette menu—so cards read clearly while keeping depth cues. A scope toggle lets blur/saturation/brightness-at-Z apply to **all cards** (default) or **biz-cards only**, leaving skill-cards unaffected.
- **attention highlighting** — Hover and selection state coordinates the resume list, timeline, badges, and 3D cards so the item in focus is easy to spot across views.
- **business / skill linkages** — Selecting a job highlights its skills (and vice versa where applicable); skill badges and card clones stay in sync with the active job and assigned skills.
- **scene vertical auto-scroll** — With the pointer in the top or bottom quarter of `#scene-container`, the scene view scrolls vertically; 32×32 chevrons at the top-right and bottom-right show the active direction (Up/Down while scrolling, Top/Bottom at scroll limits). See **Scene & resume keyboard shortcuts** below.
- **scene & resume keyboard shortcuts** — `useKeyboardNavigation.mjs` routes keys by **pointer position** (`#scene-container` / `#resize-handle` vs `#resume-container`), not screen side, so layout-toggle orientation does not matter.
  - **Scene view** (pointer over scene):
    - **↑ / ↓** — continuous vertical autoscroll (chevrons while held).
    - **Page Up / Page Down** — scroll one viewport height (`#scene-content` client height) per press.
    - **Home / End** — jump to top or bottom (smooth scroll + Top/Bottom chevrons).
    - **Option+↑ / Option+↓** (Alt+arrow) — same as Home / End.
  - **Resume view** (pointer over resume): **↑ / ↓** only — previous/next job in the listing (with smooth scroll-into-view).
  - **Release handoff** — Releasing Page Up/Down, Home/End, or Option+arrow ends that action; if **↑ or ↓ is still held**, arrow autoscroll resumes; otherwise the current pointer position re-initializes mouse-band autoscroll when the cursor is in a scroll band.
  - **Chevrons** — `useSceneAutoScroll.mjs` keeps chevron visibility in sync with held arrows, active scroll motion, sticky edges, page scroll, and pointer bands (`syncAutoscrollChevronVisibility`).
  - **Cmd+↑/↓** — not a separate chord; treated like plain ↑/↓ when the event reaches the app.
  - Implementation: `modules/composables/useKeyboardNavigation.mjs`, `modules/composables/useSceneAutoScroll.mjs`, `modules/utils/panelKeyboardScroll.mjs`.
- **skill definitions** — The `?` on a skill card shows the skill's own definition (`skill_definitions` in `jobs_skills_map.yaml`) when it has one, otherwise one written by an LLM on the local server. The popup also links to a source page: the skill's own URL (pencil on a skill card in the resume list), or else a default prefix. Configure the prefix with `VITE_SKILL_INFO_SOURCE_BASE_URL` (default in `.env.example` is Wikipedia-style `http://wikipedia.com/wiki/`).

### Local dev vs static hosting (GitHub Pages)

Features differ when the app runs with backend APIs (local dev) versus static hosting (no backend):

| Feature                              | Local dev (server available)                               | Static hosting (GitHub Pages)                                                     |
| ------------------------------------ | ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Resume upload + parse (`DOCX`/`PDF`) | ✅ Available (`/api/resumes/upload*`)                      | ❌ Unavailable                                                                    |
| Resume reparse                       | ✅ Available (`/api/resumes/:id/reparse*`)                 | ❌ Unavailable                                                                    |
| Skill definition `?` modal content   | ✅ Own definition, else LLM (`/api/skills/:slug/info`)     | ⚠️ Own definition if there is one, and the source link; no LLM text               |
| Job evidence (**Job skills** tab)    | ✅ Edits `jobs_skills_map.yaml`                            | ❌ Hidden                                                                         |
| Details editor save behavior         | ✅ Writes through backend APIs                             | ⚠️ Save is enabled, but changes are session-local only (not persisted to backend) |
| `colorPalette` catalog refresh       | ✅ API manifest fallback and local backend paths available | ✅ Uses S3/static paths only (no local backend fallback)                          |
| `resizeHandle` persistence           | ✅ Persists to server-backed app state (`/api/state`)      | ✅ Persists in static-mode local state behavior (no backend calls)                |

### Shawn's résumé: synced from the master, not parsed

`parsed_resumes/shawn-becker-full-resume-indexed/` is **not** produced by uploading and parsing. `npm run sync:master -- --write` rebuilds it from the indexed master résumé and the evidence catalog in `~/workspace-spexture` (settings: `config/master-sync.json`). While it is synced, the app refuses in-app edits and re-parsing of what the sync owns (`modules/server/masterLock.mjs`). To change a job, edit [`jobs_skills_map.yaml`](jobs_skills_map.yaml) in this repository; see the next section. The full map of sources and derived files is in `~/workspace-spexture/CLAUDE.md` → **Résumé file lineage**. Push only from HomeOffice.

### `jobs_skills_map.yaml`

The source for Shawn's jobs. **Edit it only here, on HomeOffice.** `~/workspace-spexture` holds a copy and builds the master résumé, the generic résumés and the evidence catalog from it. This repository is public, so the file must not hold private notes.

| Field on a job | What it is |
| --- | --- |
| `start`, `end` | The job's dates (`MM/YYYY`; `end` may be `CURRENT`). They must match the dates written in its `bullet`. |
| `git-start-date`, `git-end-date` | First and last month with a commit: a suggestion for `start` and `end`. A snapshot from 2026-12-29; nothing reads them. Only own projects have them. |
| `bullet` / `bullets` | The résumé text, with `[skill:X]` tags. |
| `evidence` | What was done and with which tools. Not printed in any résumé. Edit it in the app (**Job skills** tab) or in the file. |

`other_projects` holds evidence for projects that are not on the résumé, and `skill_definitions` the text for a skill's `?` popup.

To publish a change:

```bash
# HomeOffice
cd ~/workspace-resume/resume-flyer
git add jobs_skills_map.yaml && git commit -m "Update jobs_skills_map.yaml" && git push origin master

# mini1
cd ~/workspace-resume/resume-flyer && git pull
cd ~/workspace-spexture && npm run update-job-skills-mapping && npm run test
git commit -am "Update job skills mapping" && git push origin main

# HomeOffice: bring the result into the app
cd ~/workspace-spexture && git pull
cd ~/workspace-resume/resume-flyer && npm run sync:master -- --write
git add parsed_resumes && git commit -m "Sync résumé data from the master" && npm run deploy
```

### Pushing and branch rules

- **Default branch is `master`** (there is no `main`).
- **Push from HomeOffice only.** Other machines pull; their clones have a local push block (a `NO-PUSH…` push address and a `pre-push` hook). A GitHub ruleset cannot enforce this, because every machine pushes as the same account.
- **GitHub ruleset `resume-flyer-ruleset`** (all branches): no branch deletion, no force push, linear history required. Merge by rebase or fast-forward, not with a merge commit.
- **Do not add "Restrict updates" or "Restrict creations"** to that ruleset with an empty bypass list. That froze every push from 2026-12-17 to 2026-12-22. A push refused with `GH013 … Cannot update this protected ref` is a ruleset; read it with `gh api repos/sbecker11/resume-flyer/rulesets`.
- **Work done on another machine** (for example a `sync:master` run): commit there, export with `git format-patch -1 --binary`, copy the patch to HomeOffice, then `git pull`, `git am <patch>` and `git push` here.

### Parsed resume storage contract

Parsed resume datasets are persisted under `parsed_resumes/`.

- Folder names that start with `_local-` are **local-only** (not meant to be committed or deployed).
- Folder names without `_local-` are **publishable** (safe to commit and serve from static hosting like GitHub Pages).

See `docs/PARSED_RESUMES_NAMING.md`.

### color-palette-utils-ts (vendor, read-only in this repo)

The folder **`color-palette-utils-ts/`** is a **vendored copy** of the package from **`color-palette-maker`**. **Update it from source** with **`npm run sync:color-palette-utils-ts`** (root `package.json` — rsync from your local Color Palette Maker checkout; adjust the path in that script if your tree differs). You can also rsync manually. **Do not edit the vendored folder for app behavior** — treat it as read-only; pull changes via sync. Spec and API surface: **`color-palette-utils-ts/README-ts.md`**.

**S3 palette catalog (top-level):** Set either **`S3_COLOR_PALETTES_JSON_URL`** (full URL, same as `color-palette-utils-ts` / CPM-ts) **or** **`S3_BUCKET`**, **`S3_REGION`**, and **`S3_COLOR_PALETTES_OBJECT_KEY`** (same values as in `color-palette-utils-ts` docs/tests, e.g. `sbecker11-color-palette-images`, `us-west-1`, `metadata/color_palettes.jsonl`). Vite `envPrefix` includes `S3_` in `vite.config.js`. The app **loads the NDJSON catalog from S3 on every startup and hard refresh** (`cache: 'no-store'`). The catalog in S3 can change at any time; the next load picks it up. A **read-only snapshot** of the last successful response is kept in **`localStorage`** (`modules/utils/paletteCatalogCache.mjs`) for fast recovery if the network request fails; it is **never mutated**—only replaced after a successful fetch.

**What lives in resume-flyer:** network fetch + cache orchestration in **`useColorPalette.mjs`**; all **color math** in **`modules/utils/colorUtils.mjs`** (and `paletteHelpers.mjs`, `domUtils.mjs`). Root `package.json`: `"color-palette-utils-ts": "file:./color-palette-utils-ts"` (still used for package tests / alignment with CPM-ts).

**Fallback:** If S3 is unset or fails with no cache, the app uses the API manifest (with server) or **`static_content/color_palettes.jsonl`**.

After cloning, build the vendor package once: `cd color-palette-utils-ts && npm install && npm run build`. Root `npm test` runs app tests plus `color-palette-utils-ts` tests. Historical migration notes: `docs/PALETTE-UTILS-TS-MIGRATION-PLAN.md`. For the coverage threshold and how it's enforced in CI, see `docs/TESTING.md`.

## 📚 Framework Documentation

### Vue 3 Composition API Architecture

The modern reactive state management and component composition system:

- **[📖 Vue 3 Composition API](https://vuejs.org/guide/extras/composition-api-faq.html)** - Official Vue 3 documentation
- **[🚀 Composables Guide](https://vuejs.org/guide/reusability/composables.html)** - Reusable composition functions
- **[💡 Reactivity in Depth](https://vuejs.org/guide/extras/reactivity-in-depth.html)** - Understanding reactive systems
- **[🏗️ Script Setup](https://vuejs.org/api/sfc-script-setup.html)** - Modern component authoring
- **[🎯 Template Refs](https://vuejs.org/guide/essentials/template-refs.html)** - DOM element access patterns
- **[🔄 Watchers](https://vuejs.org/guide/essentials/watchers.html)** - Reactive data watching
- **[🔧 TypeScript Support](https://vuejs.org/guide/typescript/overview.html)** - Type-safe Vue development

## 🧬 Critical Inter-Relationships & System Dependencies

These **critical inter-relationships** are essential for understanding how the application functions. Preserve them during modifications.

### **🎨 Color Palette System Dependencies**

The palette system handles **cards** (CSS variables), **clones** (inline selected state), **badges** (SELECTED state colors to match clones), and **timeline** (normal state). Palette or clone changes require **cache clearing** (`clearAllCache()`) so the registry discovers new elements. Badges must update on `color-palette-changed`, `job-selected`, and badge visibility toggle.

### **State System Coordination**

The resize handle must update **both** persistence and reactive UI: `updateAppState(...)` for persistence and `storeActions.setScenePercentage(...)` for labels. Scene and Resume viewer percentages use the same mapping logic and must total 100%.

### **🎯 Template Ref Injection Dependencies**

#### **DOM Element Availability Chain**

**Parent-to-child template ref injection**: AppContent provides sceneContainerRef, bullsEyeRef, and focalPointRef to SceneContainer, bullsEye, and focal point systems; SceneContainer provides scenePlaneRef to CardsController and sceneContentRef to Timeline. Refs are passed into managers via setXxxElement() so DOM is never queried by id.

#### **Initialization Order Dependency**

**Critical timing**: (1) Vue mount makes template refs available; (2) watchers on those refs inject elements into systems; (3) systems then initialize using the injected elements; (4) event binding attaches to the real DOM. Initialization code runs only after refs are set.

### **⚡ Event System Coordination**

#### **Debounced Event Architecture**

**Performance dependency**: Resize events are debounced (e.g. 150ms) during drag to avoid cascading updates; on drag end or for step operations events dispatch immediately.

#### **Cross-Component Event Chain**

**Selection sync**: A cDiv click calls selectionManager.selectJobNumber() and fires 'job-selected'. Listeners then create the clone (hide original, show clone), show badges relative to the clone, clear the element registry cache, apply palette (selected state colors), and scroll into view (rDiv and cDiv in sync).

### **🏗️ System Architecture Dependencies**

#### **Global Element Registry Pattern**

**Performance optimization**: The element registry caches DOM queries (e.g. getAllBizCardDivs). After DOM changes (clone creation, palette updates), call `clearAllCache()` so the next query returns fresh results.

#### **Composable Singleton Pattern**

**State management**: Composables like useBadgeToggle hold shared refs at module scope so every component gets the same reactive instance (e.g. isBadgesVisible, toggleBadges) without prop drilling.

### **🔧 Critical Maintenance Guidelines**

#### **When Modifying Color System**

1. ✅ **Update all four element types** (cards, clones, badges, timeline)
2. ✅ **Clear registry cache** after DOM changes
3. ✅ **Use selected state colors** for badges/clones
4. ✅ **Test palette changes** with clones visible

#### **When Modifying Layout System**

1. ✅ **Keep percentage calculations synchronized** between components
2. ✅ **Update both state systems** (persistence + reactive)
3. ✅ **Verify totals equal 100%**
4. ✅ **Test debouncing behavior** during drag operations

#### **When Adding New Components**

1. ✅ **Follow template ref injection pattern**
2. ✅ **Register in global element registry** if searchable
3. ✅ **Clear cache** when adding/removing DOM elements
4. ✅ **Use composable singletons** for shared state

#### **When Debugging Issues**

1. 🔍 **Check element registry cache** with `printRegistryStats()`
2. 🔍 **Verify percentage totals** with `getCurrentViewerPercentages()`
3. 🔍 **Test clone visibility** with `testCloneVisibility(jobNumber)`
4. 🔍 **Validate badge colors** with `testCloneAndBadgePaletteUpdate(jobNumber)`

### **⚠️ Breaking Change Warning**

**These inter-relationships are fragile and interdependent.** Changes to one system often affect multiple others. The debug tools created during modernization (`debug-*.mjs` files) should be used to verify system integrity after any modifications.

**Key insight**: This application's complexity emerges from the **interaction between systems**, not individual components. Understanding these critical dependencies is essential for maintaining system stability and implementing new features successfully.

## 🚨 Fail-Fast Dependency Initialization Strategies

The application implements a **multi-layered "Fail Fast" approach** with different strategies for different types of dependencies, ensuring that dependency problems are caught early in development while maintaining robustness in production.

### **🚨 1. Immediate Fail-Fast Validation (Development Safety)**

**Strategy**: Throw errors immediately when critical dependencies are missing (e.g. bullsEye, timeline, colorPalette, sceneContainer in useCardsController). No fallbacks—missing Provide/Inject services surface at once with clear error messages.

**Benefits**:

- ✅ **Immediate detection** of missing Vue Provide/Inject services
- ✅ **Clear error messages** indicating exactly what's missing
- ✅ **No silent failures** - problems surface immediately during development
- ✅ **Forces proper dependency setup** in parent components

### **🎯 2. Reactive Readiness Tracking (Smart Waiting)**

**Strategy**: A reactive computed tracks when all required services report ready (`isReady`). Logging shows which dependency is not ready so initialization proceeds only when the full set is available.

**Benefits**:

- ✅ **Real-time readiness monitoring** with detailed logging
- ✅ **Granular visibility** into which specific dependencies are/aren't ready
- ✅ **Reactive coordination** - automatically proceeds when all deps are ready
- ✅ **Debug-friendly** with comprehensive logging

### **🏗️ 3. Service Readiness Declaration (Provider Contracts)**

**Strategy**: Each provided service exposes a standard `isReady` (computed or ref). Parents in AppContent declare when bullsEye, timeline, colorPalette, and sceneContainer are ready so consumers can wait on a single contract.

**Benefits**:

- ✅ **Standardized readiness interface** across all services
- ✅ **Provider responsibility** - services control their own readiness declaration
- ✅ **Vue reactivity integration** - uses computed/ref for automatic updates
- ✅ **Consumer simplicity** - consumers just check `service.isReady.value`

### **⏰ 4. Idempotent Initialization with Promises (Async Coordination)**

**Strategy**: State initialization runs once; the same promise is returned for every caller so multiple consumers can await without duplicate work or races (e.g. in stateManager).

**Benefits**:

- ✅ **Single initialization guarantee** - prevents double-initialization bugs
- ✅ **Promise-based coordination** - multiple consumers can await readiness
- ✅ **Race condition protection** - safe for concurrent access
- ✅ **Predictable timing** - always returns the same promise

### **🔄 5. Retry with Timeout (Graceful Recovery)**

**Strategy**: If a required DOM element (e.g. scene-plane) is not yet available, the controller schedules a retry after a short delay instead of failing permanently, so mount-order edge cases recover automatically.

**Benefits**:

- ✅ **Handles timing edge cases** - DOM elements that aren't ready yet
- ✅ **Automatic recovery** - doesn't require manual intervention
- ✅ **Bounded retries** - prevents infinite loops
- ✅ **Visible debugging** - logs retry attempts

### **🛡️ 6. Safe Access Patterns (Runtime Protection)**

**Strategy**: Optional chaining and existence checks before calling registry or service methods (e.g. getScenePlane, clearAllCache) so timing or missing deps do not cause runtime crashes.

**Benefits**:

- ✅ **Runtime robustness** - prevents crashes from timing issues
- ✅ **Graceful degradation** - continues functioning with reduced capabilities
- ✅ **Development safety** - won't crash during rapid development changes
- ✅ **Production reliability** - handles edge cases in production

### **👁️ 7. Template Ref Watchers (DOM Readiness)**

**Strategy**: Watchers on template refs (e.g. focalPointRef) run when refs become available; they inject the element into services and register it in the global element registry, with `immediate: true` so already-mounted refs are handled.

**Benefits**:

- ✅ **DOM timing coordination** - automatically detects when elements are mounted
- ✅ **Immediate execution** - `{ immediate: true }` catches already-available refs
- ✅ **Reactive registration** - automatically updates when refs change
- ✅ **Centralized registry** - makes elements available to other components

### **🎪 8. Global Singleton Coordination (Legacy Bridge)**

**Strategy**: Some singletons (e.g. selectionManager, resumeListController) are attached to `window` for legacy or cross-cutting access. Call sites validate presence and fail fast with clear errors when a singleton is missing.

**Benefits**:

- ✅ **Cross-cutting coordination** - bridges Vue and legacy systems
- ✅ **Explicit error messages** - clear debugging when singletons are missing
- ✅ **Development visibility** - easy to inspect global state in dev tools
- ✅ **Fallback coordination** - provides alternative access path

### **📊 Strategy Summary by Use Case**

| **Use Case**              | **Strategy**                        | **When to Use**                     | **Fail-Fast Level** |
| ------------------------- | ----------------------------------- | ----------------------------------- | ------------------- |
| **Critical Vue Services** | Immediate Throw + Reactive Tracking | Vue Provide/Inject dependencies     | 🚨 **IMMEDIATE**    |
| **Async Resources**       | Promise-based + Idempotent          | File loading, network requests      | ⏰ **COORDINATED**  |
| **DOM Elements**          | Template Ref Watchers               | When elements must exist before use | 👁️ **REACTIVE**     |
| **Timing Edge Cases**     | Retry with Timeout                  | DOM not ready, race conditions      | 🔄 **RECOVERY**     |
| **Legacy Integration**    | Global Singletons + Validation      | Cross-system communication          | 🎪 **BRIDGED**      |
| **Runtime Safety**        | Safe Access Patterns                | Production robustness               | 🛡️ **GRACEFUL**     |

### **🎯 Development vs Production Balance**

The application cleverly balances **"Fail Fast" development** with **production robustness**:

- **Development**: Immediate errors with detailed logging expose problems early
- **Production**: Safe access patterns and retries prevent crashes from timing issues
- **Both**: Reactive readiness tracking provides real-time visibility into system state

This **layered approach** ensures that dependency problems are caught early in development while maintaining robustness in production, providing multiple fallback strategies for different types of initialization dependencies.

## Application Overview

The Resume Plyer

Large `business cards`are used to describe various jobs, each with its role,  
employer, and time period. These cards are larger, slowing moving, and further away from your view. Each `business card` references a set of  
smaller `skill cards`. Business cards include a list of skills learned or used during that term of employment. Click on any skill to see that skill card. Each skill card includes a back arrow that points to each job that used that skill.

Mouse motion over the scene plane causes your point of view to move around, using `motion parallax` and a fuzzy `depth of field` to provide a sense of depth. Besides focal-point–driven motion parallax, a sense of 3D depth is enhanced by blur and darkness that increase with distance from the view plane.

Moving the mouse vertically also causes your view to slide over the `career timeline` shown at the scene edge.

Click on a `business card` or `skill card` to make it pop into focus at the top of the scene view, and to see its details in the details area. Use the color palette selector to enhance the viewing experience.

Each job has a description (from your uploaded resume). Skills, terms, and tools can be marked in the resume details editor. Each skill is displayed as a clickable link that pops up its `skill card`.

A `skill card` is created for each square bracketed phrase in the job details. A skill is typically used over many jobs, so each `skill card` has  
one or more return icons that serve as clickable links back to jobs that used that skill. The number of return icons indicates the number of jobs and the amount of time used to hone that skill.

# Run the `resume-flyer` web app using Cursor with Claude Code agent

## Requirements

| Tool | Version | Notes |
|--|--|--|
| Node.js | 26 | Set in `.nvmrc`; with [nvm](https://github.com/nvm-sh/nvm), run `nvm install` in this folder. |
| npm | 11 | Comes with Node 26. |
| Vite | 6.4 | Installed by `npm install`. Later major versions have not been tested. |
| Python | 3.10 or later | For the resume-parser venv. |
| git-crypt | any recent | To unlock `.env`; see [docs/SECRETS.md](docs/SECRETS.md). |

Developed on macOS, on both Intel and Apple silicon, with Node 26.12.0 and npm 11.20.0. CI runs the tests on Linux with the Node version in `.nvmrc`.

## Clone this repo to your local development folder

`cd <your-local-dev-folder>`  
`git clone git@github.com:sbecker11/resume-flyer.git`  
`cd <your-local-dev-folder>/resume-flyer`

**Resume parser:** DOCX and PDF resumes are parsed at runtime. The app uses the **resume-parser** package to convert uploaded resumes into the resume-flyer data format of (jobs and skills). To work on or extend the parser locally, clone the resume-parser repo:  
`git clone git@github.com:sbecker11/resume-parser.git`

**Local setup:** the server will not start without the resume-parser venv. It must be named `venv`, in a `resume-parser` folder next to this one (or wherever `RESUME_PARSER_PROJECT_PATH` points):

```bash
cd ../resume-parser && python3 -m venv venv && venv/bin/pip install -e ".[dev]"
```

`.env` must also be unlocked; see [docs/SECRETS.md](docs/SECRETS.md). `node_modules` and `venv` hold files built for one kind of chip, so create them on each machine and never copy them between an Intel and an Apple silicon Mac.

## Cursor IDE with Vite

The app is built with **Vite** and uses ES modules. Use **Cursor** (or another editor) with the project's dev script:

- Install dependencies: `npm install`
- Start the dev server: `npm run dev`

This runs the Vite dev server (frontend) and the backend API, then opens the app in your system browser (set `OPEN_BROWSER=chrome` to force Chrome). If it does not open, use the URL shown in the terminal (e.g. `http://localhost:5174`). The workspace setting `workbench.browser.openLocalhostLinks: false` (`.vscode/settings.json`) stops Cursor from also offering to open "Resume Flyer (local)" in its built-in Browser Tab; to disable that globally, turn off **Cursor Settings → Tools & MCP → Browser → Show Localhost Links in Browser**. Upload a DOCX or PDF resume to explore your career as business cards and skill cards.

# Explore your 3D space of skill cards and business cards

## Naming Conventions

This project follows consistent naming conventions to avoid conflicts and improve code clarity:

### File Naming

- **Composables** (Vue reactive functions): `useXxx.mjs`
  - Example: `useViewport.mjs`, `useBullsEye.mjs`, `useFocalPoint.mjs`
- **Modules** (regular JavaScript modules): `xxxModule.mjs`
  - Example: `sceneContainerModule.mjs`, `keyDownModule.mjs`, `parallaxModule.mjs`

### Variable Naming

- **DOM Elements**: `xxxElement`
  - Example: `sceneContainerElement`, `resumeContentDivElement`
- **Imported Modules**: `xxx` (no suffix)
  - Example: `sceneContainer`, `keyDown`, `parallax`
- **Vue Refs**: `xxx` (no suffix)
  - Example: `viewport`, `bullsEye`, `focalPoint`
- **Computed Properties**: `xxx` (no suffix)
  - Example: `focalPointStyle`, `sceneContainerStyle`

### Architecture

The application uses a reactive chain: viewport drives bullsEye, which drives aimPoint, which drives focalPoint; Vue composables wire these together.

**Benefits:**

- Clear distinction between different types of code
- Prevents naming conflicts between DOM elements and imported modules
- Consistent patterns throughout the codebase
- Vue's reactivity system handles all dependency tracking automatically

### Module Initialization

Initialization is handled in `modules/components/AppContent.vue` using Vue's reactive architecture:

Initialization Sequence:

1. Core services (keyDown, sceneContainer)
2. Data controllers (cardsController, resumeItemsController, resumeListController)
3. Assembly (scenePlane, parallax)
4. Layout systems (resizeHandle, timeline)
5. Template rendering (isLoading = false, nextTick)
6. Reactive systems (viewport, bullsEye, aimPoint, focalPoint)
7. Final services (sceneViewLabel, autoScroll)

## Modern Vue 3 Reactive Architecture

This project uses **Vue 3 Composition API** patterns to provide clean, maintainable, and performant reactive state management:

### 1. **Composable-Based State Management**

The project uses **Vue 3 composables** (e.g. useBadgeToggle, useResizeHandle) that expose shared reactive refs and methods. State lives in composables so components stay decoupled and get automatic UI updates.

**Features:**

- **Reactive references**: Automatic UI updates when state changes
- **Global state sharing**: Singleton pattern with Vue reactivity
- **Loose coupling**: Components import only what they need

### 2. **Vue 3 Watcher System**

Components use **watchers** so that when shared state (e.g. badge visibility, selection) changes, side effects run—for example showing or hiding badges for the selected job so UI stays in sync without manual wiring.

**Benefits:**

- **Automatic reactivity**: State changes trigger appropriate actions
- **Performance optimized**: Only runs when watched values change
- **Declarative**: Clear cause-and-effect relationships

### 3. **Template Refs and DOM Access**

Components use **template refs** (e.g. sceneContainerRef, resizeHandleRef) instead of getElementById. Refs are set after mount, so DOM access and event binding happen in onMounted or in watchers that run when refs become available.

### 4. **Event-Driven Communication**

Components communicate via **custom events** (e.g. resize-handle-changed, job-selected) with detail payloads, and by reading shared **reactive state** from composables so multiple parts of the app stay in sync without direct references.

### 5. **TypeScript Integration**

Components use **typed props and emits** (e.g. ResizeHandleProps, ResizeHandleEmits) with defineProps and defineEmits so the contract between parent and child is clear and the tooling can catch mismatches.

### 6. **Performance-Optimized Patterns**

Resize and other high-frequency updates use **debouncing** (e.g. 150ms during drag) so the UI does not cascade; when not dragging, events dispatch immediately. **Computed properties** avoid redundant work by depending only on reactive inputs.

### 7. **Module Organization Strategy**

**Clean separation**: `components/` (Vue SFCs with script setup), `composables/` (reactive state and logic), `types/` (TypeScript definitions), `utils/` (pure helpers), `core/` (managers and services), `scene/` (scene and card logic).

## 🎯 **Key Benefits of Vue 3 Architecture**

1. **Reactive by Default**: Automatic UI updates when state changes
2. **Type Safety**: Full TypeScript integration prevents runtime errors
3. **Performance Optimized**: Fine-grained reactivity and debounced events
4. **Developer Experience**: Hot module replacement and reactive debugging
5. **Maintainable**: Clear separation with composables and template refs
6. **Modern Standards**: Following official Vue 3 best practices

This **Vue 3 Composition API architecture** provides a modern, maintainable, and performant foundation that eliminates the complexity of manual dependency management while providing superior reactivity and type safety.

## Hover Flickering Fix for Overlapping Elements

The application contains business card elements (cDivs) that can visually overlap due to their absolute positioning and parallax effects. When multiple cDivs overlap under the mouse cursor, rapid mouseenter/mouseleave events can cause flickering as the elements compete for hover state.

### Problem Analysis

- **Root Cause**: Overlapping absolutely positioned elements receive rapid mouse events
- **Z-index Ineffective**: Unique z-index values don't prevent event conflicts between overlapping elements
- **CSS Transitions Avoided**: Project eschews transitions for immediate state changes
- **Event Competition**: Multiple elements simultaneously trigger hover state changes

### Solution Implementation

The fix uses a **tracked hover state** approach with **DOM reordering** and **event capture**:

#### 1. Tracked Hover State

CardsController keeps a single **currently hovered element**. Incoming mouseenter is ignored if it is for the same element, avoiding redundant updates and flicker.

#### 2. DOM Reordering Strategy

- **Hovered Element Positioning**: The hovered cDiv is moved in the DOM to position N-1 (just before the selected clone at N) so it receives pointer events on top.
- **Original Position Tracking**: The original next sibling (or a marker) is stored (e.g. in a data attribute) so the element can be restored on mouseleave.
- **Atomic Operations**: `insertBefore()` is used for a single, predictable DOM update.

#### 3. Event Capture and Propagation Control

mouseenter is attached in the **capture phase** and propagation is stopped so overlapping elements do not compete; only the intended handler runs for the hovered card.

#### 4. Position Restoration

On mouseleave, the element is reinserted using the stored original-next-sibling reference (or appended if it was the last child), restoring DOM order and avoiding stale stacking.

### Key Insights

- **DOM Order vs Visual Layer**: DOM reordering doesn't affect visual stacking for absolutely positioned elements (z-index controls visual layer)
- **Event Conflict Prevention**: The fix prevents rapid event switching rather than visual layering conflicts
- **Single Hover Constraint**: Only one element can be hovered at a time, eliminating competition
- **Atomic Operations**: `insertBefore()` automatically removes and repositions elements without changing total child count

### Result

- **No More Flickering**: Overlapping elements no longer compete for hover state
- **Smooth Transitions**: Moving between overlapping elements works seamlessly
- **Preserved Functionality**: All hover behaviors maintained while eliminating flickering
- **Paired Selection/Hover**: Both cDiv and rDiv elements now display simultaneous selection and hover states through centralized SelectionManager coordination
- **Reversible Implementation**: Changes can be easily reverted if needed

This solution demonstrates how event management and DOM manipulation can solve visual interaction issues in complex overlapping UI scenarios.

## Separation of Concerns: Modules, Components, and Composables

This project implements a clear **separation of concerns** across different architectural layers to maintain clean, maintainable code:

### **Modules** (`*.mjs` files)

**Purpose**: Pure business logic and utilities with no UI dependencies

**Characteristics:**

- **Framework-agnostic**: Can be used in any JavaScript environment
- **Stateless**: Focus on pure functions and data processing
- **Reusable**: Can be imported into any other module or component
- **Testable**: Easy to unit test in isolation

**Examples:** Pure helpers (e.g. mathUtils, colorUtils), global state (stateManager), and other framework-agnostic logic live in `.mjs` modules.

**Responsibilities:**

- Data processing and transformation
- Business logic implementation
- Utility functions
- State management
- Event handling

### **Components** (`*.vue` files)

**Purpose**: Vue.js UI components that handle presentation and user interaction

**Characteristics:**

- **Framework-specific**: Built for Vue.js ecosystem
- **Reactive**: Use Vue's reactivity system for UI updates
- **Template-driven**: Combine HTML templates with JavaScript logic
- **Lifecycle-aware**: Leverage Vue's component lifecycle hooks

**Examples:** AppContent (main shell), ResumeContainer (resume list and details), and other Vue SFCs use setup(), props, and emits for UI and interaction.

**Responsibilities:**

- UI rendering and presentation
- User interaction handling
- Component lifecycle management
- Props and event communication
- Template logic

### **Composables** (`use*.mjs` files)

**Purpose**: Vue 3 composables that provide reactive state and logic

**Characteristics:**

- **Reactive**: Use Vue's `ref()`, `computed()`, and `watch()`
- **Composable**: Can be combined and reused across components
- **Stateful**: Maintain reactive state across component instances
- **Framework-specific**: Built for Vue 3 Composition API

**Examples:** useViewport, useColorPalette, and other `use*.mjs` composables expose refs and methods (e.g. viewportState/updateViewport, currentPalette/applyPalette) for reactive, shareable state.

**Responsibilities:**

- Reactive state management
- Cross-component logic sharing
- Side effect handling
- Event subscription management
- Computed property calculations

## Singleton Pattern Implementation Strategy

The project uses **singleton patterns** strategically to manage global state and prevent dependency cycles:

### **When to Use Singletons**

**✅ Good Candidates:**

- **Global state managers**: `stateManager`, `selectionManager`
- **Event systems**: `navigationAPI`
- **Resource managers**: `viewport`, `colorPalette`
- **Configuration systems**: App settings and preferences
- **Service locators**: Central access points for shared services

**❌ Avoid Singletons For:**

- **UI components**: Use Vue components instead
- **Pure utilities**: Use regular modules
- **Temporary state**: Use composables or component state
- **User-specific data**: Use props or reactive state

### **Singleton Implementation Patterns**

#### **1. Classic Singleton Pattern**

StateManager and similar cores use a static `instance` check in the constructor so only one instance exists; the module exports that single instance (e.g. `stateManager`).

#### **2. EventTarget Singleton**

SelectionManager extends EventTarget and uses the same constructor guard; one instance is exported so selection and custom events are shared app-wide.

#### **3. Vue Composable Singleton**

Composables like useViewport can keep a module-level `_instance` and return it on subsequent calls so all components share the same reactive state and methods.

### **Singleton Conversion Process**

When converting a class to a singleton pattern:

#### **Step 1: Analysis**

Identify a class that is currently instantiated once and exported (e.g. ResumeItemsController with items and isInitialized). That candidate is turned into a singleton.

#### **Step 2: Add Singleton Pattern**

In the constructor, add a check for `ClassName.instance`; if it exists, return it. Otherwise set `ClassName.instance = this` before any other initialization. Keep a single module-level export.

#### **Step 3: Update Dependencies**

Call sites import the singleton from its module and use it directly; no `new` or factory calls—the singleton is already initialized.

### **Benefits of This Separation**

1. **Clear Responsibilities**: Each layer has a specific purpose
2. **Testability**: Modules can be tested independently
3. **Reusability**: Logic can be shared across different contexts
4. **Maintainability**: Changes are isolated to specific layers
5. **Performance**: Reactive updates only affect necessary components
6. **Scalability**: New features can be added without affecting existing code

### **Migration Guidelines**

When adding new functionality:

1. **Start with modules** for pure business logic
2. **Use composables** for reactive state management
3. **Create components** for UI presentation
4. **Apply singletons** only for truly global state
5. **Use events** for cross-component communication

This layered approach ensures that the application remains maintainable, testable, and scalable as it grows in complexity.

## Layout Architecture: Container Width Management

### **🏗️ Critical Layout Constraint: Available Width Calculation**

**IMPORTANT**: The total available width for scene and resume is **window width minus the fixed 20px resize handle**. All percentage-based layout (scene/resume split, drag, persistence) must use this **available width**, not raw window width.

This constraint affects:

- **Percentage calculations** in all components
- **Container sizing** and positioning
- **Drag operation** coordinate transformations
- **Layout persistence** in app_state.json

### **📐 Layout Math Verification**

All layout calculations must satisfy: **scene width + resume width + 20px handle = window width**. Example: 1920px window → 1900px available; 60% scene = 1140px, 40% resume = 760px; 1140 + 760 + 20 = 1920.

### **⚠️ Common Implementation Errors**

**❌ WRONG**: Using `window.innerWidth` directly for percentage-to-pixel conversion. **✅ CORRECT**: Subtract the handle width (20px) first, then apply percentages to that available width.

### **🔧 Implementation Locations**

This constraint is implemented in:

1. `useResizeHandle.mjs` - Core percentage calculations
2. `AppContent.vue` - Layout percentage display
3. `SceneContainer.vue` - Scene width calculations
4. `appStore.mjs` - State management
5. `app_state.json` - Persistent storage. See [docs/LOCAL-FILES-AND-SECRETS.md](docs/LOCAL-FILES-AND-SECRETS.md) for local vs GitHub Pages use of app state and `.env`.
6. **3D Settings limits**: Edit `app_state.json` → `system-constants.renderingLimits` to change min/max/step for 3D sliders (brightness at max Z, saturation, blur, parallax scales). The 3D Settings modals read from app state.

### **🧮 Percentage Calculation Pattern**

Use a constant handle width (20px), compute `availableWidth = windowWidth - HANDLE_WIDTH`, then derive scene/resume pixel widths from percentages of available width. For drag, convert pixel position back to a 0–100% value using available width and clamp.

## ResizeHandle: The Layout Orchestrator

The **resizeHandle** is a sophisticated **20px-wide interactive control panel** that serves as the **central layout orchestrator** for the entire application. It's positioned between the scene and resume containers, providing both **visual separation** and **interactive layout control**.

### **🎯 Novel Innovation: Multi-Functional Control Hub**

The resizeHandle represents a **novel approach to layout management** that goes beyond traditional resize handles by combining **layout control**, **interaction modes**, and **visual feedback** in a single compact interface. This **multi-functional control hub** eliminates the need for separate UI controls while providing intuitive access to the application's core interaction modes.

### **🏗️ Container Hierarchy**

The app-container fills the viewport. Inside it: scene-container has dynamic width; resume-container uses flex, with a fixed 20px left strip that holds the resize-handle, and a flex-grow right area for resume content.

### **🎮 Interactive Features**

#### **Layout Control**

- **Drag to resize**: Click and drag to adjust scene/resume container proportions
- **Percentage-based**: Layout changes are calculated as percentages of total width
- **Smooth transitions**: Layout changes are animated for visual continuity
- **State persistence**: Layout preferences are saved and restored

#### **Interaction Modes**

- **Stepping mode**: Toggle between smooth and stepped layout changes
- **Step count control**: Adjust the number of layout steps (1-10)
- **Visual feedback**: Real-time preview of layout changes
- **Keyboard shortcuts**: Arrow keys for precise layout adjustments

#### **Visual Design**

- **Minimal footprint**: Only 20px wide to maximize content space
- **Hover effects**: Visual feedback on mouse interaction
- **Color integration**: Adapts to current color palette
- **Responsive design**: Adapts to different screen sizes

### **🔧 Technical Implementation**

#### **Composable Architecture**

useResizeHandle exposes reactive percentage and stepCount (1 = free drag, 2–10 = discrete steps), computed scene/resume percentages, and mouse handlers that start drag and update layout from clientX. Layout is derived from container width and optional stepping.

#### **State Management**

updateLayout turns clientX into a percentage of container width. If stepCount > 1, the value is snapped to steps; otherwise it’s free. The result is clamped 0–100, written to the composable state, and persisted (e.g. AppState + saveState).

#### **Event Integration**

When layout changes, container widths are set from the current percentages and a layoutChanged (or similar) custom event is dispatched with scene and resume percentages so the rest of the app can react.

### **🎨 Visual Innovations**

#### **Smooth Animations**

- **CSS transitions**: Layout changes are smoothly animated
- **Performance optimized**: Uses transform and opacity for 60fps animations
- **Easing functions**: Natural-feeling animation curves
- **Reduced motion**: Respects user's motion preferences

#### **Responsive Behavior**

- **Minimum widths**: Ensures containers remain usable
- **Maximum widths**: Prevents containers from becoming too large
- **Touch support**: Works with touch devices and mobile
- **Keyboard accessibility**: Full keyboard navigation support

### **🔄 Integration with Application Architecture**

#### **Component Communication**

- **Event-driven updates**: Layout changes trigger events for other components
- **Reactive updates**: Vue reactivity ensures UI consistency
- **State synchronization**: Layout state is synchronized across components
- **Performance monitoring**: Layout changes are optimized for performance

#### **User Experience**

- **Intuitive interaction**: Natural drag-to-resize behavior
- **Visual feedback**: Clear indication of layout changes
- **State persistence**: Layout preferences are remembered
- **Accessibility**: Full keyboard and screen reader support

This **resizeHandle** represents a significant advancement in layout management, providing a **unified interface** for both layout control and interaction mode management while maintaining the application's visual coherence and performance.

## Resize Handle Performance Optimization: Debounced Event Architecture

### **🚀 Problem Solved: Cascading Resize Chain**

The resize handle drag was causing a cascade: **ResizeHandle drag → resize events → ResumeContainer resize → ResumeListScrollContainer → rDiv recalculation → jerky feedback**. Firing resize events on every mouse move triggered expensive layout work across the tree.

### **⚡ Solution: Debounced Event Dispatching**

#### **Smart Event Management System**

During drag, resize-handle-changed and scene-width-changed are not fired on every move; the latest scene width is stored and a 150ms timer is set. When the timer fires, one event pair is dispatched. If not dragging (or when explicitly requested), events dispatch immediately so step clicks and initial layout stay accurate.

#### **Drag End Optimization**

On mouse up, dragging is cleared and any pending debounced events are flushed immediately (clear timeout and dispatch with the last pending width), so the final layout is correct and dragStateManager/updateLayout run with the current percentage.

### **🎯 Performance Benefits**

#### **Before Optimization:**

- ❌ Events fired on every mouse move (dozens per second)
- ❌ Cascading layout recalculations during drag
- ❌ Jerky, unresponsive resize handle feedback
- ❌ Performance degradation with complex layouts

#### **After Optimization:**

- ✅ **Smooth dragging**: Events debounced during drag operations
- ✅ **Responsive UI**: Visual feedback updates without cascade interruptions
- ✅ **Final accuracy**: Layout updates correctly when drag ends
- ✅ **Step operations**: Button clicks still work instantly (no debouncing)
- ✅ **150ms debounce**: Optimal balance between performance and responsiveness

### **🏗️ Architecture Highlights**

#### **Intelligent Event Classification**

- **Drag operations**: Debounced to prevent cascade
- **Step operations**: Immediate dispatch (no performance impact)
- **Initialization**: Immediate dispatch for setup accuracy

#### **State Management**

- `_eventDebounceTimeoutId`: Tracks pending debounced events
- `_pendingSceneWidth`: Stores the latest width value during debouncing
- `isDragging.value`: Controls debouncing behavior

#### **Graceful Cleanup**

- Pending events flushed immediately on drag end
- No event loss during transitions
- Maintains final layout accuracy

This **debounced event architecture** eliminates the cascading resize performance bottleneck while preserving the responsive user experience and accurate final layout positioning.

## Resume List Scroll Container: Novel Virtual Scrolling Architecture

This project implements a **sophisticated resume list scroll (wrapping) system** that provides seamless performance for large datasets while maintaining visual continuity and state preservation. The `ResumeListScrollContainer` represents a novel approach to virtual scrolling that goes beyond traditional implementations.

### **🎯 Core Innovation: Hybrid Virtual Scrolling**

Unlike traditional virtual scrolling that only renders visible items, this system uses a **hybrid approach** that combines:

- **Virtual positioning**: Items are positioned absolutely with calculated heights
- **Physical rendering**: All items are actually rendered in the DOM
- **Intelligent cloning**: Selected items get clones for interaction
- **State preservation**: Scroll position and selection state are maintained

### **🏗️ Architecture Overview**

ResumeListScrollContainer holds all items with computed positions, a visible subset, references to the scrollport and content holder, a cache of item heights, and a clone manager. Items are absolutely positioned; the container manages which are visible and handles clones for the selected item.

### **📊 Novel Height Calculation System**

#### **Dynamic Height Measurement**

Heights are measured by temporarily setting height to auto, forcing layout (e.g. reading offsetHeight), then reading scrollHeight; results are cached by item id. Positions are computed by stacking (currentTop += height), then each item gets absolute top and height. A force flag allows invalidating the cache when content changes.

#### **Height Caching Strategy**

- **Lazy measurement**: Heights are calculated only when needed
- **Persistent cache**: Heights are stored and reused
- **Force recalculation**: Heights can be recalculated on demand
- **Content-aware**: Adapts to dynamic content changes

### **🎭 Intelligent Clone Management**

#### **Clone Creation System**

Clones are created with cloneNode(true), tagged with classes and data attributes (e.g. resume-list-clone, cloneType, originalIndex). Duplicate IDs are stripped. Palette is applied to the clone when it has a color index; hover/selected classes are cleared so the clone can show selected state independently.

### **🔄 Advanced Scroll Position Management**

#### **Scroll Position Preservation**

On scroll, the visible range (scrollTop to scrollTop + clientHeight) is computed and updateVisibleItems runs. Scroll position is preserved by storing a ratio (scrollTop / scrollHeight) and restoring it after content updates so the user’s place is not lost.

#### **Momentum Scrolling**

Wheel events update a velocity from deltaY; that velocity is applied to scrollTop and then decayed (e.g. multiplied by 0.95) so scrolling feels natural and continues briefly after the wheel stops.

### **🎨 Visual Continuity Features**

#### **Smooth Transitions**

Visible items are determined by comparing item top/height to the visible range. Items entering visibility are shown and faded in (opacity transition); items leaving are faded out and then hidden. visibleItems is updated so the list stays in sync with scroll.

#### **Content-Aware Styling**

Each item gets palette application when it has a color index. Selection and hover state are reflected by adding or removing selected/hovered classes so the list matches global selection and hover.

### **⚡ Performance Optimizations**

#### **Efficient Rendering**

1. **Position Caching**: Item positions are calculated once and cached
2. **Selective Updates**: Only changed items are updated
3. **Debounced Resize**: Resize events are debounced to prevent excessive calculations
4. **RequestAnimationFrame**: Smooth animations using RAF

#### **Memory Management**

On destroy, scroll and wheel listeners are removed, resize and momentum timeouts/animation frames are cleared, content is cleared, and caches (itemHeights, allItems, visibleItems) are reset so the container can be garbage-collected and recreated cleanly.

### **🎯 Novel Features**

#### **1. Content-Aware Height Calculation**

- **Dynamic measurement**: Heights adapt to content changes
- **Force recalculation**: Heights can be updated on demand
- **Cached results**: Performance optimization through caching

#### **2. Intelligent Clone System**

- **Multiple clone types**: Different clones for different purposes
- **Styling preservation**: Clones maintain visual consistency
- **State synchronization**: Clones stay in sync with originals

#### **3. Advanced Scroll Management**

- **Position preservation**: Scroll position maintained during updates
- **Momentum scrolling**: Natural-feeling scroll physics
- **Smooth transitions**: Items fade in/out smoothly

#### **4. State Integration**

- **Selection preservation**: Selected items remain selected during scroll
- **Visual state**: Hover and selection states are maintained
- **Palette integration**: Items maintain color theming

### **🔄 Integration with Application Architecture**

#### **Event-Driven Updates**

ResumeListController creates the ResumeListScrollContainer with the resume wrapper and content div, passes in the biz resume divs, and registers callbacks: onItemSelect delegates to selectionManager.selectJobNumber; onScroll persists scroll position to AppState and saves state so scroll is restored on reload.

#### **State Synchronization**

- **Global state**: Scroll position and selection state are persisted
- **Event system**: Changes are communicated via events
- **Reactive updates**: Vue reactivity ensures UI consistency

### **🎨 Visual Innovations**

#### **Seamless Transitions**

- **Opacity transitions**: Items fade in/out smoothly
- **Height animations**: Content changes are animated
- **Clone positioning**: Clones appear/disappear naturally

#### **Performance Indicators**

- **Scroll performance**: 60fps scrolling with large datasets
- **Memory efficiency**: Minimal memory footprint
- **Responsive design**: Adapts to different screen sizes

This **Infinite Scrolling Container** represents a significant advancement in virtual scrolling technology, providing the performance benefits of virtual scrolling while maintaining the visual richness and interaction capabilities of fully rendered content. It's particularly well-suited for applications that require both performance and visual fidelity, such as this resume visualization system.

## Development history

### version 1.2 March 2025

- **High-level features**: resume-parser (DOCX/PDF at runtime, optional LLM skill merging), resume-selector, resume-details-editor (Meta / Other / Skills / Jobs tabs), job-details-editor (Jobs tab), job-skills-selector (JobSkillEditor), resume-print (printable HTML). README now introduces these in a “High-level functionality” section.
- 3D Settings: parallax scale (near/far), blur, brightness, saturation at max Z; modal from 3D button (resize handle and next to color palette). Base z-scale (0.9→0) multiplied by user scale.
- Run instructions: Cursor IDE with Vite (`npm run dev`); removed VSCode + LiveServer. Resume data from DOCX/PDF parsed at runtime; removed Excel/jobs.xlsx workflow.
- README: removed Vue 3 migration narrative, reduced Color Palette and State System sections, removed Future Work and “illustrious career” Excel customization, updated resume-parser description.

### version 1.1 July 8, 2024

- Updated installation and customization instructions in README.md
- Deployed latest to github

[https://sbecker11.github.io/resume-flyer](https://sbecker11.github.io/resume-flyer/)

### version 1.0 March 8, 2024

[http://spexture.com](http://spexture.com/)

- CURRENT_DATE in job [end] replaced with first day of next month but displayed as 'working'
- Always scroll newly selected bizCardDiv (and optionally its bizCardLineItem) into view in selectTheBizCard
- not started  
  in highlightTheDivCardBackArrow  
  unhighlightTheHighlightedDivCardBackArrow  
  update theHighlightedDivCardBackArrow  
  find the CardDivLineItemTagSpan of theHighlightedDivCardBackArrow  
  call highlightTheCardDivLineItemTagSpan  
   in highlightTheCardDivLineItemTagSpan  
  unhighlightTheHighlightedCardDivLineItemTagSpan  
  update theHighlightedCardDivLineItemTagSpan  
  find the cardDivCardBackArrow of theHighlightedCardDivLineItemTagSpan  
  call highlightTheCardDivCardBackArrow

### version 0.9: January 4, 2024

### version 0.8: January 1, 2024

### version 0.7: November 18, 2023

- Default timeline year avg of min-max years
- Auto-computing timeline min-max years
- Interpolating CURRENT_DATE in xlsx file
- GoLive link with port 5500 or 5501
- applying parallax on the target for restoreSavedStyle
- replaced addAimationEndListener with endAnimation on a timeout
- BizCards are now animating to the top, but not staying there
- Bizdards return to original position after losing focus
- fixed selectNextBizCard
- added links to three.mjs examples
- added links to Virtual Munsell Color Wheel
- added select all skills button
- added selectNext, selectAll, and clearAll buttons

### version 0.6: July 3, 2023

- Upgraded static website to use ES6 modules, thus requiring a local webserver that supports ES6.
- The focal point now eases towards the mouse when it enters the scene-plane area.
- The focal point now eases toward the bullsEye when it leaves the scene-plane areas.
- 8 MB animated gif

### version 0.5: June 26, 2023

- A collection of small skill cards and larger business cards float over the scene-plane column (layout can put the scene on the left or right).
- A timeline is displayed at ground level, to visualize the date range of employment for each business card.
- A 3-D parallax effect on cards is controlled by the "focalPoint", which tracks the mouse while over the scene-plane.
- Add line items to the resume column by selecting business cards.
- Select a skill card or resume line item by clicking it, click again to deselect it.
- Selected skill cards and line-items have a red-dashed border.
- Once selected, a skill card or business card is temporarily moved above the collection where it is not subject to motion parallax.
- Click on a skill card to select and scroll its resume line item into view.
- Click on a resume line item to select and scroll its skill card into view.
- The scene-plane viewPort shows "BullsEye" with a plus sign at scene-plane center, where parallax effect is zero.
- FocalPoint defaults back to the viewPort center BullsEye when it leaves the scene-plane.
- The focalPoint starts tracking the mouse as soon as it re-enters the scene-plane area.
- Scene-div auto-scrolling starts when the focalPoint is in top or bottom quarter of the scene-plane.
- Autoscrolling stops when the focalPoint moves to viewPort center and when the mouse leaves the scene-plane.
- Click on a resume line item's top-right delete button to delete it.
- Click on the bottom-right green next button to open and select the resume line item for the next business card.
- Skill cards inherit the color of their parent business card.
- Click the underlined text in a business card's resume line item to select and bring that skill card into view on the view plane.

### version 0.4: June 18, 2023

- scripted process to convert WordPress media dump xml file into a javascript file of img paths of resized local img files (not included in github) for html inclusion.
- scripted process to convert job data into a javascript file of job objects for html inclusion (resumes now parsed from DOCX/PDF at runtime).
- right side now has fixed header and footer and an auto-scolling content.
- click on any skill card or underlying business card to add a new deletable line item to the right column.

### version 0.3: June 7, 2023

- downloads bizCards from local jobs.csv file
  - BUT only works when running local instance of http-server from the version3 folder
- click on a red-div to open a new pink line-item in the resume-container

### version 0.2: June 6, 2023

- faded timeline on right side
- linear gradiens at top and bottom
- bizCards are purple and far away from viewer
- cards are red and closer to viewer
- cards turn yellow on rollover
- horizontal and vertical mouse motion induce motion parallax
- parallax decreases as distance to viewer increases
- manual vertical scrolling is supported though scrollbar is invisible
- scene-plane scrolls vertically when mouse approaches top and bottom
- right column for diagnostics

### version 0.1 - May 23, 2023

- randomized div sizes, locations, and z-index
- z-index affects opacity and brightness
- autogenerated imgs from web
- vertical stack of divs moved to scene-container center on load and resize
- vertical scrollbar
- fat middle line for diagnositcs
- right column for diagnostics
