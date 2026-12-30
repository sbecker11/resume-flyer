/**
 * One-way sync: indexed master résumé + skills-experience-matrix evidence catalog → one
 * parsed resume's jobs, skills and education skill links.
 *
 * The master and the catalog are inputs only. resume-flyer keeps what only it owns:
 * card colours, job ids, project/LinkedIn URLs, skill URLs, images and categories.
 *
 * What comes from where:
 *   - which jobs exist, their order, outline index, employer, role, description and
 *     skill links: the master's index tags and skill tags;
 *   - job dates: the master, except entries under a `commitDatedSections` section, whose
 *     dates are the first and last month with a commit in the catalog;
 *   - matrixMonths / matrixEvidenceIds on each job: the catalog;
 *   - `definition` on a skill (the text its "?" pop-up shows): the catalog's `skill_definitions`.
 *
 * Skill links are never removed silently. A link the master does not state stays on the
 * job; the report says whether the catalog's evidence text supports it, unless the link is
 * named in `confirmedLinks` (stated by the résumé's owner; added when missing, never judged).
 * Only links named in `removeLinks` are dropped.
 *
 * `genericTags` are master tags that are plain words rather than skills ("model", "admin").
 * They stay in the description as plain text, get no card, and a card of the same name is
 * removed together with its links. Every removal is listed in the report.
 *
 * Pure: no filesystem access; inputs are never mutated.
 */
import { labelToSlug } from '../utils/skillLabel.mjs';

const TAG_WITH_SUFFIX_RE = /\[skill:([^\]]+)\](ies|s)?(?![A-Za-z])/g;
const ADJACENT_BRACKETS_RE = /\[([^\]]+)\](, |\/| )\[([^\]]+)\]/;
const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;
const VENDOR_PREFIX_RE = /^(AWS|Amazon)\s+/i;
const CURRENT = 'CURRENT_DATE';

const lower = (value) => String(value ?? '').trim().toLowerCase();
const clone = (value) => JSON.parse(JSON.stringify(value));
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 'MM/YYYY' or 'YYYY-MM' → months since year 0; NaN when unparseable. */
/** A skills.json key the store accepts as an identity without the card's name (see parsedResumeAdapter). */
const SLUG_KEY_RE = /^[a-z0-9][a-z0-9\-._]*$/;

export function monthIndex(text) {
  const value = String(text ?? '').trim();
  let match = value.match(/^(\d{1,2})\/(\d{4})$/);
  if (match) return Number(match[2]) * 12 + Number(match[1]) - 1;
  match = value.match(/^(\d{4})-(\d{1,2})$/);
  if (match) return Number(match[1]) * 12 + Number(match[2]) - 1;
  return NaN;
}

function monthLabel(index) {
  return `${String((index % 12) + 1).padStart(2, '0')}/${Math.floor(index / 12)}`;
}

function flyerEnd(masterEnd) {
  return masterEnd === 'Present' ? CURRENT : masterEnd;
}

function isPresent(end) {
  const value = lower(end);
  return !value || value === lower(CURRENT) || value === 'present' || value === 'current';
}

function sameDate(a, b) {
  if (isPresent(a) || isPresent(b)) return isPresent(a) && isPresent(b);
  return monthIndex(a) === monthIndex(b);
}

