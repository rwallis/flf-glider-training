import pg from 'pg';

const { Pool } = pg;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS glider_tracks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready'
);

CREATE TABLE IF NOT EXISTS glider_topics (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL REFERENCES glider_tracks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pts_ref TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS glider_cards (
  id TEXT PRIMARY KEY,
  track_id TEXT NOT NULL REFERENCES glider_tracks(id) ON DELETE CASCADE,
  topic_id TEXT NOT NULL REFERENCES glider_topics(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  choices JSONB,
  source TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_cards_track_idx ON glider_cards (track_id);
CREATE INDEX IF NOT EXISTS glider_cards_topic_idx ON glider_cards (topic_id);

CREATE TABLE IF NOT EXISTS glider_progress (
  user_key TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES glider_cards(id) ON DELETE CASCADE,
  ease REAL NOT NULL DEFAULT 2.5,
  interval_days REAL NOT NULL DEFAULT 0,
  due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reps INT NOT NULL DEFAULT 0,
  lapses INT NOT NULL DEFAULT 0,
  last_result TEXT,
  last_studied_at TIMESTAMPTZ,
  missed_count INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_key, card_id)
);

CREATE INDEX IF NOT EXISTS glider_progress_due_idx ON glider_progress (user_key, due_at);

CREATE TABLE IF NOT EXISTS glider_imports (
  id BIGSERIAL PRIMARY KEY,
  track_id TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  card_count INT NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS glider_users (
  google_sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  picture TEXT,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_users_email_idx ON glider_users (email);

CREATE TABLE IF NOT EXISTS glider_daily_activity (
  user_key TEXT NOT NULL,
  activity_date DATE NOT NULL,
  answers INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_key, activity_date)
);

CREATE INDEX IF NOT EXISTS glider_daily_activity_date_idx
  ON glider_daily_activity (activity_date DESC);

CREATE TABLE IF NOT EXISTS glider_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

const PROGRESS_ACCURACY_SQL = `
ALTER TABLE glider_progress
  ADD COLUMN IF NOT EXISTS last_correct BOOLEAN,
  ADD COLUMN IF NOT EXISTS answers_correct INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS answers_total INT NOT NULL DEFAULT 0;

UPDATE glider_progress
SET
  last_correct = (last_result IN ('hard', 'good', 'easy')),
  answers_total = 1,
  answers_correct = CASE WHEN last_result IN ('hard', 'good', 'easy') THEN 1 ELSE 0 END
WHERE last_result IS NOT NULL
  AND answers_total = 0;
`;

const PROGRESS_STUDY_COUNTS_SQL = `
ALTER TABLE glider_progress
  ADD COLUMN IF NOT EXISTS missed_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS correct_count INT NOT NULL DEFAULT 0;
`;

const CARD_DETAILS_SQL = `
ALTER TABLE glider_cards
  ADD COLUMN IF NOT EXISTS details JSONB;
`;

const CARD_FIGURE_SQL = `
ALTER TABLE glider_cards
  ADD COLUMN IF NOT EXISTS figure JSONB;
`;

const CARD_HIDDEN_SQL = `
ALTER TABLE glider_cards
  ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS glider_cards_hidden_idx
  ON glider_cards (hidden)
  WHERE hidden = FALSE;
`;

const USER_ADMIN_SQL = `
ALTER TABLE glider_users
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;
`;

const CARD_FLAGS_SQL = `
CREATE TABLE IF NOT EXISTS glider_card_flags (
  id BIGSERIAL PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES glider_cards(id) ON DELETE CASCADE,
  user_key TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_card_flags_status_idx
  ON glider_card_flags (status, created_at DESC);

CREATE INDEX IF NOT EXISTS glider_card_flags_card_idx
  ON glider_card_flags (card_id);
`;

const SCHEDULED_CLASSES_SQL = `
CREATE TABLE IF NOT EXISTS glider_scheduled_classes (
  id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT '',
  length_minutes INT,
  starts_at TIMESTAMPTZ NOT NULL,
  student_limit INT NOT NULL DEFAULT 10,
  status TEXT NOT NULL DEFAULT 'open',
  created_by TEXT NOT NULL,
  instructor_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_scheduled_classes_starts_idx
  ON glider_scheduled_classes (starts_at ASC);

CREATE TABLE IF NOT EXISTS glider_class_enrollments (
  class_id TEXT NOT NULL REFERENCES glider_scheduled_classes(id) ON DELETE CASCADE,
  user_key TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'student',
  remote BOOLEAN NOT NULL DEFAULT FALSE,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (class_id, user_key)
);

CREATE INDEX IF NOT EXISTS glider_class_enrollments_user_idx
  ON glider_class_enrollments (user_key);
`;

const LESSON_PROGRESS_SQL = `
CREATE TABLE IF NOT EXISTS glider_lesson_progress (
  id BIGSERIAL PRIMARY KEY,
  user_key TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started',
  completed_at TIMESTAMPTZ,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_key, lesson_id)
);

CREATE INDEX IF NOT EXISTS glider_lesson_progress_user_idx
  ON glider_lesson_progress (user_key);

CREATE INDEX IF NOT EXISTS glider_lesson_progress_lesson_idx
  ON glider_lesson_progress (lesson_id);

CREATE TABLE IF NOT EXISTS glider_lesson_progress_history (
  id BIGSERIAL PRIMARY KEY,
  progress_id BIGINT NOT NULL REFERENCES glider_lesson_progress(id) ON DELETE CASCADE,
  user_key TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  status TEXT NOT NULL,
  previous_status TEXT,
  changed_by TEXT NOT NULL DEFAULT '',
  changed_by_name TEXT NOT NULL DEFAULT '',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_lesson_progress_history_progress_idx
  ON glider_lesson_progress_history (progress_id, created_at DESC);

CREATE INDEX IF NOT EXISTS glider_lesson_progress_history_user_lesson_idx
  ON glider_lesson_progress_history (user_key, lesson_id, created_at DESC);

CREATE TABLE IF NOT EXISTS glider_lesson_notes (
  id BIGSERIAL PRIMARY KEY,
  progress_id BIGINT REFERENCES glider_lesson_progress(id) ON DELETE SET NULL,
  user_key TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_role TEXT NOT NULL,
  body TEXT NOT NULL,
  shared_with_student BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_lesson_notes_user_lesson_idx
  ON glider_lesson_notes (user_key, lesson_id, created_at DESC);

CREATE INDEX IF NOT EXISTS glider_lesson_notes_progress_idx
  ON glider_lesson_notes (progress_id, created_at DESC);
`;

/**
 * Table DDL only. Indexes that reference quiz_date must run AFTER
 * WEEKLY_QUIZ_DAILY_MIGRATE_SQL: on existing DBs these tables still have
 * week_start, and Postgres resolves CREATE INDEX columns before IF NOT EXISTS,
 * so indexing quiz_date here would crash boot before the rename can run.
 */
const WEEKLY_QUIZ_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS glider_weekly_quizzes (
  quiz_date DATE PRIMARY KEY,
  card_ids JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS glider_weekly_quiz_answers (
  quiz_date DATE NOT NULL REFERENCES glider_weekly_quizzes(quiz_date) ON DELETE CASCADE,
  user_key TEXT NOT NULL,
  card_id TEXT NOT NULL REFERENCES glider_cards(id) ON DELETE CASCADE,
  correct BOOLEAN NOT NULL,
  xp INT NOT NULL,
  choice TEXT NOT NULL DEFAULT '',
  answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (quiz_date, user_key, card_id)
);

CREATE TABLE IF NOT EXISTS glider_weekly_quiz_activity (
  user_key TEXT NOT NULL,
  week_start DATE NOT NULL,
  activity_date DATE NOT NULL,
  xp INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_key, week_start, activity_date)
);

CREATE INDEX IF NOT EXISTS glider_weekly_quiz_activity_week_idx
  ON glider_weekly_quiz_activity (week_start, activity_date);

CREATE TABLE IF NOT EXISTS glider_weekly_quiz_feedback (
  id BIGSERIAL PRIMARY KEY,
  quiz_date DATE NOT NULL,
  card_id TEXT NOT NULL REFERENCES glider_cards(id) ON DELETE CASCADE,
  user_key TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS glider_weekly_quiz_feedback_status_idx
  ON glider_weekly_quiz_feedback (status, created_at DESC);
`;

/** Evolve week-keyed quiz tables to one quiz per America/Chicago calendar day. */
const WEEKLY_QUIZ_DAILY_MIGRATE_SQL = `
DO $migrate$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'glider_weekly_quizzes'
      AND column_name = 'week_start'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'glider_weekly_quizzes'
      AND column_name = 'quiz_date'
  ) THEN
    -- Drop old Mon–Sun single decks; keep activity rows for previous-week winners.
    DELETE FROM glider_weekly_quiz_answers;
    DELETE FROM glider_weekly_quiz_feedback;
    DELETE FROM glider_weekly_quizzes;

    ALTER TABLE glider_weekly_quiz_answers
      DROP CONSTRAINT IF EXISTS glider_weekly_quiz_answers_week_start_fkey;

    ALTER TABLE glider_weekly_quizzes RENAME COLUMN week_start TO quiz_date;
    ALTER TABLE glider_weekly_quiz_answers RENAME COLUMN week_start TO quiz_date;
    ALTER TABLE glider_weekly_quiz_feedback RENAME COLUMN week_start TO quiz_date;

    ALTER TABLE glider_weekly_quiz_answers
      ADD CONSTRAINT glider_weekly_quiz_answers_quiz_date_fkey
      FOREIGN KEY (quiz_date) REFERENCES glider_weekly_quizzes(quiz_date) ON DELETE CASCADE;
  END IF;
END
$migrate$;
`;

/** Indexes on quiz_date — must run only after tables use quiz_date (fresh or migrated). */
const WEEKLY_QUIZ_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS glider_weekly_quiz_answers_user_idx
  ON glider_weekly_quiz_answers (quiz_date, user_key);

CREATE INDEX IF NOT EXISTS glider_weekly_quiz_feedback_week_idx
  ON glider_weekly_quiz_feedback (quiz_date, created_at DESC);
`;

const PRE_SOLO_EXAM_SQL = `
CREATE TABLE IF NOT EXISTS glider_pre_solo_exam_attempts (
  user_key TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL DEFAULT 'flf-pre-solo-exam',
  correct INT NOT NULL,
  total INT NOT NULL,
  percent DOUBLE PRECISION NOT NULL,
  passed BOOLEAN NOT NULL,
  pass_percent INT NOT NULL DEFAULT 70,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  review JSONB NOT NULL DEFAULT '[]'::jsonb,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reset_at TIMESTAMPTZ,
  reset_by TEXT
);
`;

/**
 * Grant admin to bootstrap emails. On first run, demote everyone else so only
 * the bootstrap account(s) are admins. Later runs only ensure bootstrap emails
 * remain admin (UI-granted admins are kept).
 */
export async function bootstrapGliderAdmins(db, bootstrapEmails = []) {
  if (!db) return { bootstrapped: false, admins: 0 };
  const emails = [...new Set(
    (bootstrapEmails || [])
      .map((e) => String(e || '').trim().toLowerCase())
      .filter(Boolean)
  )];
  if (!emails.length) return { bootstrapped: false, admins: 0 };

  const { rows: flagRows } = await db.query(
    `SELECT value FROM glider_settings WHERE key = 'admin_bootstrap_v1'`
  );
  const already = Boolean(flagRows[0]?.value);

  if (!already) {
    await db.query(
      `UPDATE glider_users
       SET is_admin = (lower(email) = ANY($1::text[]))`,
      [emails]
    );
    await db.query(
      `INSERT INTO glider_settings (key, value, updated_at)
       VALUES ('admin_bootstrap_v1', 'true'::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`
    );
  } else {
    await db.query(
      `UPDATE glider_users
       SET is_admin = TRUE
       WHERE lower(email) = ANY($1::text[])`,
      [emails]
    );
  }

  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM glider_users WHERE is_admin = TRUE`
  );
  return { bootstrapped: !already, admins: rows[0]?.n || 0 };
}

export async function createGliderPool(config) {
  if (!config.database.url) {
    console.warn('[glider-training] DATABASE_URL not set; running without Postgres');
    return null;
  }
  return new Pool({
    connectionString: config.database.url,
    max: config.database.maxPoolSize || 3,
    ssl: config.database.ssl ? { rejectUnauthorized: false } : undefined
  });
}

export async function ensureGliderSchema(db) {
  if (!db) return false;
  await db.query(SCHEMA_SQL);
  await db.query(PROGRESS_ACCURACY_SQL);
  await db.query(PROGRESS_STUDY_COUNTS_SQL);
  await db.query(CARD_DETAILS_SQL);
  await db.query(CARD_FIGURE_SQL);
  await db.query(CARD_HIDDEN_SQL);
  await db.query(USER_ADMIN_SQL);
  await db.query(CARD_FLAGS_SQL);
  await db.query(SCHEDULED_CLASSES_SQL);
  await db.query(WEEKLY_QUIZ_TABLES_SQL);
  await db.query(WEEKLY_QUIZ_DAILY_MIGRATE_SQL);
  await db.query(WEEKLY_QUIZ_INDEXES_SQL);
  await db.query(LESSON_PROGRESS_SQL);
  await db.query(PRE_SOLO_EXAM_SQL);
  return true;
}

export async function closeGliderPool(db) {
  if (db) await db.end();
}
