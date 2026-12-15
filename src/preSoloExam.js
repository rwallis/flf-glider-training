import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const QUESTIONS_PATH = path.join(__dirname, '..', 'content', 'pre-solo-exam', 'questions.json');

export const PRE_SOLO_LESSON_ID = 'flf-pre-solo-exam';
export const PRE_SOLO_PASS_PERCENT = 70;

let cache = null;

export async function loadPreSoloExamBank({ force = false } = {}) {
  if (cache && !force) return cache;
  const raw = await readFile(QUESTIONS_PATH, 'utf8');
  const data = JSON.parse(raw);
  const questions = Array.isArray(data.questions) ? data.questions : [];
  if (questions.length !== 50) {
    throw new Error(`pre-solo exam expected 50 questions, found ${questions.length}`);
  }
  for (const q of questions) {
    if (!q?.n || !q.stem || !q.choices?.A || !q.answer || !q.teaching) {
      throw new Error(`pre-solo exam question ${q?.n || '?'} is incomplete`);
    }
    if (!['A', 'B', 'C', 'D'].includes(q.answer)) {
      throw new Error(`pre-solo exam question ${q.n} has invalid answer`);
    }
  }
  cache = {
    id: data.id || PRE_SOLO_LESSON_ID,
    title: data.title || 'Pre-solo knowledge exam',
    pass_percent: Number(data.pass_percent) || PRE_SOLO_PASS_PERCENT,
    question_count: questions.length,
    description: data.description || '',
    questions
  };
  return cache;
}

/** Public questions for taking the exam (no answer / teaching). */
export function questionsForTake(bank) {
  return (bank.questions || []).map((q) => ({
    n: q.n,
    topic: q.topic || '',
    stem: q.stem,
    choices: { ...q.choices },
    flf_practice: Boolean(q.flf_practice)
  }));
}

/**
 * Grade a map of { "1": "B", ... } or { 1: "B" }.
 * Missing / invalid answers count as wrong.
 */
export function gradePreSoloExam(bank, answersInput = {}) {
  const answers = {};
  for (const [key, value] of Object.entries(answersInput || {})) {
    const n = Number(key);
    if (!Number.isFinite(n)) continue;
    const letter = String(value || '')
      .trim()
      .toUpperCase()
      .slice(0, 1);
    if (['A', 'B', 'C', 'D'].includes(letter)) answers[n] = letter;
  }

  const review = [];
  let correct = 0;
  for (const q of bank.questions) {
    const selected = answers[q.n] || null;
    const isCorrect = selected === q.answer;
    if (isCorrect) correct += 1;
    review.push({
      n: q.n,
      topic: q.topic || '',
      stem: q.stem,
      choices: { ...q.choices },
      selected,
      correct_answer: q.answer,
      is_correct: isCorrect,
      teaching: q.teaching,
      source: q.source || '',
      flf_practice: Boolean(q.flf_practice)
    });
  }

  const total = bank.questions.length;
  const percent = total ? Math.round((correct / total) * 1000) / 10 : 0;
  const passPercent = Number(bank.pass_percent) || PRE_SOLO_PASS_PERCENT;
  const passed = percent + 1e-9 >= passPercent;

  return {
    correct,
    total,
    percent,
    pass_percent: passPercent,
    passed,
    answers,
    review
  };
}

export function attemptSummary(row) {
  if (!row) return null;
  return {
    user_key: row.user_key,
    lesson_id: row.lesson_id || PRE_SOLO_LESSON_ID,
    correct: row.correct,
    total: row.total,
    percent: row.percent,
    passed: Boolean(row.passed),
    pass_percent: row.pass_percent ?? PRE_SOLO_PASS_PERCENT,
    submitted_at: row.submitted_at,
    score_label: `${row.correct}/${row.total} (${row.percent}%)`
  };
}

export function attemptReviewPayload(row) {
  if (!row) return null;
  return {
    ...attemptSummary(row),
    review: Array.isArray(row.review) ? row.review : []
  };
}