function wordRegex(text) {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(text)}(?![A-Za-z0-9])`, 'i');
}

/**
 * True when the evidence text names the skill: by display name, by key, or by the name
 * without an "AWS " / "Amazon " prefix.
 */
export function evidenceMentions(evidence, key, skill) {
  if (!evidence) return false;
  const name = String(skill?.name ?? key).trim();
  const candidates = new Set([name, key, name.replace(VENDOR_PREFIX_RE, '')]);
  for (const candidate of candidates) {
    if (candidate && wordRegex(candidate).test(evidence)) return true;
  }
  return false;
}

function catalogIndex(catalog) {
  const rows = [
    ...(catalog?.engagements ?? []).map((row) => ({ ...row, kind: 'engagement' })),
    ...(catalog?.projects ?? []).map((row) => ({ ...row, kind: 'project' })),
  ];
  for (const row of rows) {
    const base = String(row.name).replace(TRAILING_PAREN_RE, '');
    row.matchNames = new Set([lower(row.name), ...base.split(',').map(lower)]);
  }
  return rows;
}

function rowMonths(row) {
  if (row.kind === 'project') return (row.months_with_commits ?? []).length;
  if (Number.isFinite(row.credited_months)) return row.credited_months;
  const span = monthIndex(row.last) - monthIndex(row.first) + 1;
  return Number.isFinite(span) && span > 0 ? span : null;
}

/**
 * @param {{
 *   current: { jobs: object[], skills: Record<string, object>, education?: Record<string, object>, categories?: Record<string, object> },
 *   master: ReturnType<typeof import('./masterResume.mjs').parseMasterResume>,
 *   catalog: { engagements?: object[], projects?: object[], skill_definitions?: Record<string, string> },
 *   config?: {
 *     aliases?: Record<string, string>,
 *     employerAliases?: Record<string, string>,
 *     catalogRows?: Record<string, string[]>,
 *     commitDatedSections?: string[],
 *     sectionRoles?: Record<string, string>,
 *     localSkills?: string[],
 *     removeLinks?: Array<{ job?: string, jobs?: string[], degrees?: string[], skill: string, reason?: string }>,
 *     addLinks?: Array<{ job?: string, jobs?: string[], skill: string, reason?: string }>,
 *     linkMonths?: Array<{ job: string, skill: string, months: number, reason?: string }>,
 *     skillNames?: Record<string, string>,
 *     removeSkills?: string[],
 *     confirmedLinks?: Array<{ job: string, skill: string, reason?: string }>,
 *     genericTags?: string[],
 *     hideRepoUrls?: string[],
 *   },
 *   skillUrls?: Record<string, { url?: string }>,
 * }} input
 * @returns {{ data: { jobs: object[], skills: Record<string, object>, education: Record<string, object>, categories: Record<string, object> }, report: object, changed: boolean }}
 */
export function planSync({ current, master, catalog, config = {}, skillUrls = {} }) {
  if (!Array.isArray(current?.jobs)) throw new Error('[syncFromMaster] current.jobs must be an array');
  const skills = clone(current.skills ?? {});
  const education = clone(current.education ?? {});
  const categories = clone(current.categories ?? {});
  const currentJobs = clone(current.jobs);
  const aliases = config.aliases ?? {};
  const localSkills = new Set((config.localSkills ?? []).map(lower));
  const commitDated = new Set((config.commitDatedSections ?? []).map(lower));
  // hideRepoUrls: jobs whose repository is private; a visitor following the link would get a 404.
  const hideRepoUrls = new Set((config.hideRepoUrls ?? []).map(lower));
  const rows = catalogIndex(catalog);
  const usedRows = new Set();
  const byIndex = new Map(master.entries.map((entry) => [entry.index, entry]));

  const report = {
    jobs: [],
    newJobs: [],
    flyerOnlyJobs: [],
    skippedContainers: [],
    newSkills: [],
    aliasesUsed: {},
    problems: [],
    educationLinksAdded: [],
    removedLinks: [],
    removedSkills: [],
    renamedSkills: [],
    definitions: { added: [], changed: [], removed: [], unmatched: [] },
    linkMonths: [],
    genericTagsLeftAsText: [],
    confirmedLinks: [],
    supportedLocalLinks: 0,
    unsupportedLocalLinks: {},
    dateConflicts: [],
    jobsWithoutCatalogRow: [],
    catalogRowsWithoutJob: [],
    unlinkedTags: [],
    orderChanged: false,
  };

  // ---- generic tags: no card, and an existing card of that name goes ---------------------
  const genericTags = new Set((config.genericTags ?? []).map(lower));
  // removeSkills: cards to drop that are not master tags (a duplicate of another card, say).
  const unwantedSkills = new Set((config.removeSkills ?? []).map(lower));
  const removedSkillKeys = new Set();
  for (const [key, skill] of Object.entries(skills)) {
    const names = [lower(key), lower(skill?.name)];
    if (names.some((name) => genericTags.has(name) || unwantedSkills.has(name))) {
      removedSkillKeys.add(key);
      report.removedSkills.push(String(skill?.name ?? key));
      delete skills[key];
    }
  }
  const isGenericTag = (tag) => genericTags.has(lower(tag));
  const noteGenericTag = (tag) => {
    if (!report.genericTagsLeftAsText.includes(tag)) report.genericTagsLeftAsText.push(tag);
  };
  const withoutRemovedSkills = (ids) => (Array.isArray(ids) ? ids : []).filter((id) => !removedSkillKeys.has(String(id)));

  // ---- skillNames: the name a card shows, by skills.json key (or current name) -----------
  for (const [id, name] of Object.entries(config.skillNames ?? {})) {
    const key = skills[id] != null ? id : labelToSlug(id, skills);
    if (key == null) {
      report.problems.push(`skillNames: "${id}": no such skill`);
      continue;
    }
    const needsSlugKey = !SLUG_KEY_RE.test(key) && key !== name;
    const nameChanges = skills[key].name !== name;
    if (!nameChanges && !needsSlugKey) continue;
    if (nameChanges) report.renamedSkills.push({ from: String(skills[key].name ?? key), to: name });
    // The store reads skills.json as keyed by skill only while every key is a slug or the
    // card's own name (parsedResumeAdapter.normalizeParserSkills). A key such as "MCP" was its
    // own name; once the name changes it has to become a slug, and its links follow.
    let finalKey = key;
    if (needsSlugKey) {
      const slug = lower(key).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (!slug || skills[slug] != null) {
        if (nameChanges) report.renamedSkills.pop();
        report.problems.push(`skillNames: "${id}": cannot rename, the key "${key}" has no free slug`);
        continue;
      }
      const follow = (ids) => (Array.isArray(ids) ? ids.map((value) => (value === key ? slug : value)) : ids);
      skills[slug] = skills[key];
      delete skills[key];
      for (const job of currentJobs) job.skillIDs = follow(job.skillIDs);
      for (const entry of Object.values(education)) if (entry) entry.skillIDs = follow(entry.skillIDs);
      for (const category of Object.values(categories)) if (category) category.skillIDs = follow(category.skillIDs);
      finalKey = slug;
    }
    skills[finalKey] = { ...skills[finalKey], name };
  }

  // ---- skill tags → skills.json keys ---------------------------------------------------
  const tagKeys = new Map();
  const aliasedTags = new Set();
  function resolveTag(tag) {
    if (tagKeys.has(tag)) return tagKeys.get(tag);
    let key = null;
    const alias = aliases[tag];
    if (alias !== undefined) {
      if (skills[alias] != null) {
        key = alias;
        aliasedTags.add(tag);
        report.aliasesUsed[tag] = alias;
      } else {
        report.problems.push(`alias "${tag}" → "${alias}": no such skills.json key; the tag was treated as unaliased`);
      }
    }
    if (key == null) key = labelToSlug(tag, skills);
    if (key == null) {
      key = tag;
      skills[key] = { name: tag, url: skillUrls[tag]?.url ?? '', img: '', categoryIDs: [], jobIDs: [] };
      report.newSkills.push(tag);
    }
    tagKeys.set(tag, key);
    return key;
  }
  const displayName = (key) => String(skills[key]?.name ?? key);

  /** Master text with [skill:X] tags → resume-flyer text with [Skill Name] brackets. */
  function convertDescription(text) {
    const keys = [];
    let out = String(text ?? '').replace(TAG_WITH_SUFFIX_RE, (_, rawTag, suffix = '') => {
      const tag = rawTag.trim();
      if (isGenericTag(tag)) {
        noteGenericTag(tag);
        return `${tag}${suffix}`;
      }
      const key = resolveTag(tag);
      keys.push(key);
      // A plural suffix only reads right after the master's own wording ("[data model]s").
      const keepSuffix = suffix === 's' && !aliasedTags.has(tag);
      return `[${displayName(key)}]${keepSuffix ? suffix : ''}`;
    });
    // Two master tags that land on one resume-flyer skill ("[Segment CDP] [Segment CDP]"), or a
    // skill followed by its own longer form ("[Snowflake] [Snowflake Cortex Search]"), read as one.
    for (let guard = 0; guard < 200; guard++) {
      let replaced = false;
      out = out.replace(new RegExp(ADJACENT_BRACKETS_RE.source, 'g'), (whole, first, separator, second) => {
        if (lower(first) === lower(second)) { replaced = true; return `[${second}]`; }
        if (separator === ' ' && lower(second).startsWith(`${lower(first)} `)) { replaced = true; return `[${second}]`; }
        return whole;
      });
      if (!replaced) break;
    }
    return { text: out, keys: [...new Set(keys)] };
  }

  function existingKey(id) {
    const raw = String(id ?? '').trim();
    if (!raw) return null;
    if (skills[raw] != null) return raw;
    return labelToSlug(raw, skills);
  }

  // ---- catalog rows for one master entry ----------------------------------------------
  function ownRows(entry) {
    const named = config.catalogRows?.[entry.name];
    if (Array.isArray(named)) {
      const wanted = new Set(named.map(lower));
      return rows.filter((row) => wanted.has(lower(row.name)));
    }
    const names = new Set([lower(entry.name), lower(entry.name.replace(TRAILING_PAREN_RE, ''))]);
    return rows.filter((row) => [...names].some((name) => row.matchNames.has(name)));
  }
  function rowsFor(entry) {
    const own = ownRows(entry);
    if (own.length) return { rows: own, inherited: false };
    for (let parent = byIndex.get(entry.parentIndex); parent; parent = byIndex.get(parent.parentIndex)) {
      const inherited = ownRows(parent);
      if (inherited.length) return { rows: inherited, inherited: true };
    }
    return { rows: [], inherited: false };
  }

  // ---- jobs -----------------------------------------------------------------------------
  const employerAliases = config.employerAliases ?? {};
  const unclaimed = new Map();
  currentJobs.forEach((job, position) => {
    const name = lower(job?.employer);
    if (name && !unclaimed.has(name)) unclaimed.set(name, { job, position });
  });
  // A rule names one job ("job") or several ("jobs"); a job the master does not have is a typo.
  const masterJobNames = new Set(master.entries.filter((e) => !e.isContainer && e.kind === 'entry').map((e) => lower(e.name)));
  const unknownJobProblems = [];
  const expandRules = (list, label) => (list ?? []).flatMap((rule) => {
    const { jobs: several, job: one, ...rest } = rule;
    const names = Array.isArray(several) ? several : [one];
    return names.map((name) => {
      if (!masterJobNames.has(lower(name))) unknownJobProblems.push(`${label}: "${rule.skill}" on "${name}": the master has no such job`);
      return { ...rest, job: lower(name), label };
    });
  });
  // A removeLinks rule with "degrees" is about education entries, not jobs.
  const educationRemovals = (config.removeLinks ?? []).filter((rule) => Array.isArray(rule.degrees));
  const removeLinks = expandRules((config.removeLinks ?? []).filter((rule) => !Array.isArray(rule.degrees)), 'removeLinks');
  // addLinks are links the profile or a repository backs; confirmedLinks are the owner's word. Same handling.
  const confirmedLinks = [...expandRules(config.confirmedLinks, 'confirmedLinks'), ...expandRules(config.addLinks, 'addLinks')];
  const linkMonths = expandRules(config.linkMonths, 'linkMonths');
  const nextJobs = [];
  const nextPositions = [];

  for (const entry of master.entries) {
    if (entry.isContainer || entry.kind !== 'entry') {
      report.skippedContainers.push(`[${entry.index}] ${entry.name}`);
      for (const row of ownRows(entry)) usedRows.add(row.id);
      continue;
    }
    // An alias is the name the job has, or had before a rename, in resume-flyer.
    const found = unclaimed.get(lower(entry.name)) ?? unclaimed.get(lower(employerAliases[entry.name] ?? ''));
    if (found) unclaimed.delete(lower(found.job.employer));
    const before = found?.job ?? null;
    const job = before ? { ...before } : { employer: entry.name, role: '', start: '', end: '', Description: '', skillIDs: [] };
    const changes = [];
    const set = (field, value) => {
      if ((job[field] ?? '') === (value ?? '')) return;
      changes.push({ field, from: job[field] ?? '', to: value });
      job[field] = value;
    };
    const parent = byIndex.get(entry.parentIndex);

    set('employer', entry.name);
    set('outlineIndex', entry.index);
    if (entry.role) {
      set('role', entry.role);
    } else if (!job.role) {
      const template = config.sectionRoles?.[parent?.name ?? ''];
      if (template) set('role', template.replace('{name}', entry.name));
    }

    // dates
    const matched = rowsFor(entry);
    for (const row of matched.rows) usedRows.add(row.id);
    if (!matched.rows.length) report.jobsWithoutCatalogRow.push(entry.name);
    let start = entry.start;
    let end = flyerEnd(entry.end);
    let dateSource = 'master';
    const commitMonths = matched.inherited ? [] : matched.rows
      .filter((row) => row.kind === 'project')
      .flatMap((row) => row.months_with_commits ?? [])
      .map(monthIndex)
      .filter(Number.isFinite);
    if (parent && commitDated.has(lower(parent.name)) && commitMonths.length) {
      start = monthLabel(Math.min(...commitMonths));
      if (entry.end !== 'Present') end = monthLabel(Math.max(...commitMonths));
      dateSource = 'commit history';
    } else if (!matched.inherited) {
      for (const row of matched.rows.filter((r) => r.kind === 'engagement')) {
        if (monthIndex(row.first) !== monthIndex(entry.start) || !sameDate(row.last, entry.end)) {
          report.dateConflicts.push(`${entry.name}: master ${entry.start} – ${entry.end}, catalog ${row.first} – ${row.last}`);
        }
      }
    }
    const datesBefore = before ? `${before.start} – ${isPresent(before.end) ? 'Present' : before.end}` : '';
    if (!before || monthIndex(before.start) !== monthIndex(start)) set('start', start);
    if (!before || !sameDate(before.end, end)) set('end', end);

    // description and skill links
    const converted = convertDescription(entry.description);
    const description = converted.text ? `• ${converted.text}` : '';
    const descriptionChanged = (job.Description ?? '') !== description;
    job.Description = description;

    const evidence = matched.rows.map((row) => row.evidence ?? '').join(' ');
    const masterKeys = converted.keys;
    const masterSet = new Set(masterKeys);
    const beforeKeys = [];
    const removed = [];
    const removedNames = [];
    for (const id of Array.isArray(before?.skillIDs) ? before.skillIDs : []) {
      if (removedSkillKeys.has(String(id))) {
        removedNames.push(String(current.skills?.[id]?.name ?? id));
        continue;
      }
      const key = existingKey(id) ?? String(id);
      if (!beforeKeys.includes(key)) beforeKeys.push(key);
    }
    const confirmedKeys = new Set();
    for (const rule of confirmedLinks.filter((r) => r.job === lower(entry.name))) {
      // An added link may name a skill no job is tagged with yet; it gets a card.
      let key = existingKey(rule.skill);
      if (key == null && rule.label !== 'addLinks') {
        report.problems.push(`confirmedLinks: "${rule.skill}" on ${entry.name}: no such skill`);
        continue;
      }
      if (key == null) {
        key = String(rule.skill).trim();
        skills[key] = { name: key, url: skillUrls[key]?.url ?? '', img: '', categoryIDs: [], jobIDs: [] };
        report.newSkills.push(key);
      }
      confirmedKeys.add(key);
      report.confirmedLinks.push({ job: entry.name, skill: displayName(key), reason: rule.reason ?? '' });
    }
    const kept = [];
    const unsupported = [];
    for (const key of beforeKeys) {
      if (masterSet.has(key)) continue;
      const rule = removeLinks.find((r) => r.job === lower(entry.name) && existingKey(r.skill) === key);
      if (rule) {
        removed.push(key);
        report.removedLinks.push({ job: entry.name, skill: displayName(key), reason: rule.reason ?? '' });
        continue;
      }
      kept.push(key);
      if (confirmedKeys.has(key)) continue;
      if (localSkills.has(lower(key)) || localSkills.has(lower(displayName(key)))) continue;
      if (evidenceMentions(evidence, key, skills[key])) {
        report.supportedLocalLinks += 1;
      } else {
        unsupported.push(key);
        (report.unsupportedLocalLinks[displayName(key)] ??= []).push(entry.name);
      }
    }
    for (const key of confirmedKeys) {
      if (!masterSet.has(key) && !kept.includes(key)) kept.push(key);
    }
    job.skillIDs = [...masterKeys, ...kept];
    const added = job.skillIDs.filter((key) => !beforeKeys.includes(key));

    // linkMonths: a skill used for only part of the job counts those months, not the whole job.
    const skillMonths = {};
    for (const rule of linkMonths.filter((r) => r.job === lower(entry.name))) {
      const key = existingKey(rule.skill);
      if (key == null || !job.skillIDs.includes(key)) {
        report.problems.push(`linkMonths: "${rule.skill}" is not linked to ${entry.name}`);
      } else if (!Number.isInteger(rule.months) || rule.months <= 0) {
        report.problems.push(`linkMonths: "${rule.skill}" on ${entry.name}: months must be a whole number above 0`);
      } else {
        skillMonths[key] = rule.months;
        report.linkMonths.push({ job: entry.name, skill: displayName(key), months: rule.months, reason: rule.reason ?? '' });
      }
    }
    if (Object.keys(skillMonths).length) job.skillMonths = skillMonths;
    else delete job.skillMonths;

    if (hideRepoUrls.has(lower(entry.name))) {
      set('projectGithubRepoUrl', '');
      delete job.projectGithubRepoUrl;
    } else if (!job.projectGithubRepoUrl && entry.repoUrl) set('projectGithubRepoUrl', entry.repoUrl);

    // matrix reference
    const evidenceIds = matched.rows.map((row) => row.id);
    const months = matched.inherited || !matched.rows.length
      ? null
      : matched.rows.reduce((sum, row) => sum + (rowMonths(row) ?? 0), 0);
    if (matched.rows.length > 1 && !matched.inherited) {
      // Several rows for one job (recruiting-automation = job-tracker + comms-migration): distinct months.
      const distinct = new Set(matched.rows.flatMap((row) => row.months_with_commits ?? []));
      if (distinct.size) job.matrixMonths = distinct.size;
      else if (months != null) job.matrixMonths = months;
    } else if (months != null) {
      job.matrixMonths = months;
    } else {
      delete job.matrixMonths;
    }
    if (evidenceIds.length) job.matrixEvidenceIds = evidenceIds;
    else delete job.matrixEvidenceIds;

    nextJobs.push(job);
    nextPositions.push(found ? found.position : -1);
    const summary = {
      name: entry.name,
      outlineIndex: entry.index,
      isNew: !before,
      changes,
      datesBefore,
      datesAfter: `${job.start} – ${isPresent(job.end) ? 'Present' : job.end}`,
      dateSource,
      descriptionChanged,
      descriptionBefore: before?.Description ?? '',
      descriptionAfter: description,
      skillsAdded: added.map(displayName),
      skillsRemoved: [...removed.map(displayName), ...removedNames],
      skillsKeptUnsupported: unsupported.map(displayName),
      skillCount: { before: beforeKeys.length + removedNames.length, after: job.skillIDs.length },
      matrixMonths: job.matrixMonths ?? null,
      matrixInherited: matched.inherited,
    };
    report.jobs.push(summary);
    if (!before) report.newJobs.push(entry.name);
  }

  // Jobs the master does not have stay where they are (after the master's), untouched.
  for (const { job, position } of [...unclaimed.values()].sort((a, b) => a.position - b.position)) {
    if (Array.isArray(job.skillIDs) && job.skillIDs.some((id) => removedSkillKeys.has(String(id)))) {
      job.skillIDs = withoutRemovedSkills(job.skillIDs);
      for (const name of report.removedSkills) {
        job.Description = String(job.Description ?? '').replace(new RegExp(`\\[${escapeRegex(name)}\\]`, 'gi'), name);
      }
    }
    nextJobs.push(job);
    nextPositions.push(position);
    report.flyerOnlyJobs.push(job.employer || `job #${position}`);
  }
  const keptPositions = nextPositions.filter((p) => p >= 0);
  report.orderChanged = keptPositions.some((p, i) => i > 0 && p < keptPositions[i - 1]);

  // ---- education skill links (added; removed only with a generic tag's card) -----------
  for (const entry of Object.values(education)) {
    if (Array.isArray(entry?.skillIDs) && entry.skillIDs.some((id) => removedSkillKeys.has(String(id)))) {
      entry.skillIDs = withoutRemovedSkills(entry.skillIDs);
    }
  }
  for (const rule of educationRemovals) {
    for (const degree of rule.degrees) {
      const entry = Object.values(education).find((e) => String(e?.degree ?? '').startsWith(`${degree},`));
      const key = existingKey(rule.skill);
      if (!entry || key == null) {
        report.problems.push(`removeLinks: "${rule.skill}" on degree "${degree}": no such ${entry ? 'skill' : 'degree'}`);
        continue;
      }
      const ids = Array.isArray(entry.skillIDs) ? entry.skillIDs : [];
      const keptIds = ids.filter((id) => (existingKey(id) ?? String(id)) !== key);
      if (keptIds.length === ids.length) continue;
      entry.skillIDs = keptIds;
      report.removedLinks.push({ job: `${degree} degree`, skill: displayName(key), reason: rule.reason ?? '' });
    }
  }
  for (const degree of master.education) {
    const hit = Object.entries(education).find(([, entry]) => String(entry?.degree ?? '').startsWith(`${degree.degree},`));
    if (!hit) {
      report.problems.push(`education: no entry whose degree starts with "${degree.degree}," for the master line "${degree.text}"`);
      continue;
    }
    const [eduKey, entry] = hit;
    const have = new Set((Array.isArray(entry.skillIDs) ? entry.skillIDs : []).map((id) => existingKey(id) ?? String(id)));
    degree.tags.filter(isGenericTag).forEach(noteGenericTag);
    const add = [...new Set(degree.tags.filter((tag) => !isGenericTag(tag)).map(resolveTag))].filter((key) => !have.has(key));
    if (add.length) {
      entry.skillIDs = [...(Array.isArray(entry.skillIDs) ? entry.skillIDs : []), ...add];
      report.educationLinksAdded.push({ degree: degree.degree, educationKey: eduKey, skills: add.map(displayName) });
    }
  }

  report.problems.push(...unknownJobProblems);
  for (const [key, skill] of Object.entries(skills)) {
    if (!SLUG_KEY_RE.test(key) && key !== String(skill?.name ?? '').trim()) {
      report.problems.push(`skills.json key "${key}" (named "${skill?.name}") is neither a slug nor its own name; the app would mis-read every skill key`);
    }
  }

  // ---- skill definitions: the text a card's "?" pop-up shows ------------------------------
  // A catalog written before skill_definitions existed says nothing about them; leave them be.
  if (catalog?.skill_definitions && typeof catalog.skill_definitions === 'object') {
    const wanted = new Map();
    for (const [name, text] of Object.entries(catalog.skill_definitions)) {
      const definition = String(text ?? '').replace(/\s+/g, ' ').trim();
      if (!definition) continue;
      const hit = Object.entries(skills).find(([key, skill]) => lower(key) === lower(name) || lower(skill?.name) === lower(name));
      if (hit) wanted.set(hit[0], definition);
      else report.definitions.unmatched.push(name);
    }
    for (const [key, skill] of Object.entries(skills)) {
      const before = skill?.definition;
      const after = wanted.get(key);
      if (before === after) continue;
      if (after === undefined) {
        delete skill.definition;
        report.definitions.removed.push(displayName(key));
      } else {
        skill.definition = after;
        report.definitions[before === undefined ? 'added' : 'changed'].push(displayName(key));
      }
    }
  }

  // ---- what the sync leaves alone -------------------------------------------------------
  const linked = new Set(tagKeys.keys());
  report.unlinkedTags = [...new Set(master.unlinkedTags)].filter((tag) => !linked.has(tag) && !isGenericTag(tag));
  report.catalogRowsWithoutJob = rows.filter((row) => !usedRows.has(row.id)).map((row) => row.name);

  const changed = report.jobs.some((j) => j.isNew || j.changes.length || j.descriptionChanged || j.skillsAdded.length || j.skillsRemoved.length)
    || report.newSkills.length > 0
    || report.removedSkills.length > 0
    || report.renamedSkills.length > 0
    || report.definitions.added.length > 0
    || report.definitions.changed.length > 0
    || report.definitions.removed.length > 0
    || report.educationLinksAdded.length > 0
    || report.orderChanged
    || JSON.stringify(nextJobs) !== JSON.stringify(currentJobs);

  return { data: { jobs: nextJobs, skills, education, categories }, report, changed };
}

