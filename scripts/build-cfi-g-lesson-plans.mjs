#!/usr/bin/env node
/**
 * Parse approved CFI-G lesson markdown into content/cfi-g-lessons/*.json
 * Usage: node scripts/build-cfi-g-lesson-plans.mjs [source-dir]
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'content', 'cfi-g-lessons');
const DEFAULT_SRC = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ROOT, 'content', 'cfi-g-lessons', 'source');

const AREA_META = {
  VII: { roman: 'VII', title: 'Launches and Landings', order: 7 },
  VIII: { roman: 'VIII', title: 'Fundamentals of Flight', order: 8 },
  IX: { roman: 'IX', title: 'Performance Airspeeds', order: 9 },
  X: { roman: 'X', title: 'Soaring Techniques', order: 10 },
  XI: { roman: 'XI', title: 'Performance Maneuvers', order: 11 },
  XII: { roman: 'XII', title: 'Slow Flight, Stalls, and Spins', order: 12 }
};

const SECTION_KEYS = [
  ['1. Objective and completion standard', 'objective_and_completion_standard'],
  ['2. Setup and safety', 'setup_and_safety'],
  ['3. Teaching sequence', 'teaching_sequence'],
  ['4. Common errors', 'common_errors'],
  ['5. Teaching aid and understanding check', 'teaching_aid_and_understanding_check'],
  ['6. References', 'references']
];

const VERIFICATION_NOTES = [
  'Club-specific weak-link ring color/rating for FLF 2-33 — regulation band verified (§91.309); specific club hardware not in GFM.',
  '2-33 steep-turn entry speed — not printed in GFM; lessons flag verify/club technique.',
  'Minimum aero-tow speed — not a GFM limitation; normal band 60–70 mph only.',
  'Exact local rope-break decision heights — GFH planning numbers cited as teaching aids; field SOP rules.',
  'Published L/D: GFM states 23:1; FLF digitized polar peaks ≈22.2 dual at 54 mph — both noted.',
  'AIH page cites use Chapter 7 (Planning Instructional Activity / Lesson Plans ~7-7) from current FAA-H-8083-9 chapter PDF; full handbook pagination may vary by printing.',
  'GFH page numbers use FAA-H-8083-13B TOC section numbers (e.g., ~7-14 slack line); confirm against the edition on your shelf.',
  'Commercial study guide tolerance card lists normal approach ±5 kt and stop within 100 ft — that matches commercial PTS; private approach is +10/−5 kt and stop within 200 ft. Lessons teach both.',
  'Self-launch numeric procedures — no 2-33 engine data (N/A); require the specific motorglider GFM when those tasks are flown.',
  'Downwind “do not attempt above X wind” — PTS asks for instructional knowledge of a windspeed limit; no universal FAA number—use GFM/field rule or teach risk factors.'
];

function slugify(title) {
  return String(title)
    .toLowerCase()
    .replace(/[—–]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parsePtsFooter(text) {
  const m = text.match(/\*PTS task:\s*([^*]+)\*/i);
  return m ? m[1].trim() : '';
}

function parseAreaTask(ptsTask) {
  const m = ptsTask.match(/Area\s+([IVX]+)\s+Task\s+([A-Z])/i);
  if (!m) return { area: '', task: '' };
  return { area: m[1].toUpperCase(), task: m[2].toUpperCase() };
}

function splitLessons(md) {
  const parts = md.split(/\n(?=## )/);
  const lessons = [];
  for (const part of parts) {
    if (!part.startsWith('## ')) continue;
    if (part.startsWith('## Lessons in this file')) continue;
    lessons.push(part.trim());
  }
  return lessons;
}

function extractBetween(block, startRe, endRe) {
  const start = block.search(startRe);
  if (start < 0) return '';
  const after = block.slice(start);
  const endMatch = after.search(endRe);
  const chunk = endMatch < 0 ? after : after.slice(0, endMatch);
  return chunk.replace(startRe, '').trim();
}

function parseCommonErrorsTable(sectionBody) {
  const lines = sectionBody.split('\n').map((l) => l.trim()).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    if (/^\|\s*-+/.test(line) || /Cue you notice/i.test(line)) continue;
    const cells = line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 3) continue;
    rows.push({
      cue: cells[0],
      cause: cells[1],
      correction: cells[2]
    });
  }
  return rows;
}

function parseTeachingAid(sectionBody) {
  const aidMatch = sectionBody.match(/\*\*Aid:\*\*\s*([\s\S]*?)(?=\n\*\*Check:\*\*|$)/i);
  const checkMatch = sectionBody.match(/\*\*Check:\*\*\s*([\s\S]*?)$/i);
  return {
    teaching_aid: aidMatch ? aidMatch[1].trim() : sectionBody.trim(),
    understanding_check: checkMatch ? checkMatch[1].trim() : ''
  };
}

function parseReferences(sectionBody) {
  return sectionBody
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.replace(/^- /, '').trim());
}

