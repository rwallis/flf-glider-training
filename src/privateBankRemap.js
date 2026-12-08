import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REMAP_PATH = path.join(__dirname, '..', 'content', 'private-import', 'rescan-remaps.json');
const RETIRE_PATH = path.join(__dirname, '..', 'content', 'private-import', 'rescan-retire.json');
const SETTINGS_KEY = 'private_bank_rescan_remap_v1';
const RETIRE_SETTINGS_KEY = 'private_bank_rescan_retire_v1';

/**
 * Load remap pairs from content/private-import/rescan-remaps.json.
 * @returns {Promise<Array<{ fromId: string, toId: string, oldNum: number, newNum: number }>>}
 */
export async function loadPrivateBankRemaps() {
  try {
    const raw = JSON.parse(await readFile(REMAP_PATH, 'utf8'));
    const remaps = Array.isArray(raw?.remaps) ? raw.remaps : [];
    return remaps
      .map((row) => ({
        oldNum: Number(row.old_num),
        newNum: Number(row.new_num),
        fromId: String(row.from_id || '').trim(),
        toId: String(row.to_id || '').trim()
      }))
      .filter((row) => row.fromId && row.toId && row.fromId !== row.toId);
  } catch {
    return [];
  }
}

/**
 * Load retired card ids from content/private-import/rescan-retire.json.
 * @returns {Promise<Array<{ id: string, num: number, reason: string }>>}
 */
export async function loadPrivateBankRetirements() {
  try {
    const raw = JSON.parse(await readFile(RETIRE_PATH, 'utf8'));
    const rows = Array.isArray(raw?.retired) ? raw.retired : [];
    return rows
      .map((row) => ({
        id: String(row.id || '').trim(),
        num: Number(row.num),
        reason: String(row.reason || '').trim()
      }))
      .filter((row) => row.id);
  } catch {
    return [];
  }
}

/**
 * Scrub a card id out of weekly-quiz JSON arrays (no FK cascade there).
 */
async function scrubWeeklyQuizCardIds(db, retireIds) {
  const retireSet = new Set(retireIds);
  const { rows: quizzes } = await db.query(`SELECT week_start, card_ids FROM glider_weekly_quizzes`);
  let quizzesScrubbed = 0;
  for (const quiz of quizzes) {
    const ids = Array.isArray(quiz.card_ids) ? quiz.card_ids.map(String) : [];
    const next = ids.filter((id) => !retireSet.has(id));
    if (next.length !== ids.length) {
      await db.query(`UPDATE glider_weekly_quizzes SET card_ids = $2::jsonb WHERE week_start = $1`, [
        quiz.week_start,
        JSON.stringify(next)
      ]);
      quizzesScrubbed += 1;
    }
  }
  return quizzesScrubbed;
}

/**
 * Retire absent private-bank cards (e.g. #290 parse gap). Idempotent via
 * glider_settings private_bank_rescan_retire_v1. Deletes the card (CASCADE cleans
 * progress/flags/quiz answers/feedback) and scrubs weekly-quiz card_ids JSON.
 */