function truncate(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * Human-readable dry-run report.
 * @param {object} report from planSync
 * @param {{ verbose?: boolean }} [options] verbose prints each job's old and new description
 * @returns {string}
 */
export function formatSyncReport(report, { verbose = false } = {}) {
  const lines = [];
  const section = (title) => lines.push('', title, '-'.repeat(title.length));

  section(`Jobs (${report.jobs.length} from the master)`);
  for (const job of report.jobs) {
    const notes = [];
    if (job.isNew) notes.push('NEW');
    for (const change of job.changes) {
      if (change.field === 'start' || change.field === 'end') continue;
      notes.push(`${change.field}: ${JSON.stringify(truncate(change.from, 40))} → ${JSON.stringify(truncate(change.to, 60))}`);
    }
    if (job.datesBefore && job.datesBefore !== job.datesAfter) {
      notes.push(`dates: ${job.datesBefore} → ${job.datesAfter} (${job.dateSource})`);
    }
    if (job.descriptionChanged) notes.push('description rewritten from the master');
    notes.push(`skills ${job.skillCount.before} → ${job.skillCount.after}`
      + (job.skillsAdded.length ? ` (+${job.skillsAdded.length})` : '')
      + (job.skillsRemoved.length ? ` (−${job.skillsRemoved.length}: ${job.skillsRemoved.join(', ')})` : ''));
    if (job.matrixMonths != null) notes.push(`matrix months ${job.matrixMonths}`);
    lines.push(`[${job.outlineIndex}] ${job.name}`);
    for (const note of notes) lines.push(`    ${note}`);
    if (job.skillsAdded.length) lines.push(`    added: ${job.skillsAdded.join(', ')}`);
    if (verbose && job.descriptionChanged) {
      lines.push(`    was: ${job.descriptionBefore}`);
      lines.push(`    now: ${job.descriptionAfter}`);
    }
  }

  if (report.flyerOnlyJobs.length) {
    section('Jobs the master does not have (left untouched)');
    lines.push(report.flyerOnlyJobs.join(', '));
  }
  if (report.orderChanged) lines.push('', 'Job order changes to follow the master.');

  section(`New skill cards (${report.newSkills.length})`);
  lines.push(report.newSkills.join(', ') || 'none');

  const aliasEntries = Object.entries(report.aliasesUsed);
  section(`Master tags mapped onto existing skills (${aliasEntries.length})`);
  lines.push(aliasEntries.map(([tag, key]) => `${tag} → ${key}`).join('; ') || 'none');

  if (report.educationLinksAdded.length) {
    section('Education skill links added');
    for (const row of report.educationLinksAdded) lines.push(`${row.degree}: ${row.skills.join(', ')}`);
  }
  if (report.removedLinks.length) {
    section('Skill links removed by a removeLinks rule');
    for (const row of report.removedLinks) lines.push(`${row.job}: ${row.skill}${row.reason ? ` — ${row.reason}` : ''}`);
  }

  if (report.genericTagsLeftAsText.length || report.removedSkills.length) {
    section('Generic tags (plain words in the text, no card)');
    lines.push(`Left as text: ${report.genericTagsLeftAsText.join(', ') || 'none'}`);
    lines.push(`Cards removed with their links: ${report.removedSkills.join(', ') || 'none'}`);
  }
  if (report.renamedSkills.length) {
    section('Skill cards renamed by a skillNames rule');
    for (const row of report.renamedSkills) lines.push(`${row.from} → ${row.to}`);
  }
  if (Object.values(report.definitions).some((names) => names.length)) {
    section('Skill definitions (shown by the "?" on a skill card)');
    for (const [what, names] of Object.entries(report.definitions)) {
      if (names.length) lines.push(`${what === 'unmatched' ? 'no such skill' : what}: ${names.join(', ')}`);
    }
  }
  if (report.linkMonths.length) {
    section('Skills counted for part of a job (linkMonths)');
    for (const row of report.linkMonths) lines.push(`${row.job}: ${row.skill} ${row.months} months${row.reason ? ` — ${row.reason}` : ''}`);
  }
  if (report.confirmedLinks.length) {
    section('Skill links confirmed in the config (kept, not judged against the catalog)');
    for (const row of report.confirmedLinks) lines.push(`${row.job}: ${row.skill}${row.reason ? ` — ${row.reason}` : ''}`);
  }

  const unsupported = Object.entries(report.unsupportedLocalLinks).sort((a, b) => b[1].length - a[1].length);
  const unsupportedCount = unsupported.reduce((sum, [, jobs]) => sum + jobs.length, 0);
  section(`resume-flyer-only skill links: ${report.supportedLocalLinks} supported by catalog evidence, ${unsupportedCount} not (all kept)`);
  for (const [skill, jobs] of unsupported) lines.push(`${skill} (${jobs.length}): ${jobs.join(', ')}`);

  if (report.dateConflicts.length) {
    section('Dates where the master and the catalog disagree (master used)');
    lines.push(...report.dateConflicts);
  }
  section('Not synced');
  lines.push(`Container and section entries (no card): ${report.skippedContainers.join('; ') || 'none'}`);
  lines.push(`Tags outside jobs and degrees (no card): ${report.unlinkedTags.join(', ') || 'none'}`);
  lines.push(`Master jobs with no catalog row: ${report.jobsWithoutCatalogRow.join(', ') || 'none'}`);
  lines.push(`Catalog rows with no master job: ${report.catalogRowsWithoutJob.join('; ') || 'none'}`);
  if (report.problems.length) {
    section('Problems');
    lines.push(...report.problems);
  }
  return lines.join('\n').replace(/^\n/, '');
}
