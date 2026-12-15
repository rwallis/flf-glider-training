import { isValidUserKey } from './lessonProgress.js';
import { PRE_SOLO_LESSON_ID } from './preSoloExam.js';

function requireUser(userKey) {
  const uk = String(userKey || '').trim();
  if (!isValidUserKey(uk)) {
    const err = new Error('invalid user_key');
    err.status = 400;
    throw err;
  }
  return uk;
}

function normalizeAttemptRow(row) {
  if (!row) return null;
  return {
    user_key: row.user_key,
    lesson_id: row.lesson_id || PRE_SOLO_LESSON_ID,
    correct: Number(row.correct) || 0,
    total: Number(row.total) || 0,
    percent: Number(row.percent) || 0,
    passed: Boolean(row.passed),
    pass_percent: Number(row.pass_percent) || 70,
    answers: row.answers && typeof row.answers === 'object' ? row.answers : {},
    review: Array.isArray(row.review) ? row.review : [],
    submitted_at: row.submitted_at,
    reset_at: row.reset_at || null,
    reset_by: row.reset_by || null
  };
}

export function createMemoryPreSoloExamMethods(state) {
  if (!state.preSoloAttempts) state.preSoloAttempts = new Map();

  return {
    async getPreSoloExamAttempt(userKey) {
      const uk = requireUser(userKey);
      return normalizeAttemptRow(state.preSoloAttempts.get(uk) || null);
    },

    async savePreSoloExamAttempt(userKey, attempt) {
      const uk = requireUser(userKey);
      if (state.preSoloAttempts.has(uk)) {
        const err = new Error('pre-solo exam already submitted');
        err.status = 409;
        throw err;
      }
      const row = normalizeAttemptRow({
        user_key: uk,
        lesson_id: PRE_SOLO_LESSON_ID,
        correct: attempt.correct,
        total: attempt.total,
        percent: attempt.percent,
        passed: attempt.passed,
        pass_percent: attempt.pass_percent,
        answers: attempt.answers,
        review: attempt.review,
        submitted_at: attempt.submitted_at || new Date().toISOString(),
        reset_at: null,
        reset_by: null
      });
      state.preSoloAttempts.set(uk, row);
      return row;
    },

    async resetPreSoloExamAttempt(userKey, { resetBy = '' } = {}) {
      const uk = requireUser(userKey);
      const existing = state.preSoloAttempts.get(uk) || null;
      state.preSoloAttempts.delete(uk);
      return {
        cleared: Boolean(existing),
        user_key: uk,
        reset_by: resetBy || '',
        previous: existing ? normalizeAttemptRow(existing) : null
      };
    }
  };
}

export function createPgPreSoloExamMethods(db) {
  return {
    async getPreSoloExamAttempt(userKey) {
      const uk = requireUser(userKey);
      const { rows } = await db.query(
        `SELECT user_key, lesson_id, correct, total, percent, passed, pass_percent,
                answers, review, submitted_at, reset_at, reset_by
         FROM glider_pre_solo_exam_attempts
         WHERE user_key = $1`,
        [uk]
      );
      if (!rows[0]) return null;
      const row = rows[0];
      return normalizeAttemptRow({
        ...row,
        answers: row.answers,
        review: row.review
      });
    },

    async savePreSoloExamAttempt(userKey, attempt) {
      const uk = requireUser(userKey);
      try {
        const { rows } = await db.query(
          `INSERT INTO glider_pre_solo_exam_attempts
             (user_key, lesson_id, correct, total, percent, passed, pass_percent,
              answers, review, submitted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::timestamptz)
           RETURNING user_key, lesson_id, correct, total, percent, passed, pass_percent,
                     answers, review, submitted_at, reset_at, reset_by`,
          [
            uk,
            PRE_SOLO_LESSON_ID,
            attempt.correct,
            attempt.total,
            attempt.percent,
            Boolean(attempt.passed),
            attempt.pass_percent,
            JSON.stringify(attempt.answers || {}),
            JSON.stringify(attempt.review || []),
            attempt.submitted_at || new Date().toISOString()
          ]
        );
        return normalizeAttemptRow(rows[0]);
      } catch (error) {
        if (error && error.code === '23505') {
          const err = new Error('pre-solo exam already submitted');
          err.status = 409;
          throw err;
        }
        throw error;
      }
    },

    async resetPreSoloExamAttempt(userKey, { resetBy = '' } = {}) {
      const uk = requireUser(userKey);
      const existing = await this.getPreSoloExamAttempt(uk);
      await db.query(`DELETE FROM glider_pre_solo_exam_attempts WHERE user_key = $1`, [uk]);
      return {
        cleared: Boolean(existing),
        user_key: uk,
        reset_by: resetBy || '',
        previous: existing
      };
    }
  };
}