export async function retireAbsentPrivateBankCards(db, { force = false, retirements = null } = {}) {
  if (!db) return { skipped: true, reason: 'no_db' };

  const rows = retirements || (await loadPrivateBankRetirements());
  if (!rows.length) return { skipped: true, reason: 'no_retirements' };

  const existing = await db.query('SELECT value FROM glider_settings WHERE key = $1', [
    RETIRE_SETTINGS_KEY
  ]);
  if (!force && existing.rowCount) {
    return { skipped: true, reason: 'already_applied', applied: existing.rows[0]?.value };
  }

  const retireIds = [...new Set(rows.map((r) => r.id))];

  await db.query('BEGIN');
  try {
    const quizzesScrubbed = await scrubWeeklyQuizCardIds(db, retireIds);

    // Explicit cleanup first so orphaned rows without FK still go away.
    await db.query(`DELETE FROM glider_progress WHERE card_id = ANY($1::text[])`, [retireIds]);
    await db.query(`DELETE FROM glider_card_flags WHERE card_id = ANY($1::text[])`, [retireIds]);
    await db.query(`DELETE FROM glider_weekly_quiz_answers WHERE card_id = ANY($1::text[])`, [
      retireIds
    ]);
    await db.query(`DELETE FROM glider_weekly_quiz_feedback WHERE card_id = ANY($1::text[])`, [
      retireIds
    ]);

    const deleted = await db.query(`DELETE FROM glider_cards WHERE id = ANY($1::text[])`, [
      retireIds
    ]);

    const payload = {
      applied_at: new Date().toISOString(),
      retired_ids: retireIds,
      cards_deleted: deleted.rowCount || 0,
      quizzes_scrubbed: quizzesScrubbed,
      retirements: rows
    };
    await db.query(
      `INSERT INTO glider_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [RETIRE_SETTINGS_KEY, JSON.stringify(payload)]
    );

    await db.query('COMMIT');
    return { ok: true, ...payload };
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}

function tmpId(cardId) {
  return `__remap_tmp__${cardId}`;
}

/**
 * Merge one progress row into another (prefer more study history).
 */
export function mergeProgressRows(dest, src) {
  if (!dest) return { ...src };
  if (!src) return { ...dest };
  const destReps = Number(dest.reps) || 0;
  const srcReps = Number(src.reps) || 0;
  const preferSrc = srcReps > destReps || (srcReps === destReps && (src.last_studied_at || '') > (dest.last_studied_at || ''));
  const base = preferSrc ? { ...src } : { ...dest };
  const other = preferSrc ? dest : src;
  base.reps = Math.max(destReps, srcReps);
  base.lapses = Math.max(Number(dest.lapses) || 0, Number(src.lapses) || 0);
  base.missed_count = (Number(dest.missed_count) || 0) + (Number(src.missed_count) || 0);
  base.correct_count = (Number(dest.correct_count) || 0) + (Number(src.correct_count) || 0);
  base.answers_total = (Number(dest.answers_total) || 0) + (Number(src.answers_total) || 0);
  base.answers_correct = (Number(dest.answers_correct) || 0) + (Number(src.answers_correct) || 0);
  // Keep the later due date so the student is not punished by an earlier due.
  if (dest.due_at && src.due_at) {
    base.due_at = new Date(dest.due_at) > new Date(src.due_at) ? dest.due_at : src.due_at;
  }
  if (!base.last_studied_at && other.last_studied_at) base.last_studied_at = other.last_studied_at;
  if (!base.last_result && other.last_result) base.last_result = other.last_result;
  return base;
}

/**
 * Apply card_id remaps across progress / flags / weekly-quiz tables.
 * Idempotent via glider_settings private_bank_rescan_remap_v1.
 *
 * Rollback: restore from DB backup taken before deploy, or re-run with the
 * inverse remap list after restoring content. This migration records the applied
 * map in glider_settings for audit; it does not auto-reverse.
 */
export async function migratePrivateBankCardIds(db, { force = false, remaps = null } = {}) {
  if (!db) return { skipped: true, reason: 'no_db' };

  const pairs = remaps || (await loadPrivateBankRemaps());
  if (!pairs.length) return { skipped: true, reason: 'no_remaps' };

  const existing = await db.query('SELECT value FROM glider_settings WHERE key = $1', [SETTINGS_KEY]);
  if (!force && existing.rowCount) {
    return { skipped: true, reason: 'already_applied', applied: existing.rows[0]?.value };
  }

  const fromIds = pairs.map((p) => p.fromId);
  const toIds = pairs.map((p) => p.toId);

  // Ensure destination cards exist (seed should have inserted them).
  const { rows: live } = await db.query(`SELECT id FROM glider_cards WHERE id = ANY($1::text[])`, [
    [...new Set([...fromIds, ...toIds])]
  ]);
  const liveIds = new Set(live.map((r) => r.id));
  const missingDest = toIds.filter((id) => !liveIds.has(id));
  if (missingDest.length) {
    return { skipped: true, reason: 'missing_destination_cards', missingDest };
  }

  await db.query('BEGIN');
  try {
    // Create temporary placeholder cards so FKs stay valid during the shuffle.
    for (const fromId of fromIds) {
      if (!liveIds.has(fromId)) continue;
      const tid = tmpId(fromId);
      await db.query(
        `INSERT INTO glider_cards (id, track_id, topic_id, question, answer, choices, source, tags)
         SELECT $1, track_id, topic_id, question, answer, choices, source, tags
         FROM glider_cards WHERE id = $2
         ON CONFLICT (id) DO NOTHING`,
        [tid, fromId]
      );
    }

    // Phase 1: move all source-keyed rows onto temp ids.
    await db.query(
      `UPDATE glider_progress p
       SET card_id = $1 || p.card_id
       WHERE p.card_id = ANY($2::text[])`,
      ['__remap_tmp__', fromIds]
    );
    await db.query(
      `UPDATE glider_card_flags
       SET card_id = $1 || card_id
       WHERE card_id = ANY($2::text[])`,
      ['__remap_tmp__', fromIds]
    );
    await db.query(
      `UPDATE glider_weekly_quiz_answers
       SET card_id = $1 || card_id
       WHERE card_id = ANY($2::text[])`,
      ['__remap_tmp__', fromIds]
    );
    await db.query(
      `UPDATE glider_weekly_quiz_feedback
       SET card_id = $1 || card_id
       WHERE card_id = ANY($2::text[])`,
      ['__remap_tmp__', fromIds]
    );

    // Rewrite weekly quiz card_ids JSON arrays (source → temp).
    const { rows: quizzes } = await db.query(`SELECT week_start, card_ids FROM glider_weekly_quizzes`);
    for (const quiz of quizzes) {
      const ids = Array.isArray(quiz.card_ids) ? quiz.card_ids.map(String) : [];
      let changed = false;
      const next = ids.map((id) => {
        if (fromIds.includes(id)) {
          changed = true;
          return tmpId(id);
        }
        return id;
      });
      if (changed) {
        await db.query(`UPDATE glider_weekly_quizzes SET card_ids = $2::jsonb WHERE week_start = $1`, [
          quiz.week_start,
          JSON.stringify(next)
        ]);
      }
    }

    let progressMoved = 0;
    let progressMerged = 0;

    // Phase 2: temp → destination with merge when destination already has progress.
    for (const { fromId, toId } of pairs) {
      const tid = tmpId(fromId);
      const { rows: srcRows } = await db.query(`SELECT * FROM glider_progress WHERE card_id = $1`, [tid]);
      for (const src of srcRows) {
        const { rows: destRows } = await db.query(
          `SELECT * FROM glider_progress WHERE user_key = $1 AND card_id = $2`,
          [src.user_key, toId]
        );
        if (!destRows.length) {
          await db.query(`UPDATE glider_progress SET card_id = $1 WHERE user_key = $2 AND card_id = $3`, [
            toId,
            src.user_key,
            tid
          ]);
          progressMoved += 1;
        } else {
          const merged = mergeProgressRows(destRows[0], src);
          await db.query(
            `UPDATE glider_progress SET
               ease = $3, interval_days = $4, due_at = $5, reps = $6, lapses = $7,
               last_result = $8, last_studied_at = $9,
               missed_count = $10, correct_count = $11,
               last_correct = $12, answers_correct = $13, answers_total = $14
             WHERE user_key = $1 AND card_id = $2`,
            [
              src.user_key,
              toId,
              merged.ease,
              merged.interval_days,
              merged.due_at,
              merged.reps,
              merged.lapses,
              merged.last_result,
              merged.last_studied_at,
              merged.missed_count ?? 0,
              merged.correct_count ?? 0,
              merged.last_correct ?? null,
              merged.answers_correct ?? 0,
              merged.answers_total ?? 0
            ]
          );
          await db.query(`DELETE FROM glider_progress WHERE user_key = $1 AND card_id = $2`, [
            src.user_key,
            tid
          ]);
          progressMerged += 1;
        }
      }

      // Flags: re-point to destination (keep both if distinct notes).
      await db.query(`UPDATE glider_card_flags SET card_id = $1 WHERE card_id = $2`, [toId, tid]);

      // Weekly answers: merge by PK — if dest exists, keep dest and drop temp.
      const { rows: ans } = await db.query(
        `SELECT week_start, user_key FROM glider_weekly_quiz_answers WHERE card_id = $1`,
        [tid]
      );
      for (const row of ans) {
        const dest = await db.query(
          `SELECT 1 FROM glider_weekly_quiz_answers
           WHERE week_start = $1 AND user_key = $2 AND card_id = $3`,
          [row.week_start, row.user_key, toId]
        );
        if (dest.rowCount) {
          await db.query(
            `DELETE FROM glider_weekly_quiz_answers
             WHERE week_start = $1 AND user_key = $2 AND card_id = $3`,
            [row.week_start, row.user_key, tid]
          );
        } else {
          await db.query(
            `UPDATE glider_weekly_quiz_answers SET card_id = $1
             WHERE week_start = $2 AND user_key = $3 AND card_id = $4`,
            [toId, row.week_start, row.user_key, tid]
          );
        }
      }

      await db.query(`UPDATE glider_weekly_quiz_feedback SET card_id = $1 WHERE card_id = $2`, [
        toId,
        tid
      ]);
    }

    // Finish weekly quiz JSON: temp → destination.
    const { rows: quizzes2 } = await db.query(`SELECT week_start, card_ids FROM glider_weekly_quizzes`);
    const tmpToDest = new Map(pairs.map((p) => [tmpId(p.fromId), p.toId]));
    for (const quiz of quizzes2) {
      const ids = Array.isArray(quiz.card_ids) ? quiz.card_ids.map(String) : [];
      let changed = false;
      const next = ids.map((id) => {
        if (tmpToDest.has(id)) {
          changed = true;
          return tmpToDest.get(id);
        }
        return id;
      });
      if (changed) {
        await db.query(`UPDATE glider_weekly_quizzes SET card_ids = $2::jsonb WHERE week_start = $1`, [
          quiz.week_start,
          JSON.stringify(next)
        ]);
      }
    }

    // Drop temporary cards (cascades any leftover tmp-keyed rows).
    await db.query(`DELETE FROM glider_cards WHERE id LIKE $1 ESCAPE '\\'`, [
      '\\_\\_remap\\_tmp\\_\\_%'
    ]);

    const payload = {
      applied_at: new Date().toISOString(),
      remap_count: pairs.length,
      remaps: pairs,
      progress_moved: progressMoved,
      progress_merged: progressMerged
    };
    await db.query(
      `INSERT INTO glider_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [SETTINGS_KEY, JSON.stringify(payload)]
    );

    await db.query('COMMIT');
    return { ok: true, ...payload };
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  }
}
