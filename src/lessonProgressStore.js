import {
  decorateLessonProgress,
  defaultLessonProgress,
  filterLessonNotesForViewer,
  isValidLessonId,
  isValidUserKey,
  nextCompletedAt,
  normalizeLessonStatus
} from './lessonProgress.js';

function requireLessonIds(userKey, lessonId) {
  const uk = String(userKey || '').trim();
  const lid = String(lessonId || '').trim();
  if (!isValidUserKey(uk)) {
    const err = new Error('invalid user_key');
    err.status = 400;
    throw err;
  }
  if (!isValidLessonId(lid)) {
    const err = new Error('invalid lesson_id');
    err.status = 400;
    throw err;
  }
  return { userKey: uk, lessonId: lid };
}

function noteRowView(row) {
  return {
    id: row.id,
    progress_id: row.progress_id ?? null,
    user_key: row.user_key,
    lesson_id: row.lesson_id,
    author_key: row.author_key,
    author_name: row.author_name || '',
    author_role: row.author_role,
    body: row.body,
    shared_with_student: Boolean(row.shared_with_student),
    created_at: row.created_at
  };
}

function historyRowView(row) {
  return {
    id: row.id,
    progress_id: row.progress_id,
    user_key: row.user_key,
    lesson_id: row.lesson_id,
    status: row.status,
    previous_status: row.previous_status || null,
    changed_by: row.changed_by || '',
    changed_by_name: row.changed_by_name || '',
    completed_at: row.completed_at || null,
    created_at: row.created_at
  };
}

