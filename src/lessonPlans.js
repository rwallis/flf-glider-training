import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LESSON_SECTION_ORDER, toRestructuredLesson } from './lessonPlanFormat.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LESSONS_DIR = path.join(__dirname, '..', 'content', 'cfi-g-lessons');

let indexCache = null;
const lessonCache = new Map();

export async function loadLessonPlanIndex({ force = false } = {}) {
  if (indexCache && !force) return indexCache;
  const raw = await readFile(path.join(LESSONS_DIR, 'index.json'), 'utf8');
  indexCache = JSON.parse(raw);
  return indexCache;
}

export function isInstructorOnlyLesson(lesson) {
  if (!lesson) return false;
  if (lesson.instructor_only === true) return true;
  return String(lesson.area || '').toUpperCase() === 'XIII';
}

/** Lesson ids that must stay hidden from non-instructors. */
export function instructorOnlyLessonIdSet(index) {
  const ids = new Set();
  for (const lesson of index?.lessons || []) {
    if (isInstructorOnlyLesson(lesson)) ids.add(lesson.id);
  }
  return ids;
}

/**
 * Filter a lesson catalog/index payload for the viewer.
 * Instructors/admins see everything; students never see instructor-only lessons,
 * including in area lists and counts.
 */
export function filterLessonCatalogForViewer(payload, { isInstructor = false } = {}) {
  if (!payload) return payload;
  if (isInstructor) {
    return {
      ...payload,
      count: (payload.lessons || []).length
    };
  }
  const lessons = (payload.lessons || []).filter((lesson) => !isInstructorOnlyLesson(lesson));
  const allowed = new Set(lessons.map((lesson) => lesson.id));
  const areas = (payload.areas || [])
    .map((area) => ({
      ...area,
      lesson_ids: (area.lesson_ids || []).filter((id) => allowed.has(id))
    }))
    .filter((area) => (area.lesson_ids || []).length > 0);
  return {
    ...payload,
    areas,
    lessons,
    count: lessons.length
  };
}

export async function listLessonPlanSummaries({ force = false } = {}) {
  const index = await loadLessonPlanIndex({ force });
  return {
    title: index.title || 'CFI-G Maneuver Lesson Plans',
    description:
      index.description ||
      'Maneuver lesson plans for teaching a learner — Areas VII–XII, plus Instructor Lessons.',
    source_pts: index.source_pts,
    source_pts_title: index.source_pts_title,
    source_pts_date: index.source_pts_date,
    verification_notes: index.verification_notes || [],
    areas: index.areas || [],
    lessons: index.lessons || [],
    count: index.count ?? (index.lessons || []).length,
    section_order:
      index.section_order || LESSON_SECTION_ORDER.map((s) => ({ number: s.number, title: s.title }))
  };
}

export async function getLessonPlan(id, { force = false } = {}) {
  const key = String(id || '').trim();
  if (!key || key.includes('/') || key.includes('\\') || key.includes('..')) {
    return null;
  }
  if (!force && lessonCache.has(key)) return lessonCache.get(key);

  try {
    const raw = await readFile(path.join(LESSONS_DIR, `${key}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed?.id) return null;
    // Lessons still stored in the earlier six-section layout are mapped on read,
    // so content from an older build renders in the current section order.
    const lesson = toRestructuredLesson(parsed);
    if (parsed.instructor_only === true || lesson.area === 'XIII') {
      lesson.instructor_only = true;
    }
    lessonCache.set(key, lesson);
    return lesson;
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
}

/** Test helper: list raw JSON files present under content/cfi-g-lessons. */
export async function listLessonPlanFiles() {
  const names = await readdir(LESSONS_DIR);
  return names.filter((n) => n.endsWith('.json')).sort();
}
