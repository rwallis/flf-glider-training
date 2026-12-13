#!/usr/bin/env node
/**
 * Parse CFI-G lesson markdown into content/cfi-g-lessons/*.json
 *
 * Sources in the eleven-section layout (Affirmation … Notes Log) are parsed
 * directly. Sources still in the earlier six-section layout are parsed and then
 * mapped onto the eleven sections with src/lessonPlanFormat.js.
 *
 * Usage: node scripts/build-cfi-g-lesson-plans.mjs [source-dir]
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LESSON_SECTION_ORDER,
  NOTES_LOG_TEXT,
  cleanObjectiveText,
  isRestructuredLesson,
  toRestructuredLesson
} from '../src/lessonPlanFormat.js';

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
  XII: { roman: 'XII', title: 'Slow Flight, Stalls, and Spins', order: 12 },
  XIII: { roman: 'XIII', title: 'Instructor Lessons', order: 13 }
};

const LEGACY_SECTION_KEYS = [
  ['1. Objective and completion standard', 'objective_and_completion_standard'],
  ['2. Setup and safety', 'setup_and_safety'],
  ['3. Teaching sequence', 'teaching_sequence'],
  ['4. Common errors', 'common_errors'],
  ['5. Teaching aid and understanding check', 'teaching_aid_and_understanding_check'],
  ['6. References', 'references']
];

export const INDEX_DESCRIPTION =
  'Maneuver lesson plans for teaching a learner — Areas VII–XII, plus Instructor Lessons (Area XIII, instructors only). Each lesson follows the same sections: Affirmation, Objective, Schedule, Equipment Setup and Safety, Instructor Actions, Learner Actions (Instructor Practice Actions for Area XIII), Completion Standards, Common Errors, Teaching Aid and Understanding Check, References, and Notes Log.';

/** Local teaching notes — numbers/hardware to verify against ship GFM / field SOP. */
const VERIFICATION_NOTES = [
  'Club-specific weak-link ring color/rating for FLF 2-33 — regulation band verified (§91.309); specific club hardware not in GFM.',
  '2-33 steep-turn entry speed — not printed in GFM; confirm club technique before teaching.',
  'Minimum aero-tow speed — not a GFM limitation; normal band 60–70 mph only.',
  'Exact local rope-break decision heights — GFH planning numbers are teaching aids; follow field SOP.',
  'Published L/D: GFM states 23:1; FLF digitized polar peaks ≈22.2 dual at 54 mph — both noted in lessons.',
  'AIH page cites use Chapter 7 (Planning Instructional Activity / Lesson Plans ~7-7); full handbook pagination may vary by printing.',
  'GFH page numbers use FAA-H-8083-13B TOC section numbers (e.g., ~7-14 slack line); confirm against the edition on your shelf.',
  'Approach stop-distance and airspeed tolerances differ for private (+10/−5 kt, 200 ft) vs commercial (±5 kt, 100 ft). Lessons teach both.',
  'Downwind landings — no universal FAA “do not attempt above X wind” number; use GFM/field rule or teach the risk factors.'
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

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Lessons without a PTS task letter (ground lessons added to an area) declare
 * their identity in the footer:
 *   *Ground lesson: Area VII, Assembly*
 *   *Lesson id: vii-assembly*
 *   *Display code: AS*
 * The id is explicit so it stays stable if the title changes.
 */
function parseGroundFooter(text) {
  const areaMatch = text.match(/\*Ground lesson:\s*Area\s+([IVX]+)\s*,/i);
  if (!areaMatch) return null;
  const idMatch = text.match(/\*Lesson id:\s*([a-z0-9][a-z0-9_-]{0,120})\s*\*/i);
  const codeMatch = text.match(/\*Display code:\s*([A-Z0-9]{1,4})\s*\*/i);
  if (!idMatch || !codeMatch) throw new Error('Ground lesson footer needs a lesson id and a display code');
  const instructorOnly = /\*Instructor only:\s*yes\s*\*/i.test(text);
  return {
    area: areaMatch[1].toUpperCase(),
    id: idMatch[1],
    code: codeMatch[1].toUpperCase(),
    instructorOnly
  };
}

function lessonHeader(block) {
  const titleMatch = block.match(/^##\s+(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : 'Untitled';
  const affirmationMatch = block.match(
    />\s*\*\*Affirmation:\*\*\s*([\s\S]*?)(?=\n\n|\n\*\*(?:Student|Learner|Instructor) objective)/i
  );
  const objectiveMatch = block.match(
    /\*\*(?:Student|Learner|Instructor) objective:\*\*\s*([\s\S]*?)(?=\n###|\n---)/i
  );
  const ptsTask = parsePtsFooter(block);
  const ground = ptsTask ? null : parseGroundFooter(block);
  const { area, task } = ground ? { area: ground.area, task: ground.code } : parseAreaTask(ptsTask);
  const areaMeta = AREA_META[area] || { roman: area, title: '', order: 99 };
  const instructorOnly = Boolean(ground?.instructorOnly) || area === 'XIII';
  return {
    title,
    affirmation: affirmationMatch ? affirmationMatch[1].replace(/\n>\s*/g, ' ').trim() : '',
    studentObjective: objectiveMatch ? objectiveMatch[1].trim() : '',
    ptsTask: ground
      ? `Area ${ground.area}${instructorOnly ? ' instructor' : ' ground'} lesson`
      : ptsTask,
    area,
    task,
    areaMeta,
    displayCode: ground ? ground.code : '',
    instructorOnly,
    id: ground ? ground.id : `${area.toLowerCase()}-${task.toLowerCase()}-${slugify(title)}`
  };
}

function sectionBodies(block, keys, lastEndRe) {
  const sections = {};
  for (let i = 0; i < keys.length; i++) {
    const [heading, key] = keys[i];
    const nextHeading = i + 1 < keys.length ? keys[i + 1][0] : null;
    const startRe = new RegExp(`###\\s+${escapeRe(heading)}\\s*\\n`);
    const endRe = nextHeading ? new RegExp(`\\n###\\s+${escapeRe(nextHeading)}`) : lastEndRe;
    sections[key] = extractBetween(block, startRe, endRe);
  }
  return sections;
}

export function parseSchedule(body) {
  const items = [];
  for (const line of String(body || '').split('\n')) {
    const m = line.trim().match(/^-\s+(.+?)\s+(\d+)\s+minutes?(?:\s+—\s+(.*))?$/);
    if (!m) continue;
    const item = { item: m[1].trim(), minutes: Number(m[2]) };
    if (m[3]) item.detail = m[3].trim();
    items.push(item);
  }
  const totalMatch = String(body || '').match(/\*\*Total:\*\*\s*(\d+)\s*minutes(?:\s*\(flight lesson\s*(\d+)\s*minutes\))?/);
  const sum = items.reduce((acc, it) => acc + it.minutes, 0);
  return {
    items,
    total_minutes: totalMatch ? Number(totalMatch[1]) : sum,
    flight_minutes: totalMatch && totalMatch[2] ? Number(totalMatch[2]) : null
  };
}

function parseLegacyLesson(block) {
  const head = lessonHeader(block);
  const sections = sectionBodies(
    block,
    LEGACY_SECTION_KEYS,
    /\n---\s*\n\*PTS task:/
  );
  const commonErrors = parseCommonErrorsTable(sections.common_errors || '');
  const { teaching_aid, understanding_check } = parseTeachingAid(
    sections.teaching_aid_and_understanding_check || ''
  );
  const references = parseReferences(sections.references || '');

  return toRestructuredLesson({
    id: head.id,
    area: head.areaMeta.roman,
    area_order: head.areaMeta.order,
    area_title: head.areaMeta.title,
    task: head.task,
    pts_task: head.ptsTask,
    title: head.title,
    instructor_affirmation: head.affirmation,
    student_objective: head.studentObjective,
    objective_and_completion_standard: sections.objective_and_completion_standard || '',
    setup_and_safety: sections.setup_and_safety || '',
    teaching_sequence: sections.teaching_sequence || '',
    common_errors: commonErrors,
    teaching_aid,
    understanding_check,
    references
  });
}

function parseStructuredLesson(block) {
  const head = lessonHeader(block);
  const keys = LESSON_SECTION_ORDER.map((s) => {
    // Instructor-only FOI lessons use the same slot with an instructor practice title.
    if (s.key === 'student_actions' && head.instructorOnly) {
      return ['6. Instructor Practice Actions', s.key];
    }
    return [`${s.number}. ${s.title}`, s.key];
  });
  // Also accept legacy "Student Actions" / "Learner Actions" headings if retitled.
  const sections = sectionBodies(block, keys, /\n---\s*\n\*(?:PTS task|Ground lesson):/);
  if (!sections.student_actions) {
    const fallbackHeadings = LESSON_SECTION_ORDER.map((s) => {
      if (s.key !== 'student_actions') return [`${s.number}. ${s.title}`, s.key];
      return head.instructorOnly
        ? ['6. Instructor Practice Actions', s.key]
        : ['6. Student Actions', s.key];
    });
    const fallback = sectionBodies(block, fallbackHeadings, /\n---\s*\n\*(?:PTS task|Ground lesson):/);
    if (fallback.student_actions) sections.student_actions = fallback.student_actions;
  }
  if (!sections.student_actions && !head.instructorOnly) {
    const learnerFallback = sectionBodies(
      block,
      LESSON_SECTION_ORDER.map((s) =>
        s.key === 'student_actions' ? ['6. Learner Actions', s.key] : [`${s.number}. ${s.title}`, s.key]
      ),
      /\n---\s*\n\*(?:PTS task|Ground lesson):/
    );
    if (learnerFallback.student_actions) sections.student_actions = learnerFallback.student_actions;
  }
  for (const [heading, key] of keys) {
    if (!sections[key] && key !== 'notes_log') {
      throw new Error(`${head.title}: missing section "${heading}"`);
    }
  }
  const schedule = parseSchedule(sections.schedule);
  if (!schedule.items.length) throw new Error(`${head.title}: schedule has no timed items`);
  const sum = schedule.items.reduce((acc, it) => acc + it.minutes, 0);
  if (sum !== schedule.total_minutes) {
    throw new Error(`${head.title}: schedule total ${schedule.total_minutes} != sum ${sum}`);
  }
  const flight = schedule.items.find((it) => /^Flight Lesson$/i.test(it.item));
  if (!flight) throw new Error(`${head.title}: schedule is missing "Flight Lesson"`);
  if (!/^Postflight discussion$/i.test(schedule.items[schedule.items.length - 1].item)) {
    throw new Error(`${head.title}: schedule must end with "Postflight discussion"`);
  }
  const { teaching_aid, understanding_check } = parseTeachingAid(
    sections.teaching_aid_and_understanding_check || ''
  );
  const setup = sections.equipment_setup_safety || '';
  const setupMatch = setup.match(/\*\*Setup and safety:\*\*\s*([\s\S]*)$/);

  return {
    id: head.id,
    area: head.areaMeta.roman,
    area_order: head.areaMeta.order,
    area_title: head.areaMeta.title,
    task: head.task,
    ...(head.displayCode ? { display_code: head.displayCode } : {}),
    ...(head.instructorOnly ? { instructor_only: true } : {}),
    pts_task: head.ptsTask,
    title: head.title,
    // Legacy fields kept for older consumers and search.
    instructor_affirmation: sections.affirmation || head.affirmation,
    student_objective: head.studentObjective,
    setup_and_safety: setupMatch ? setupMatch[1].trim() : setup,
    teaching_sequence: sections.instructor_actions || '',
    common_errors: parseCommonErrorsTable(sections.common_errors || ''),
    teaching_aid,
    understanding_check,
    references: parseReferences(sections.references || ''),
    schedule_version: 2,
    section_order: LESSON_SECTION_ORDER.map((s) => s.key),
    affirmation: sections.affirmation || head.affirmation,
    objective: cleanObjectiveText(sections.objective || ''),
    schedule: schedule.items,
    schedule_total_minutes: schedule.total_minutes,
    planned_flight_minutes: schedule.flight_minutes ?? flight.minutes,
    equipment_setup_safety: setup,
    instructor_actions: sections.instructor_actions || '',
    student_actions: sections.student_actions || '',
    student_actions_title: head.instructorOnly ? 'Instructor Practice Actions' : 'Learner Actions',
    completion_standards: sections.completion_standards || '',
    notes_log:
      sections.notes_log ||
      (head.instructorOnly
        ? 'Record what you practiced, what went well, and what to reinforce next time. Entries are saved per instructor and per lesson with the lesson progress notes below.'
        : NOTES_LOG_TEXT)
  };
}

export function parseLesson(block) {
  if (/^###\s+1\.\s+Affirmation\s*$/m.test(block)) return parseStructuredLesson(block);
  return parseLegacyLesson(block);
}

function parseAreaIntro(md) {
  const beforeLessons = md.split(/\n## Lessons in this file/)[0] || '';
  const lines = beforeLessons
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('# '));
  return lines.join('\n');
}

/** JSON with legacy objective text preserved when the previous file had it. */
function lessonJson(lesson, previous) {
  const out = { ...lesson };
  if (previous?.objective_and_completion_standard && !out.objective_and_completion_standard) {
    out.objective_and_completion_standard = previous.objective_and_completion_standard;
  }
  // Stable key order: identity, legacy fields, new sections.
  const order = [
    'id',
    'area',
    'area_order',
    'area_title',
    'task',
    'display_code',
    'instructor_only',
    'pts_task',
    'title',
    'instructor_affirmation',
    'student_objective',
    'objective_and_completion_standard',
    'setup_and_safety',
    'teaching_sequence',
    'common_errors',
    'teaching_aid',
    'understanding_check',
    'references',
    'schedule_version',
    'section_order',
    'affirmation',
    'objective',
    'schedule',
    'schedule_total_minutes',
    'planned_flight_minutes',
    'equipment_setup_safety',
    'instructor_actions',
    'student_actions',
    'student_actions_title',
    'completion_standards',
    'notes_log'
  ];
  const sorted = {};
  for (const key of order) if (out[key] !== undefined) sorted[key] = out[key];
  for (const key of Object.keys(out)) if (!(key in sorted)) sorted[key] = out[key];
  return sorted;
}

async function readPrevious(id) {
  try {
    return JSON.parse(await readFile(path.join(OUT_DIR, `${id}.json`), 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const names = (await readdir(DEFAULT_SRC))
    .filter((n) => n.endsWith('.md') && !n.startsWith('_') && !n.startsWith('.'))
    .sort();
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
    title: 'CFI-G Maneuver Lesson Plans',
    description: INDEX_DESCRIPTION,
    source_pts: 'FAA-S-8081-8C',
    source_pts_title: 'Flight Instructor Practical Test Standards for Glider Category',
    source_pts_date: 'November 2023 (effective May 31, 2024)',
    verification_notes: VERIFICATION_NOTES,
    section_order: LESSON_SECTION_ORDER.map((s) => ({ number: s.number, title: s.title })),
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
      ...(l.display_code ? { display_code: l.display_code } : {}),
      ...(l.instructor_only ? { instructor_only: true } : {}),
      pts_task: l.pts_task,
      title: l.title
    })),
    count: lessons.length
  };

  await writeFile(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  for (const lesson of lessons) {
    if (!isRestructuredLesson(lesson)) throw new Error(`${lesson.id} was not restructured`);
    const previous = await readPrevious(lesson.id);
    await writeFile(
      path.join(OUT_DIR, `${lesson.id}.json`),
      JSON.stringify(lessonJson(lesson, previous), null, 2) + '\n'
    );
  }

  await writeFile(
    path.join(OUT_DIR, 'area-intros.json'),
    JSON.stringify(
      Object.fromEntries(areas.map((a) => [a.area, a.intro])),
      null,
      2
    ) + '\n'
  );

  console.log(`Wrote ${lessons.length} lessons + index to ${OUT_DIR}`);
  if (lessons.length !== 63) {
    console.warn(`Expected 63 lessons, got ${lessons.length}`);
    process.exitCode = 1;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