export function createMemoryLessonProgressMethods(state) {
  if (!state.lessonProgress) state.lessonProgress = new Map(); // `${user}::${lesson}` -> row
  if (!state.lessonProgressHistory) state.lessonProgressHistory = [];
  if (!state.lessonNotes) state.lessonNotes = [];
  if (!state.lessonProgressSeq) state.lessonProgressSeq = 1;
  if (!state.lessonNoteSeq) state.lessonNoteSeq = 1;
  if (!state.lessonHistorySeq) state.lessonHistorySeq = 1;

  function keyFor(userKey, lessonId) {
    return `${userKey}::${lessonId}`;
  }

  function getRaw(userKey, lessonId) {
    return state.lessonProgress.get(keyFor(userKey, lessonId)) || null;
  }

  async function ensureProgressRow(userKey, lessonId) {
    const existing = getRaw(userKey, lessonId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const row = {
      id: state.lessonProgressSeq++,
      user_key: userKey,
      lesson_id: lessonId,
      status: 'not_started',
      completed_at: null,
      updated_by: '',
      updated_by_name: '',
      updated_at: now
    };
    state.lessonProgress.set(keyFor(userKey, lessonId), row);
    return row;
  }

  return {
    async listLessonStudents() {
      // Every signed-in member belongs in the Lessons learner picker — including
      // co-admins. Admin is an app permission, not "not a learner." Filtering
      // is_admin out hid people like CFIs who were also granted Admin.
      return [...state.profiles.entries()]
        .map(([key, p]) => ({
          user_key: p.userKey || key,
          email: p.email || '',
          name: p.name || '',
          picture: p.picture || null,
          is_admin: Boolean(p.is_admin)
        }))
        .filter((p) => p.user_key)
        .sort((a, b) =>
          String(a.name || a.email).localeCompare(String(b.name || b.email), undefined, {
            sensitivity: 'base'
          })
        );
    },

    async listLessonProgressForUser(userKey, { now = new Date() } = {}) {
      const uk = String(userKey || '').trim();
      if (!isValidUserKey(uk)) {
        const err = new Error('invalid user_key');
        err.status = 400;
        throw err;
      }
      const byLesson = {};
      for (const row of state.lessonProgress.values()) {
        if (row.user_key !== uk) continue;
        byLesson[row.lesson_id] = decorateLessonProgress(row, { now });
      }
      return byLesson;
    },

    async getLessonProgress(userKey, lessonId, { isInstructor = false, now = new Date() } = {}) {
      const ids = requireLessonIds(userKey, lessonId);
      const raw = getRaw(ids.userKey, ids.lessonId);
      const progress = decorateLessonProgress(raw || defaultLessonProgress(ids.userKey, ids.lessonId), {
        now
      });
      const notes = filterLessonNotesForViewer(
        state.lessonNotes
          .filter((n) => n.user_key === ids.userKey && n.lesson_id === ids.lessonId)
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
          .map(noteRowView),
        { isInstructor }
      );
      const history = isInstructor
        ? state.lessonProgressHistory
            .filter((h) => h.user_key === ids.userKey && h.lesson_id === ids.lessonId)
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .map(historyRowView)
        : [];
      return { progress, notes, history };
    },

    async setLessonProgressStatus(
      userKey,
      lessonId,
      status,
      { actorKey = '', actorName = '', now = new Date() } = {}
    ) {
      const ids = requireLessonIds(userKey, lessonId);
      const nextStatus = normalizeLessonStatus(status);
      if (!nextStatus) {
        const err = new Error('status must be not_started, in_progress, or done');
        err.status = 400;
        throw err;
      }
      const prev = (await ensureProgressRow(ids.userKey, ids.lessonId));
      const previousStatus = normalizeLessonStatus(prev.status) || 'not_started';
      const stamp = (now instanceof Date ? now : new Date(now)).toISOString();
      const completedAt = nextCompletedAt({
        previousStatus,
        nextStatus,
        previousCompletedAt: prev.completed_at,
        now
      });
      const row = {
        ...prev,
        status: nextStatus,
        completed_at: completedAt,
        updated_by: String(actorKey || '').trim(),
        updated_by_name: String(actorName || '').trim(),
        updated_at: stamp
      };
      state.lessonProgress.set(keyFor(ids.userKey, ids.lessonId), row);
      if (previousStatus !== nextStatus) {
        state.lessonProgressHistory.unshift({
          id: state.lessonHistorySeq++,
          progress_id: row.id,
          user_key: ids.userKey,
          lesson_id: ids.lessonId,
          status: nextStatus,
          previous_status: previousStatus,
          changed_by: row.updated_by,
          changed_by_name: row.updated_by_name,
          completed_at: completedAt,
          created_at: stamp
        });
      }
      return decorateLessonProgress(row, { now });
    },

    async addLessonNote(
      userKey,
      lessonId,
      {
        authorKey,
        authorName = '',
        authorRole,
        body,
        sharedWithStudent = false,
        now = new Date()
      } = {}
    ) {
      const ids = requireLessonIds(userKey, lessonId);
      const text = String(body || '').trim().slice(0, 4000);
      if (!text) {
        const err = new Error('note body required');
        err.status = 400;
        throw err;
      }
      const role = String(authorRole || '').trim().toLowerCase();
      if (role !== 'instructor' && role !== 'student') {
        const err = new Error('author_role must be instructor or student');
        err.status = 400;
        throw err;
      }
      const progress = await ensureProgressRow(ids.userKey, ids.lessonId);
      const stamp = (now instanceof Date ? now : new Date(now)).toISOString();
      const row = {
        id: state.lessonNoteSeq++,
        progress_id: progress.id,
        user_key: ids.userKey,
        lesson_id: ids.lessonId,
        author_key: String(authorKey || '').trim(),
        author_name: String(authorName || '').trim(),
        author_role: role,
        body: text,
        shared_with_student: role === 'student' ? true : Boolean(sharedWithStudent),
        created_at: stamp
      };
      state.lessonNotes.unshift(row);
      return noteRowView(row);
    },

    async setLessonNoteShared(noteId, sharedWithStudent, { actorIsInstructor = false } = {}) {
      if (!actorIsInstructor) {
        const err = new Error('Instructor access required');
        err.status = 403;
        throw err;
      }
      const id = Number(noteId);
      const row = state.lessonNotes.find((n) => Number(n.id) === id);
      if (!row) return null;
      if (row.author_role === 'student') {
        const err = new Error('Learner notes are always visible');
        err.status = 400;
        throw err;
      }
      row.shared_with_student = Boolean(sharedWithStudent);
      return noteRowView(row);
    }
  };
}

export function createPgLessonProgressMethods(db) {
  return {
    async listLessonStudents() {
      // Include every signed-in user (admins too). Admin access must not remove
      // someone from the Lessons learner picker / progress target list.
      const { rows } = await db.query(
        `SELECT google_sub, email, name, picture, COALESCE(is_admin, FALSE) AS is_admin
         FROM glider_users
         ORDER BY lower(COALESCE(NULLIF(name, ''), email)), google_sub`
      );
      return rows.map((r) => ({
        user_key: `g:${r.google_sub}`,
        email: r.email || '',
        name: r.name || '',
        picture: r.picture || null,
        is_admin: Boolean(r.is_admin)
      }));
    },

    async listLessonProgressForUser(userKey, { now = new Date() } = {}) {
      const uk = String(userKey || '').trim();
      if (!isValidUserKey(uk)) {
        const err = new Error('invalid user_key');
        err.status = 400;
        throw err;
      }
      const { rows } = await db.query(
        `SELECT id, user_key, lesson_id, status, completed_at,
                updated_by, updated_by_name, updated_at
         FROM glider_lesson_progress
         WHERE user_key = $1`,
        [uk]
      );
      const byLesson = {};
      for (const row of rows) {
        byLesson[row.lesson_id] = decorateLessonProgress(row, { now });
      }
      return byLesson;
    },

    async getLessonProgress(userKey, lessonId, { isInstructor = false, now = new Date() } = {}) {
      const ids = requireLessonIds(userKey, lessonId);
      const { rows } = await db.query(
        `SELECT id, user_key, lesson_id, status, completed_at,
                updated_by, updated_by_name, updated_at
         FROM glider_lesson_progress
         WHERE user_key = $1 AND lesson_id = $2`,
        [ids.userKey, ids.lessonId]
      );
      const progress = decorateLessonProgress(
        rows[0] || defaultLessonProgress(ids.userKey, ids.lessonId),
        { now }
      );

      const noteQuery = isInstructor
        ? `SELECT id, progress_id, user_key, lesson_id, author_key, author_name,
                  author_role, body, shared_with_student, created_at
           FROM glider_lesson_notes
           WHERE user_key = $1 AND lesson_id = $2
           ORDER BY created_at DESC, id DESC`
        : `SELECT id, progress_id, user_key, lesson_id, author_key, author_name,
                  author_role, body, shared_with_student, created_at
           FROM glider_lesson_notes
           WHERE user_key = $1 AND lesson_id = $2
             AND (author_role = 'student' OR shared_with_student = TRUE)
           ORDER BY created_at DESC, id DESC`;
      const { rows: noteRows } = await db.query(noteQuery, [ids.userKey, ids.lessonId]);
      const notes = noteRows.map(noteRowView);

      let history = [];
      if (isInstructor) {
        const { rows: histRows } = await db.query(
          `SELECT id, progress_id, user_key, lesson_id, status, previous_status,
                  changed_by, changed_by_name, completed_at, created_at
           FROM glider_lesson_progress_history
           WHERE user_key = $1 AND lesson_id = $2
           ORDER BY created_at DESC, id DESC`,
          [ids.userKey, ids.lessonId]
        );
        history = histRows.map(historyRowView);
      }

      return { progress, notes, history };
    },

    async setLessonProgressStatus(
      userKey,
      lessonId,
      status,
      { actorKey = '', actorName = '', now = new Date() } = {}
    ) {
      const ids = requireLessonIds(userKey, lessonId);
      const nextStatus = normalizeLessonStatus(status);
      if (!nextStatus) {
        const err = new Error('status must be not_started, in_progress, or done');
        err.status = 400;
        throw err;
      }
      const stamp = now instanceof Date ? now : new Date(now);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const { rows: existing } = await client.query(
          `SELECT id, user_key, lesson_id, status, completed_at,
                  updated_by, updated_by_name, updated_at
           FROM glider_lesson_progress
           WHERE user_key = $1 AND lesson_id = $2
           FOR UPDATE`,
          [ids.userKey, ids.lessonId]
        );
        let prev = existing[0];
        if (!prev) {
          const { rows: inserted } = await client.query(
            `INSERT INTO glider_lesson_progress
               (user_key, lesson_id, status, completed_at, updated_by, updated_by_name, updated_at)
             VALUES ($1, $2, 'not_started', NULL, '', '', $3)
             RETURNING id, user_key, lesson_id, status, completed_at,
                       updated_by, updated_by_name, updated_at`,
            [ids.userKey, ids.lessonId, stamp.toISOString()]
          );
          prev = inserted[0];
        }
        const previousStatus = normalizeLessonStatus(prev.status) || 'not_started';
        const completedAt = nextCompletedAt({
          previousStatus,
          nextStatus,
          previousCompletedAt: prev.completed_at,
          now: stamp
        });
        const { rows: updated } = await client.query(
          `UPDATE glider_lesson_progress
           SET status = $3,
               completed_at = $4,
               updated_by = $5,
               updated_by_name = $6,
               updated_at = $7
           WHERE user_key = $1 AND lesson_id = $2
           RETURNING id, user_key, lesson_id, status, completed_at,
                     updated_by, updated_by_name, updated_at`,
          [
            ids.userKey,
            ids.lessonId,
            nextStatus,
            completedAt,
            String(actorKey || '').trim(),
            String(actorName || '').trim(),
            stamp.toISOString()
          ]
        );
        const row = updated[0];
        if (previousStatus !== nextStatus) {
          await client.query(
            `INSERT INTO glider_lesson_progress_history
               (progress_id, user_key, lesson_id, status, previous_status,
                changed_by, changed_by_name, completed_at, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              row.id,
              ids.userKey,
              ids.lessonId,
              nextStatus,
              previousStatus,
              row.updated_by,
              row.updated_by_name,
              completedAt,
              stamp.toISOString()
            ]
          );
        }
        await client.query('COMMIT');
        return decorateLessonProgress(row, { now: stamp });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async addLessonNote(
      userKey,
      lessonId,
      {
        authorKey,
        authorName = '',
        authorRole,
        body,
        sharedWithStudent = false,
        now = new Date()
      } = {}
    ) {
      const ids = requireLessonIds(userKey, lessonId);
      const text = String(body || '').trim().slice(0, 4000);
      if (!text) {
        const err = new Error('note body required');
        err.status = 400;
        throw err;
      }
      const role = String(authorRole || '').trim().toLowerCase();
      if (role !== 'instructor' && role !== 'student') {
        const err = new Error('author_role must be instructor or student');
        err.status = 400;
        throw err;
      }
      const stamp = (now instanceof Date ? now : new Date(now)).toISOString();
      const shared = role === 'student' ? true : Boolean(sharedWithStudent);
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const { rows: existing } = await client.query(
          `SELECT id FROM glider_lesson_progress
           WHERE user_key = $1 AND lesson_id = $2
           FOR UPDATE`,
          [ids.userKey, ids.lessonId]
        );
        let progressId = existing[0]?.id;
        if (!progressId) {
          const { rows: inserted } = await client.query(
            `INSERT INTO glider_lesson_progress
               (user_key, lesson_id, status, completed_at, updated_by, updated_by_name, updated_at)
             VALUES ($1, $2, 'not_started', NULL, '', '', $3)
             RETURNING id`,
            [ids.userKey, ids.lessonId, stamp]
          );
          progressId = inserted[0].id;
        }
        const { rows } = await client.query(
          `INSERT INTO glider_lesson_notes
             (progress_id, user_key, lesson_id, author_key, author_name,
              author_role, body, shared_with_student, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, progress_id, user_key, lesson_id, author_key, author_name,
                     author_role, body, shared_with_student, created_at`,
          [
            progressId,
            ids.userKey,
            ids.lessonId,
            String(authorKey || '').trim(),
            String(authorName || '').trim(),
            role,
            text,
            shared,
            stamp
          ]
        );
        await client.query('COMMIT');
        return noteRowView(rows[0]);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async setLessonNoteShared(noteId, sharedWithStudent, { actorIsInstructor = false } = {}) {
      if (!actorIsInstructor) {
        const err = new Error('Instructor access required');
        err.status = 403;
        throw err;
      }
      const id = Number(noteId);
      if (!Number.isFinite(id)) return null;
      const { rows: existing } = await db.query(
        `SELECT id, author_role FROM glider_lesson_notes WHERE id = $1`,
        [id]
      );
      if (!existing[0]) return null;
      if (existing[0].author_role === 'student') {
        const err = new Error('Learner notes are always visible');
        err.status = 400;
        throw err;
      }
      const { rows } = await db.query(
        `UPDATE glider_lesson_notes
         SET shared_with_student = $2
         WHERE id = $1
         RETURNING id, progress_id, user_key, lesson_id, author_key, author_name,
                   author_role, body, shared_with_student, created_at`,
        [id, Boolean(sharedWithStudent)]
      );
      return rows[0] ? noteRowView(rows[0]) : null;
    }
  };
}
