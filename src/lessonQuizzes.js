import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLessonPlanIndex } from './lessonPlans.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const QUIZ_DIR = path.join(__dirname, '..', 'content', 'lesson-quizzes');

export const LESSON_QUIZ_TRACK_ID = 'lessons';

export function lessonQuizTopicId(lessonId) {
  return `lesson_${String(lessonId || '').trim()}`;
}

export function lessonIdFromTopic(topicId) {
  const id = String(topicId || '');
  return id.startsWith('lesson_') ? id.slice('lesson_'.length) : '';
}

function placeChoices(choices, answer, n) {
  const rest = choices.filter((choice) => choice !== answer);
  const slot = n % 3;
  const out = rest.slice();
  out.splice(slot, 0, answer);
  return out;
}

async function readQuizParts() {
  let names = [];
  try {
    names = (await readdir(QUIZ_DIR)).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const parts = [];
  for (const name of names) {
    const raw = await readFile(path.join(QUIZ_DIR, name), 'utf8');
    parts.push({ name, data: JSON.parse(raw) });
  }
  return parts;
}

/**
 * Build the Lessons course: one topic per lesson, one card per question.
 * Choice order is rotated by question number so the answer is not always first,
 * and stays stable across restarts.
 */
export async function loadLessonQuizContent({ includeInstructorOnly = true } = {}) {
  const index = await loadLessonPlanIndex();
  const lessonsById = new Map((index.lessons || []).map((lesson) => [lesson.id, lesson]));
  const order = [];
  const areas = (index.areas || []).slice().sort((a, b) => (a.area_order || 0) - (b.area_order || 0));
  for (const area of areas) {
    for (const id of area.lesson_ids || []) {
      if (!order.includes(id)) order.push(id);
    }
  }
  const visibleOrder = includeInstructorOnly
    ? order
    : order.filter((id) => {
        const lesson = lessonsById.get(id);
        return !(lesson?.instructor_only || String(lesson?.area || '') === 'XIII');
      });

  const questionsByLesson = new Map();
  for (const part of await readQuizParts()) {
    const lessons = part.data?.lessons && typeof part.data.lessons === 'object' ? part.data.lessons : {};
    for (const [lessonId, questions] of Object.entries(lessons)) {
      if (!Array.isArray(questions)) continue;
      if (questionsByLesson.has(lessonId)) {
        throw new Error(`lesson quiz ${lessonId} is defined more than once (${part.name})`);
      }
      questionsByLesson.set(lessonId, questions);
    }
  }

  const track = {
    id: LESSON_QUIZ_TRACK_ID,
    title: 'Lessons',
    description: 'Short quizzes for each lesson plan in the Lessons tab.',
    sort_order: 80,
    status: 'ready'
  };
  const topics = [];
  const cards = [];
  const catalog = [];

  // One-shot pre-solo exam uses /api/pre-solo-exam — not the 3-choice lesson quiz track.
  const quizableOrder = visibleOrder.filter((lessonId) => {
    const lesson = lessonsById.get(lessonId);
    return !(lesson?.pre_solo_exam || lessonId === 'flf-pre-solo-exam');
  });

  quizableOrder.forEach((lessonId, lessonIndex) => {
    const questions = questionsByLesson.get(lessonId);
    if (!questions?.length) return;
    const lesson = lessonsById.get(lessonId) || {};
    const code = lesson.display_code || lesson.task || '';
    const topicId = lessonQuizTopicId(lessonId);
    const title = `${lesson.area || ''}${code ? '.' + code : ''} ${lesson.title || lessonId}`.trim();
    const instructorOnly = Boolean(lesson.instructor_only) || String(lesson.area || '') === 'XIII';
    topics.push({
      id: topicId,
      track_id: LESSON_QUIZ_TRACK_ID,
      title,
      description: `Quiz for ${lesson.title || lessonId}`,
      pts_ref: lesson.pts_task || '',
      sort_order: lessonIndex + 1,
      ...(instructorOnly ? { instructor_only: true } : {})
    });
    let count = 0;
    questions.forEach((question, questionIndex) => {
      const text = String(question?.q || '').trim();
      const answer = String(question?.answer || '').trim();
      const why = String(question?.why || '').trim();
      const choices = Array.isArray(question?.choices)
        ? question.choices.map((choice) => String(choice || '').trim()).filter(Boolean)
        : [];
      if (!text || !answer || choices.length !== 3 || !choices.includes(answer) || !why) return;
      count += 1;
      const id = `lesson_quiz_${lessonId}_${String(questionIndex + 1).padStart(2, '0')}`;
      const tags = ['lesson_quiz', 'multiple_choice', 'lessons', lessonId];
      if (instructorOnly) tags.push('instructor_only');
      cards.push({
        id,
        track_id: LESSON_QUIZ_TRACK_ID,
        topic_id: topicId,
        question: text,
        answer,
        choices: placeChoices(choices, answer, questionIndex),
        source: `Lesson quiz · ${title}`,
        tags,
        details: { summary: why, links: [] },
        ...(instructorOnly ? { instructor_only: true } : {})
      });
    });
    catalog.push({
      id: lessonId,
      topic_id: topicId,
      title: lesson.title || lessonId,
      area: lesson.area || '',
      area_title: lesson.area_title || '',
      code: code ? `${lesson.area}.${code}` : String(lesson.area || ''),
      count,
      sort_order: lessonIndex + 1,
      ...(instructorOnly ? { instructor_only: true } : {})
    });
  });

  return {
    track,
    topics,
    cards,
    catalog,
    lessonCount: catalog.length,
    questionCount: cards.length,
    allLessonIds: order
  };
}

/**
 * Upsert the Lessons track, its topics, and quiz cards.
 * Does not delete progress. Manual detail edits are kept.
 */
export async function seedLessonQuizzes(db) {
  if (!db) return { skipped: true, cards: 0, topics: 0 };
  const content = await loadLessonQuizContent();
  await db.query(
    `INSERT INTO glider_tracks (id, title, description, sort_order, status)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       description = EXCLUDED.description,
       sort_order = EXCLUDED.sort_order,
       status = EXCLUDED.status`,
    [content.track.id, content.track.title, content.track.description, content.track.sort_order, content.track.status]
  );

  for (const topic of content.topics) {
    await db.query(
      `INSERT INTO glider_topics (id, track_id, title, description, pts_ref, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         track_id = EXCLUDED.track_id,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         pts_ref = EXCLUDED.pts_ref,
         sort_order = EXCLUDED.sort_order`,
      [topic.id, topic.track_id, topic.title, topic.description, topic.pts_ref, topic.sort_order]
    );
  }

  const ids = content.cards.map((card) => card.id);
  const existing = ids.length
    ? await db.query(
        `SELECT id, track_id, topic_id, question, answer, choices, source, tags, details
         FROM glider_cards WHERE id = ANY($1::text[])`,
        [ids]
      )
    : { rows: [] };
  const byId = new Map(existing.rows.map((row) => [String(row.id), row]));
  let written = 0;
  for (const card of content.cards) {
    const row = byId.get(card.id);
    const sameBody =
      row &&
      row.track_id === card.track_id &&
      row.topic_id === card.topic_id &&
      row.question === card.question &&
      row.answer === card.answer &&
      JSON.stringify(row.choices || null) === JSON.stringify(card.choices) &&
      String(row.source || '') === card.source;
    if (!sameBody) {
      await db.query(
        `INSERT INTO glider_cards (id, track_id, topic_id, question, answer, choices, source, tags, details, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET
           track_id = EXCLUDED.track_id,
           topic_id = EXCLUDED.topic_id,
           question = EXCLUDED.question,
           answer = EXCLUDED.answer,
           choices = EXCLUDED.choices,
           source = EXCLUDED.source,
           tags = EXCLUDED.tags,
           updated_at = NOW()`,
        [
          card.id,
          card.track_id,
          card.topic_id,
          card.question,
          card.answer,
          JSON.stringify(card.choices),
          card.source,
          card.tags,
          JSON.stringify(card.details)
        ]
      );
      written += 1;
    }
    const manual = row?.details && row.details.source === 'manual';
    const currentSummary = row?.details ? String(row.details.summary || '') : '';
    if (!manual && currentSummary !== card.details.summary) {
      await db.query(
        `UPDATE glider_cards
         SET details = $2::jsonb, updated_at = NOW()
         WHERE id = $1
           AND (details IS NULL OR COALESCE(details->>'source', '') <> 'manual')`,
        [card.id, JSON.stringify(card.details)]
      );
    }
  }

  return {
    cards: content.cards.length,
    topics: content.topics.length,
    written,
    lessons: content.lessonCount,
    questions: content.questionCount
  };
}
