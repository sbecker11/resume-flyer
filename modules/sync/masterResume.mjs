/**
 * Parse the indexed master résumé's paragraphs into outline entries.
 *
 * The master marks every experience entry with a content-index tag and every skill with a
 * skill tag:
 *
 *   [2] SeniorLink (now Careforth) (06/2017 – 11/2019)        heading entry
 *   Senior Data Engineer                                       its role line
 *   3 yrs [skill:PySpark] on [skill:EMR]; …                    its description line(s)
 *   [1.1] Spexture Portfolio Projects                          section (no dates)
 *   [1.1.8] • linkage-engine (03/2026 – 07/2026) — [skill:Java 21] … (github.com/sbecker11/linkage-engine)
 *   [5.3] • AMI (06/2004 – 06/2005) — Data Architect, Project Manager: [skill:Java], …
 *
 * Pure: text in, data out. The master is never written.
 */

const INDEX_RE = /^\[(\d+(?:\.\d+)*)\]\s*(.*)$/;
const BULLET_RE = /^[•·]\s*/;
const DATED_RE =
  /^(.*?)\s*\((\d{1,2}\/\d{4})\s*[–—-]\s*(\d{1,2}\/\d{4}|[Pp]resent|[Cc]urrent)\)\s*(?:[—–]\s*(.*))?$/;
const ROLE_PREFIX_RE = /^([^[\]:]{2,80}):\s+(.+)$/;
const REPO_TAIL_RE = /\s*\((github\.com\/[^\s)]+)\)\s*$/;
const DEGREE_RE = /^(PhD|MS|BS|MA|BA|MBA),/;
export const SKILL_TAG_RE = /\[skill:([^\]]+)\]/g;

const EXPERIENCE_HEADING = 'Experience';
const EDUCATION_HEADING = 'Education';
const AFTER_EDUCATION_HEADINGS = new Set(['Licenses & certifications', 'Key skills']);

/**
 * @param {string} text
 * @returns {string[]} skill tag names in order of appearance (duplicates kept)
 */
export function skillTagsIn(text) {
  return [...String(text ?? '').matchAll(SKILL_TAG_RE)].map((m) => m[1].trim()).filter(Boolean);
}

function pad(monthYear) {
  const [month, year] = monthYear.split('/');
  return `${month.padStart(2, '0')}/${year}`;
}

function normalizeEnd(end) {
  return /^(present|current)$/i.test(end) ? 'Present' : pad(end);
}

/**
 * @typedef {{
 *   index: string, name: string, kind: 'entry'|'section',
 *   start: string, end: string, role: string, description: string,
 *   repoUrl: string, tags: string[], parentIndex: string, isContainer: boolean,
 * }} MasterEntry
 */

/**
 * @param {string[]} paragraphs paragraph texts of the master résumé
 * @returns {{
 *   entries: MasterEntry[],
 *   education: Array<{ degree: string, text: string, tags: string[] }>,
 *   unlinkedTags: string[],
 * }} `unlinkedTags` are skill tags outside experience entries and degree lines
 *    (summary, certifications): they belong to no job.
 */
export function parseMasterResume(paragraphs) {
  const lines = paragraphs.map((p) => String(p ?? '').trim()).filter(Boolean);
  /** @type {MasterEntry[]} */
  const entries = [];
  const education = [];
  const unlinkedTags = [];
  let zone = 'before';
  /** @type {MasterEntry|null} */
  let current = null;
  let roleExpected = false;

  for (const line of lines) {
    if (line === EXPERIENCE_HEADING) { zone = 'experience'; current = null; continue; }
    if (line === EDUCATION_HEADING) { zone = 'education'; current = null; continue; }
    if (AFTER_EDUCATION_HEADINGS.has(line)) { zone = 'after'; current = null; continue; }

    if (zone === 'experience') {
      const tagged = line.match(INDEX_RE);
      if (tagged) {
        const rest = tagged[2].replace(BULLET_RE, '');
        const dated = rest.match(DATED_RE);
        current = {
          index: tagged[1], name: rest, kind: 'section', start: '', end: '', role: '',
          description: '', repoUrl: '', tags: [], parentIndex: '', isContainer: false,
        };
        roleExpected = false;
        if (dated) {
          current.kind = 'entry';
          current.name = dated[1].trim();
          current.start = pad(dated[2]);
          current.end = normalizeEnd(dated[3]);
          let inline = (dated[4] ?? '').trim();
          if (inline) {
            const repo = inline.match(REPO_TAIL_RE);
            if (repo) {
              current.repoUrl = `https://${repo[1]}`;
              inline = inline.slice(0, repo.index).trim();
            }
            const withRole = inline.match(ROLE_PREFIX_RE);
            if (withRole) {
              current.role = withRole[1].trim();
              inline = withRole[2].trim();
            }
            current.description = inline;
          } else {
            roleExpected = true;
          }
        }
        entries.push(current);
        continue;
      }
      if (current && current.kind === 'entry') {
        if (roleExpected) {
          current.role = line;
          roleExpected = false;
        } else {
          current.description = current.description ? `${current.description} ${line}` : line;
        }
        continue;
      }
      unlinkedTags.push(...skillTagsIn(line));
      continue;
    }

    if (zone === 'education') {
      const degree = line.match(DEGREE_RE);
      if (degree) education.push({ degree: degree[1], text: line, tags: skillTagsIn(line) });
      else unlinkedTags.push(...skillTagsIn(line));
      continue;
    }

    unlinkedTags.push(...skillTagsIn(line));
  }

  const byIndex = new Map(entries.map((e) => [e.index, e]));
  for (const entry of entries) {
    entry.tags = skillTagsIn(entry.description);
    const parts = entry.index.split('.');
    for (let depth = parts.length - 1; depth >= 1; depth--) {
      const parent = byIndex.get(parts.slice(0, depth).join('.'));
      if (parent) {
        if (!entry.parentIndex) entry.parentIndex = parent.index;
        parent.isContainer = true;
      }
    }
  }
  return { entries, education, unlinkedTags };
}
