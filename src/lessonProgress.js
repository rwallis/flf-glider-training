/** Named aging threshold for Done lessons (instructors get a visual flag). */
export const LESSON_DONE_AGING_DAYS = 90;

export const LESSON_STATUSES = Object.freeze(['not_started', 'in_progress', 'done']);

export const LESSON_STATUS_LABELS = Object.freeze({
  not_started: 'Not started',
  in_progress: 'In progress',
  done: 'Done'
});

export function normalizeLessonStatus(raw) {
  const value = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (value === 'not_checked' || value === 'notstarted' || value === '') return 'not_started';
  if (value === 'inprogress') return 'in_progress';
  if (value === 'complete' || value === 'completed' || value === 'studied') return 'done';
  if (LESSON_STATUSES.includes(value)) return value;
  return null;
}

export function isValidUserKey(userKey) {
  return /^[a-zA-Z0-9:._@+-]{1,128}$/.test(String(userKey || '').trim());
}

export function isValidLessonId(lessonId) {
  const id = String(lessonId || '').trim();
  if (!id || id.includes('/') || id.includes('\\') || id.includes('..')) return false;
  return /^[a-z0-9][a-z0-9_-]{0,120}$/i.test(id);
}

/**
 * Age of a Done lesson in whole days (floor). Null when not done or no completed_at.
 */
export function lessonDoneAgeDays(progress, now = new Date()) {
  if (!progress || progress.status !== 'done' || !progress.completed_at) return null;
  const completed = new Date(progress.completed_at);
  if (Number.isNaN(completed.getTime())) return null;
  const ms = (now instanceof Date ? now : new Date(now)).getTime() - completed.getTime();
  if (ms < 0) return 0;
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

export function isLessonDoneAged(progress, { now = new Date(), thresholdDays = LESSON_DONE_AGING_DAYS } = {}) {
  const age = lessonDoneAgeDays(progress, now);
  return age != null && age >= thresholdDays;
}

/** Human aging label, e.g. "Done 4 months ago". */
export function formatLessonDoneAging(progress, { now = new Date() } = {}) {
  if (!progress || progress.status !== 'done' || !progress.completed_at) return null;
  const ageDays = lessonDoneAgeDays(progress, now);
  if (ageDays == null) return null;
  if (ageDays < 1) return 'Done today';
  if (ageDays === 1) return 'Done 1 day ago';
  if (ageDays < 30) return `Done ${ageDays} days ago`;
  const months = Math.floor(ageDays / 30);
  if (months < 12) return months === 1 ? 'Done 1 month ago' : `Done ${months} months ago`;
  const years = Math.floor(ageDays / 365);
  if (years < 2) return years === 1 ? 'Done 1 year ago' : `Done ${years} years ago`;
  return `Done ${years} years ago`;
}

/**
 * Filter notes for a viewer. Unshared instructor notes must never reach students.
 */
export function filterLessonNotesForViewer(notes, { isInstructor = false } = {}) {
  const rows = Array.isArray(notes) ? notes : [];
  if (isInstructor) return rows.map((n) => ({ ...n }));
  return rows
    .filter((n) => {
      const role = String(n.author_role || '').toLowerCase();
      if (role === 'student') return true;
      return Boolean(n.shared_with_student);
    })
    .map((n) => ({ ...n }));
}

export function defaultLessonProgress(userKey, lessonId) {
  return {
    id: null,
    user_key: userKey,
    lesson_id: lessonId,
    status: 'not_started',
    completed_at: null,
    updated_by: '',
    updated_by_name: '',
    updated_at: null
  };
}

export function decorateLessonProgress(row, { now = new Date() } = {}) {
  const base = row
    ? {
        id: row.id ?? null,
        user_key: row.user_key,
        lesson_id: row.lesson_id,
        status: normalizeLessonStatus(row.status) || 'not_started',
        completed_at: row.completed_at || null,
        updated_by: row.updated_by || '',
        updated_by_name: row.updated_by_name || '',
        updated_at: row.updated_at || null
      }
    : null;
  if (!base) return null;
  const ageDays = lessonDoneAgeDays(base, now);
  return {
    ...base,
    aged: isLessonDoneAged(base, { now }),
    age_days: ageDays,
    done_label: formatLessonDoneAging(base, { now })
  };
}

/**
 * Count done lessons per PTS area for instructor progress chips.
 * @param {Array<{ area?: string, id?: string }>} lessons
 * @param {Map<string, { status: string }>|Record<string, { status: string }>} progressByLesson
 */
export function areaProgressCounts(lessons, progressByLesson) {
  const get =
    progressByLesson instanceof Map
      ? (id) => progressByLesson.get(id)
      : (id) => progressByLesson?.[id];
  const byArea = new Map();
  for (const lesson of lessons || []) {
    const area = String(lesson.area || '').trim() || '?';
    if (!byArea.has(area)) {
      byArea.set(area, {
        area,
        area_order: Number(lesson.area_order) || 99,
        done: 0,
        in_progress: 0,
        total: 0
      });
    }
    const row = byArea.get(area);
    if (Number.isFinite(Number(lesson.area_order))) {
      row.area_order = Math.min(row.area_order, Number(lesson.area_order));
    }
    row.total += 1;
    const status = normalizeLessonStatus(get(lesson.id)?.status) || 'not_started';
    if (status === 'done') row.done += 1;
    else if (status === 'in_progress') row.in_progress += 1;
  }
  return [...byArea.values()].sort((a, b) => (a.area_order || 99) - (b.area_order || 99));
}

export function nextCompletedAt({ previousStatus, nextStatus, previousCompletedAt, now = new Date() }) {
  if (nextStatus === 'done') {
    return (now instanceof Date ? now : new Date(now)).toISOString();
  }
  // Reopen: retain last completed_at on the record for history/context.
  if (previousStatus === 'done' && nextStatus !== 'done') {
    return previousCompletedAt || null;
  }
  return previousCompletedAt || null;
}
