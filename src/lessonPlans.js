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

export async function listLessonPlanSummaries({ force = false } = {}) {
  const index = await loadLessonPlanIndex({ force });
  return {
    title: index.title || 'CFI-G Maneuver Lesson Plans',
    description:
      index.description ||
      'Maneuver lesson plans for teaching a student — Areas VII–XII.',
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