function parseLesson(block) {
  const titleMatch = block.match(/^##\s+(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : 'Untitled';
  const affirmationMatch = block.match(
    />\s*\*\*Instructor affirmation:\*\*\s*([\s\S]*?)(?=\n\n|\n\*\*Student objective)/i
  );
  const objectiveMatch = block.match(/\*\*Student objective:\*\*\s*([\s\S]*?)(?=\n###|\n---)/i);
  const ptsTask = parsePtsFooter(block);
  const { area, task } = parseAreaTask(ptsTask);
  const areaMeta = AREA_META[area] || { roman: area, title: '', order: 99 };

  const sections = {};
  for (let i = 0; i < SECTION_KEYS.length; i++) {
    const [heading] = SECTION_KEYS[i];
    const nextHeading = i + 1 < SECTION_KEYS.length ? SECTION_KEYS[i + 1][0] : null;
    const startRe = new RegExp(`###\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n`);
    const endRe = nextHeading
      ? new RegExp(`\\n###\\s+${nextHeading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
      : /\n---\s*\n\*PTS task:/;
    const body = extractBetween(block, startRe, endRe);
    sections[SECTION_KEYS[i][1]] = { heading, body };
  }

  const commonErrors = parseCommonErrorsTable(sections.common_errors?.body || '');
  const { teaching_aid, understanding_check } = parseTeachingAid(
    sections.teaching_aid_and_understanding_check?.body || ''
  );
  const references = parseReferences(sections.references?.body || '');

  const id = `${area.toLowerCase()}-${task.toLowerCase()}-${slugify(title)}`;

  return {
    id,
    area: areaMeta.roman,
    area_order: areaMeta.order,
    area_title: areaMeta.title,
    task,
    pts_task: ptsTask,
    title,
    instructor_affirmation: affirmationMatch ? affirmationMatch[1].replace(/\n>\s*/g, ' ').trim() : '',
    student_objective: objectiveMatch ? objectiveMatch[1].trim() : '',
    objective_and_completion_standard: sections.objective_and_completion_standard?.body || '',
    setup_and_safety: sections.setup_and_safety?.body || '',
    teaching_sequence: sections.teaching_sequence?.body || '',
    common_errors: commonErrors,
    teaching_aid,
    understanding_check,
    references
  };
}

function parseAreaIntro(md) {
  const beforeLessons = md.split(/\n## Lessons in this file/)[0] || '';
  const lines = beforeLessons
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('# '));
  return lines.join('\n');
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const names = (await readdir(DEFAULT_SRC)).filter((n) => n.endsWith('.md')).sort();
  const lessons = [];
  const areas = [];

  for (const name of names) {
    const md = await readFile(path.join(DEFAULT_SRC, name), 'utf8');
    const areaMatch = md.match(/Area\s+([IVX]+):\s*(.+)$/m);
    const roman = areaMatch ? areaMatch[1] : '';
    const areaTitle = areaMatch ? areaMatch[2].trim() : '';
    const intro = parseAreaIntro(md);
    const parsed = splitLessons(md).map(parseLesson);
    for (const lesson of parsed) {
      if (!lesson.area && roman) {
        lesson.area = roman;
        lesson.area_title = AREA_META[roman]?.title || areaTitle;
        lesson.area_order = AREA_META[roman]?.order || 99;
      }
      lessons.push(lesson);
    }
    areas.push({
      area: roman,
      area_title: AREA_META[roman]?.title || areaTitle,
      area_order: AREA_META[roman]?.order || 99,
      intro,
      lesson_ids: parsed.map((l) => l.id)
    });
  }

  lessons.sort((a, b) => {
    if (a.area_order !== b.area_order) return a.area_order - b.area_order;
    return a.task.localeCompare(b.task);
  });
  areas.sort((a, b) => a.area_order - b.area_order);

  const index = {
    source_pts: 'FAA-S-8081-8C',
    source_pts_title: 'Flight Instructor Practical Test Standards for Glider Category',
    source_pts_date: 'November 2023 (effective May 31, 2024)',
    area_iv_note:
      'The DPE selects at least one maneuver from Areas VII–XII and asks the applicant to present a preflight lesson as taught to a student. Previously developed lesson plans may be used; no required template (FAA-S-8081-8C Area IV Task A).',
    verification_notes: VERIFICATION_NOTES,
    areas: areas.map(({ area, area_title, area_order, lesson_ids }) => ({
      area,
      area_title,
      area_order,
      lesson_ids
    })),
    lessons: lessons.map((l) => ({
      id: l.id,
      area: l.area,
      area_title: l.area_title,
      area_order: l.area_order,
      task: l.task,
      pts_task: l.pts_task,
      title: l.title
    })),
    count: lessons.length
  };

  await writeFile(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  for (const lesson of lessons) {
    await writeFile(path.join(OUT_DIR, `${lesson.id}.json`), JSON.stringify(lesson, null, 2) + '\n');
  }

  // Keep area intros available for optional UI notes
  await writeFile(
    path.join(OUT_DIR, 'area-intros.json'),
    JSON.stringify(
      Object.fromEntries(areas.map((a) => [a.area, a.intro])),
      null,
      2
    ) + '\n'
  );

  console.log(`Wrote ${lessons.length} lessons + index to ${OUT_DIR}`);
  if (lessons.length !== 32) {
    console.warn(`Expected 32 lessons, got ${lessons.length}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
