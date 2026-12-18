import { resolveIsAdmin, resolveUserKey } from './auth/middleware.js';
import { getSessionUser } from './auth/session.js';
import {
  LESSON_DONE_AGING_DAYS,
  LESSON_STATUSES,
  areaProgressCounts,
  isValidUserKey
} from './lessonProgress.js';
import {
  filterLessonCatalogForViewer,
  getLessonPlan,
  instructorOnlyLessonIdSet,
  isInstructorOnlyLesson,
  listLessonPlanSummaries,
  loadLessonPlanIndex
} from './lessonPlans.js';
import { lessonIdFromTopic, loadLessonQuizContent } from './lessonQuizzes.js';
import {
  denyPresentationForViewer,
  getPresentation,
  listPresentationSummaries
} from './presentations.js';
import {
  nextProgress,
  parseImportPayload,
  progressLooksDifficult,
  progressLooksMissed,
  progressLooksWeak,
  resolveStudyCorrect,
  xpForCorrectness
} from './store.js';
import { getFieldWeather } from './fieldWeather.js';
import {
  PRE_SOLO_LESSON_ID,
  attemptReviewPayload,
  attemptSummary,
  gradePreSoloExam,
  loadPreSoloExamBank,
  questionsForTake
} from './preSoloExam.js';

/** Refuse cross-site state-changing requests when Sec-Fetch-Site is present and not same-origin/none. */
function refuseCrossSiteWrite(req, res) {
  const site = String(req.get('sec-fetch-site') || '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') {
    res.status(403).json({ error: 'Cross-site requests are not allowed' });
    return true;
  }
  return false;
}

function requireUserKey(req, res, config) {
  const uk = resolveUserKey(req, config);
  if (!uk) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return uk;
}

function requireAdmin(req, res, config) {
  if (!requireUserKey(req, res, config)) return false;
  if (!resolveIsAdmin(req, config)) {
    res.status(403).json({ error: 'Admin access required' });
    return false;
  }
  return true;
}

function actorIdentity(req, config) {
  const userKey = resolveUserKey(req, config);
  const sessionUser = getSessionUser(req);
  return {
    userKey,
    name: sessionUser?.name || sessionUser?.email || userKey || '',
    isInstructor: resolveIsAdmin(req, config)
  };
}

/** Resolve which student's lesson progress the caller may view/edit. */
function resolveLessonProgressTarget(req, res, config) {
  const actor = actorIdentity(req, config);
  if (!actor.userKey) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  const requested = String(req.query.user_key || req.query.user || req.body?.user_key || req.body?.userKey || '')
    .trim();
  if (!requested || requested === actor.userKey) {
    return { ...actor, targetUserKey: actor.userKey };
  }
  if (!actor.isInstructor) {
    res.status(403).json({ error: 'Learners can only access their own lesson progress' });
    return null;
  }
  if (!isValidUserKey(requested)) {
    res.status(400).json({ error: 'invalid user_key' });
    return null;
  }
  return { ...actor, targetUserKey: requested };
}

/** Bank / source question number for QA ordering (commercial_written_042 → 42). */
export function cardQuestionNumber(card) {
  const id = String(card?.id || '');
  const idMatch = id.match(/_(\d+)$/);
  if (idMatch) return Number(idMatch[1]);
  const source = String(card?.source || '');
  const srcMatch = source.match(/#\s*(\d+)/);
  if (srcMatch) return Number(srcMatch[1]);
  return Number.POSITIVE_INFINITY;
}

export function registerGliderApi(app, { store, config }) {
  app.get('/api/field-weather', async (_req, res) => {
    try {
      const payload = await getFieldWeather({
        stationId: config.fieldMetar?.stationId,
        cacheTtlMs: config.fieldMetar?.cacheTtlMs,
        fieldElevationFt: config.fieldMetar?.fieldElevationFt,
        declinationDegEast: config.fieldMetar?.declinationDegEast,
        calmWindKt: config.fieldMetar?.calmWindKt,
        highCrosswindKt: config.fieldMetar?.highCrosswindKt
      });
      // Short browser cache; server already memoizes ~90s.
      res.setHeader('Cache-Control', 'private, max-age=30');
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        reason: 'server_error',
        label: config.fieldMetar?.stationId || 'METAR',
        disclaimer: 'Informational only — not an official weather briefing.',
        message: err?.message || 'Field weather failed'
      });
    }
  });

  async function listCoursesWithCounts(req) {
    const tracks = await store.listTracks();
    const hideInstructor = denyInstructorOnlyLesson(req);
    const blocked = hideInstructor ? await instructorOnlyIds() : null;
    return Promise.all(
      tracks.map(async (t) => {
        let cards = await store.listCards({ trackId: t.id });
        if (hideInstructor && blocked && t.id === 'lessons') {
          cards = cards.filter((card) => !blocked.has(lessonIdFromTopic(card.topic_id)));
        }
        return { ...t, card_count: cards.length };
      })
    );
  }

  async function instructorOnlyIds() {
    const index = await loadLessonPlanIndex();
    return instructorOnlyLessonIdSet(index);
  }

  function denyInstructorOnlyLesson(req) {
    return !resolveIsAdmin(req, config);
  }

  app.get('/api/lesson-quizzes', async (req, res) => {
    try {
      const content = await loadLessonQuizContent({
        includeInstructorOnly: resolveIsAdmin(req, config)
      });
      res.json({
        track: content.track.id,
        lessons: content.catalog,
        lesson_count: content.lessonCount,
        question_count: content.questionCount
      });
    } catch (error) {
      res.status(500).json({ error: error.message || String(error) });
    }
  });


  app.get('/api/presentations', async (req, res) => {
    try {
      const isInstructor = resolveIsAdmin(req, config);
      const catalog = await listPresentationSummaries();
      const visible = [];
      for (const summary of catalog.presentations || []) {
        const gate = await denyPresentationForViewer(summary.id, { isInstructor });
        if (gate.missing || gate.forbidden) continue;
        visible.push(summary);
      }
      res.json({ presentations: visible, count: visible.length });
    } catch (error) {
      res.status(500).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/presentations/:id', async (req, res) => {
    try {
      const isInstructor = resolveIsAdmin(req, config);
      const gate = await denyPresentationForViewer(req.params.id, { isInstructor });
      if (gate.missing) {
        res.status(404).json({ error: 'presentation not found' });
        return;
      }
      if (gate.forbidden) {
        res.status(404).json({ error: 'presentation not found' });
        return;
      }
      res.json({ presentation: gate.presentation });
    } catch (error) {
      res.status(500).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/lesson-plans', async (req, res) => {
    try {
      const payload = await listLessonPlanSummaries();
      res.json(
        filterLessonCatalogForViewer(payload, { isInstructor: resolveIsAdmin(req, config) })
      );
    } catch (error) {
      res.status(500).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/lesson-plans/:id', async (req, res) => {
    try {
      const lesson = await getLessonPlan(req.params.id);
      if (!lesson || (isInstructorOnlyLesson(lesson) && denyInstructorOnlyLesson(req))) {
        res.status(404).json({ error: 'lesson not found' });
        return;
      }
      res.json({ lesson });
    } catch (error) {
      res.status(500).json({ error: error.message || String(error) });
    }
  });

  // --- Pre-solo exam (§61.87(b)); one attempt until admin reset ---

  app.get('/api/pre-solo-exam', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const bank = await loadPreSoloExamBank();
      const attempt = await store.getPreSoloExamAttempt(target.targetUserKey);
      const summary = attemptSummary(attempt);
      res.json({
        lesson_id: PRE_SOLO_LESSON_ID,
        title: bank.title,
        description: bank.description,
        question_count: bank.question_count,
        pass_percent: bank.pass_percent,
        can_take: !attempt,
        can_reset: target.isInstructor,
        viewing_user_key: target.targetUserKey,
        actor_user_key: target.userKey,
        acting_for_other: target.isInstructor && target.targetUserKey !== target.userKey,
        attempt: summary,
        score_label: summary?.score_label || null
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/pre-solo-exam/questions', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const attempt = await store.getPreSoloExamAttempt(target.targetUserKey);
      if (attempt) {
        res.status(409).json({
          error: 'pre-solo exam already submitted',
          attempt: attemptSummary(attempt)
        });
        return;
      }
      // Learner takes their own exam; instructors may start for the selected learner.
      if (target.targetUserKey !== target.userKey && !target.isInstructor) {
        res.status(403).json({ error: 'Only the learner (or an instructor acting for them) may start the pre-solo exam' });
        return;
      }
      const bank = await loadPreSoloExamBank();
      res.json({
        lesson_id: PRE_SOLO_LESSON_ID,
        title: bank.title,
        pass_percent: bank.pass_percent,
        question_count: bank.question_count,
        viewing_user_key: target.targetUserKey,
        questions: questionsForTake(bank)
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/pre-solo-exam/submit', async (req, res) => {
    try {
      if (refuseCrossSiteWrite(req, res)) return;
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      if (target.targetUserKey !== target.userKey && !target.isInstructor) {
        res.status(403).json({ error: 'Only the learner (or an instructor acting for them) may submit the pre-solo exam' });
        return;
      }
      const bank = await loadPreSoloExamBank();
      const graded = gradePreSoloExam(bank, req.body?.answers || {});
      const saved = await store.savePreSoloExamAttempt(target.targetUserKey, {
        ...graded,
        submitted_at: new Date().toISOString()
      });
      res.status(201).json({
        attempt: attemptSummary(saved),
        review: attemptReviewPayload(saved)
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/pre-solo-exam/review', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const attempt = await store.getPreSoloExamAttempt(target.targetUserKey);
      if (!attempt) {
        res.status(404).json({ error: 'no pre-solo exam attempt' });
        return;
      }
      res.json({ review: attemptReviewPayload(attempt) });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/pre-solo-exam/reset', async (req, res) => {
    try {
      if (refuseCrossSiteWrite(req, res)) return;
      if (!requireAdmin(req, res, config)) return;
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const result = await store.resetPreSoloExamAttempt(target.targetUserKey, {
        resetBy: target.userKey
      });
      res.json({
        ok: true,
        cleared: result.cleared,
        user_key: result.user_key,
        reset_by: result.reset_by,
        previous: attemptSummary(result.previous)
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  // --- Per-learner lesson progress (instructors = is_admin app role) ---
  // Learner picker lists every signed-in member, including co-admins.

  app.get('/api/lesson-progress/students', async (req, res) => {
    try {
      if (!requireAdmin(req, res, config)) return;
      const students = await store.listLessonStudents();
      res.json({ students });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/lesson-progress', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const progress = await store.listLessonProgressForUser(target.targetUserKey);
      const index = await listLessonPlanSummaries();
      const visible = filterLessonCatalogForViewer(index, {
        isInstructor: target.isInstructor
      });
      const allowed = new Set((visible.lessons || []).map((lesson) => lesson.id));
      const filteredProgress = target.isInstructor
        ? progress
        : Object.fromEntries(Object.entries(progress || {}).filter(([id]) => allowed.has(id)));
      const areas = areaProgressCounts(visible.lessons || [], filteredProgress);
      res.json({
        user_key: target.targetUserKey,
        is_instructor_view: target.isInstructor,
        aging_days: LESSON_DONE_AGING_DAYS,
        statuses: LESSON_STATUSES,
        progress: filteredProgress,
        areas
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/lesson-progress/:lessonId', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const lesson = await getLessonPlan(req.params.lessonId);
      if (!lesson || (isInstructorOnlyLesson(lesson) && !target.isInstructor)) {
        res.status(404).json({ error: 'lesson not found' });
        return;
      }
      const detail = await store.getLessonProgress(target.targetUserKey, req.params.lessonId, {
        isInstructor: target.isInstructor
      });
      res.json({
        user_key: target.targetUserKey,
        is_instructor_view: target.isInstructor,
        aging_days: LESSON_DONE_AGING_DAYS,
        lesson: { id: lesson.id, title: lesson.title, area: lesson.area, task: lesson.task },
        ...detail
      });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.put('/api/lesson-progress/:lessonId', async (req, res) => {
    try {
      if (!requireAdmin(req, res, config)) return;
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const lesson = await getLessonPlan(req.params.lessonId);
      if (!lesson) {
        res.status(404).json({ error: 'lesson not found' });
        return;
      }
      const actor = actorIdentity(req, config);
      const progress = await store.setLessonProgressStatus(
        target.targetUserKey,
        req.params.lessonId,
        req.body?.status,
        { actorKey: actor.userKey, actorName: actor.name }
      );
      const detail = await store.getLessonProgress(target.targetUserKey, req.params.lessonId, {
        isInstructor: true
      });
      res.json({ ok: true, progress, notes: detail.notes, history: detail.history });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/lesson-progress/:lessonId/notes', async (req, res) => {
    try {
      const target = resolveLessonProgressTarget(req, res, config);
      if (!target) return;
      const lesson = await getLessonPlan(req.params.lessonId);
      if (!lesson) {
        res.status(404).json({ error: 'lesson not found' });
        return;
      }
      const actor = actorIdentity(req, config);
      const authorRole = actor.isInstructor ? 'instructor' : 'student';
      if (!actor.isInstructor && target.targetUserKey !== actor.userKey) {
        res.status(403).json({ error: 'Learners can only add notes on their own lessons' });
        return;
      }
      const note = await store.addLessonNote(target.targetUserKey, req.params.lessonId, {
        authorKey: actor.userKey,
        authorName: actor.name,
        authorRole,
        body: req.body?.body ?? req.body?.note,
        sharedWithStudent: Boolean(req.body?.shared_with_student ?? req.body?.sharedWithStudent)
      });
      res.status(201).json({ ok: true, note });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.patch('/api/lesson-progress/notes/:noteId', async (req, res) => {
    try {
      if (!requireAdmin(req, res, config)) return;
      const shared = Boolean(req.body?.shared_with_student ?? req.body?.sharedWithStudent);
      const note = await store.setLessonNoteShared(req.params.noteId, shared, {
        actorIsInstructor: true
      });
      if (!note) {
        res.status(404).json({ error: 'note not found' });
        return;
      }
      res.json({ ok: true, note });
    } catch (error) {
      const status = Number(error?.status) || 500;
      res.status(status).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/tracks', async (req, res) => {
    const tracks = await listCoursesWithCounts(req);
    res.json({ tracks });
  });

  app.get('/api/courses', async (req, res) => {
    const courses = await listCoursesWithCounts(req);
    res.json({ courses, tracks: courses });
  });

  app.get('/api/topics', async (req, res) => {
    let topics = await store.listTopics(req.query.track || undefined);
    if (String(req.query.track || '') === 'lessons' && denyInstructorOnlyLesson(req)) {
      const blocked = await instructorOnlyIds();
      topics = topics.filter((topic) => !blocked.has(lessonIdFromTopic(topic.id)));
    }
    res.json({ topics });
  });

  app.get('/api/cards/:cardId', async (req, res) => {
    const card = await store.getCard(req.params.cardId);
    if (!card || (card.hidden && !resolveIsAdmin(req, config))) {
      return res.status(404).json({ error: 'card not found' });
    }
    if (denyInstructorOnlyLesson(req) && Array.isArray(card.tags) && card.tags.includes('instructor_only')) {
      return res.status(404).json({ error: 'card not found' });
    }
    if (denyInstructorOnlyLesson(req) && String(card.track_id || '') === 'lessons') {
      const blocked = await instructorOnlyIds();
      if (blocked.has(lessonIdFromTopic(card.topic_id))) {
        return res.status(404).json({ error: 'card not found' });
      }
    }
    res.json({ card });
  });

  app.get('/api/cards', async (req, res) => {
    const hasFigureRaw = String(req.query.has_figure || '').trim().toLowerCase();
    let hasFigure;
    if (['1', 'true', 'yes', 'only'].includes(hasFigureRaw)) hasFigure = true;
    else if (['0', 'false', 'no', 'none'].includes(hasFigureRaw)) hasFigure = false;
    const includeHiddenRaw = String(req.query.include_hidden || '').trim().toLowerCase();
    const wantHidden = ['1', 'true', 'yes'].includes(includeHiddenRaw);
    if (wantHidden && !resolveIsAdmin(req, config)) {
      return res.status(403).json({ error: 'Admin access required to include hidden cards' });
    }
    const limitRaw = Number(req.query.limit);
    let cards = await store.listCards({
      trackId: req.query.track || undefined,
      topicId: req.query.topic || undefined,
      q: req.query.q || undefined,
      hasFigure,
      includeHidden: wantHidden,
      limit: Number.isFinite(limitRaw) ? limitRaw : undefined
    });
    if (denyInstructorOnlyLesson(req)) {
      const blocked = await instructorOnlyIds();
      cards = cards.filter((card) => {
        if (Array.isArray(card.tags) && card.tags.includes('instructor_only')) return false;
        if (String(card.track_id || '') !== 'lessons') return true;
        return !blocked.has(lessonIdFromTopic(card.topic_id));
      });
    }
    res.json({ cards });
  });

  app.post('/api/cards', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      if (typeof store.createCard !== 'function') {
        return res.status(501).json({ error: 'createCard not available' });
      }
      const card = await store.createCard(req.body || {});
      res.status(201).json({ ok: true, card });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/stats', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const stats = await store.stats(uk);
    res.json(stats);
  });

  app.get('/api/progress', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const rows = await store.getProgress(uk);
    res.json({ progress: rows });
  });

  app.get('/api/progress-by-track', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const requested = String(req.query.user || req.query.user_key || '').trim();
    let target = uk;
    if (requested && requested !== uk) {
      if (!/^[a-zA-Z0-9:._@+-]{1,128}$/.test(requested)) {
        res.status(400).json({ error: 'invalid user' });
        return;
      }
      target = requested;
    }
    const tracks = await store.progressByTrack(target);
    let displayName = target === uk ? 'You' : null;
    let picture = null;
    if (target !== uk && typeof store.getProfileByUserKey === 'function') {
      const profile = await store.getProfileByUserKey(target);
      if (profile) {
        displayName = profile.name || profile.email || target;
        picture = profile.picture || null;
      }
    }
    if (!displayName) displayName = target === uk ? 'You' : 'Learner';
    res.json({
      tracks,
      user_key: target,
      is_you: target === uk,
      display_name: displayName,
      picture
    });
  });

  app.get('/api/study', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const trackId = req.query.track || undefined;
    const topicId = req.query.topic || undefined;
    const mode = req.query.mode || 'due'; // due | new | all | weak | difficult | missed
    const sortRaw = String(req.query.sort || 'schedule').toLowerCase();
    const sort = sortRaw === 'number' ? 'number' : 'schedule';
    if (sort === 'number' && !resolveIsAdmin(req, config)) {
      return res.status(403).json({ error: 'Admin access required for sort=number' });
    }
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(500, Math.max(1, Math.floor(limitRaw)))
      : 20;
    const grades = String(req.query.grades || '')
      .split(',')
      .map((g) => g.trim().toLowerCase())
      .filter((g) => ['again', 'hard', 'good', 'easy'].includes(g));
    let cards = await store.listCards({ trackId, topicId });
    if (denyInstructorOnlyLesson(req)) {
      const blocked = await instructorOnlyIds();
      cards = cards.filter((card) => {
        if (Array.isArray(card.tags) && card.tags.includes('instructor_only')) return false;
        if (String(card.track_id || '') !== 'lessons') return true;
        return !blocked.has(lessonIdFromTopic(card.topic_id));
      });
      if (topicId && blocked.has(lessonIdFromTopic(topicId))) {
        return res.json({
          mode,
          sort,
          track: trackId || null,
          topic: topicId || null,
          grades,
          limit,
          matched: 0,
          count: 0,
          cards: []
        });
      }
    }
    const progress = await store.getProgress(uk);
    const byCard = new Map(progress.map((p) => [p.card_id, p]));
    const now = Date.now();

    let deck = cards.map((c) => ({
      ...c,
      progress: byCard.get(c.id) || null
    }));

    if (mode === 'due') {
      deck = deck.filter((c) => {
        const p = c.progress;
        if (!p) return false;
        return new Date(p.due_at).getTime() <= now;
      });
    } else if (mode === 'new') {
      deck = deck.filter((c) => !c.progress);
    } else if (mode === 'weak') {
      deck = deck.filter((c) => progressLooksWeak(c.progress));
    } else if (mode === 'difficult') {
      deck = deck.filter((c) => progressLooksDifficult(c.progress));
    } else if (mode === 'missed') {
      deck = deck.filter((c) => progressLooksMissed(c.progress));
    }

    if (grades.length) {
      const want = new Set(grades);
      deck = deck.filter((c) => want.has(String(c.progress?.last_result || '').toLowerCase()));
    }

    if (String(trackId || '') === 'lessons' && topicId) {
      // A single lesson quiz stays in question order.
      deck.sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));
    } else if (sort === 'number') {
      // Admin QA: walk the bank in source/question-number order.
      deck.sort((a, b) => {
        const an = cardQuestionNumber(a);
        const bn = cardQuestionNumber(b);
        if (an !== bn) return an - bn;
        return String(a.id || '').localeCompare(String(b.id || ''));
      });
    } else {
      // Prefer never-seen, then earliest due
      deck.sort((a, b) => {
        const ap = a.progress ? new Date(a.progress.due_at).getTime() : 0;
        const bp = b.progress ? new Date(b.progress.due_at).getTime() : 0;
        if (!a.progress && b.progress) return -1;
        if (a.progress && !b.progress) return 1;
        return ap - bp;
      });
    }

    res.json({
      mode,
      sort,
      track: trackId || null,
      topic: topicId || null,
      grades,
      limit,
      matched: deck.length,
      count: Math.min(deck.length, limit),
      cards: deck.slice(0, limit)
    });
  });

  app.post('/api/study/:cardId', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const grade = String(req.body?.grade || '').toLowerCase();
    if (!['again', 'hard', 'good', 'easy'].includes(grade)) {
      return res.status(400).json({ error: 'grade must be again|hard|good|easy' });
    }
    const card = await store.getCard(req.params.cardId);
    if (!card) return res.status(404).json({ error: 'card not found' });
    const prev = await store.getProgressOne(uk, card.id);
    const schedule = await store.getStudySchedule();
    const patch = nextProgress(prev, grade, schedule);
    const correct = resolveStudyCorrect({
      card,
      choice: req.body?.choice,
      correct: req.body?.correct,
      grade
    });
    const row = await store.upsertProgress(uk, card.id, patch, { correct });
    const xp = xpForCorrectness(correct);
    const activity = await store.recordAnswer(uk, xp);
    res.json({ progress: row, activity, correct, xp });
  });

  app.get('/api/league', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const daysRaw = Number(req.query.days);
    const days = Number.isFinite(daysRaw) ? daysRaw : 7;
    const summary = await store.leagueSummary(uk, { days });
    res.json(summary);
  });

  app.get('/api/weekly-quiz', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    try {
      const day =
        String(req.query.day || req.query.date || req.query.quiz_date || '').trim() || undefined;
      const quiz = await store.getWeeklyQuizForUser(uk, day);
      res.json(quiz);
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/weekly-quiz-settings', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const question_count = await store.getWeeklyQuizSize();
    res.json({ question_count });
  });

  app.get('/api/admin/weekly-quiz', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const day =
        String(req.query.day || req.query.date || req.query.quiz_date || '').trim() || undefined;
      const quiz = await store.listWeeklyQuizAdmin(day);
      res.json(quiz);
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.put('/api/weekly-quiz-settings', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const raw = req.body?.question_count ?? req.body?.size ?? req.body?.count;
      const question_count = await store.setWeeklyQuizSize(raw);
      res.json({ ok: true, question_count });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/weekly-quiz/reset-scores', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const week = String(req.body?.week || req.query?.week || '').trim() || undefined;
      const result = await store.resetWeeklyQuizScores(week);
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/weekly-quiz/answer', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    try {
      const result = await store.submitWeeklyQuizAnswer(uk, {
        cardId: req.body?.card_id || req.body?.cardId,
        choice: req.body?.choice,
        correct: req.body?.correct,
        quizDate:
          String(req.body?.day || req.body?.date || req.body?.quiz_date || '').trim() || undefined
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      const msg = error.message || String(error);
      const status = msg === 'already answered' ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/weekly-quiz/feedback', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    try {
      const feedback = await store.submitWeeklyQuizFeedback(uk, {
        cardId: req.body?.card_id || req.body?.cardId,
        note: req.body?.note,
        quizDate:
          String(
            req.body?.day || req.body?.date || req.body?.quiz_date || req.body?.week || req.body?.week_start || ''
          ).trim() || undefined
      });
      res.json({ ok: true, feedback });
    } catch (error) {
      const msg = error.message || String(error);
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/admin/weekly-quiz-feedback', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const status = String(req.query.status || 'open').trim() || 'open';
    const feedback = await store.listWeeklyQuizFeedback({
      status,
      limit: Number(req.query.limit) || 100
    });
    res.json({ feedback });
  });

  app.post('/api/admin/weekly-quiz-feedback/:id/resolve', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const feedback = await store.resolveWeeklyQuizFeedback(req.params.id);
      if (!feedback) return res.status(404).json({ error: 'feedback not found' });
      res.json({ ok: true, feedback });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.patch('/api/cards/:cardId', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const card = await store.updateCard(req.params.cardId, req.body || {});
      if (!card) return res.status(404).json({ error: 'card not found' });
      res.json({ ok: true, card });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  /** Soft-delete: hide from study decks without removing the row. */
  app.post('/api/cards/:cardId/hide', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const card = await store.updateCard(req.params.cardId, { hidden: true });
      if (!card) return res.status(404).json({ error: 'card not found' });
      res.json({ ok: true, card });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/cards/:cardId/unhide', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const card = await store.updateCard(req.params.cardId, { hidden: false });
      if (!card) return res.status(404).json({ error: 'card not found' });
      res.json({ ok: true, card });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.get('/api/study-schedule', async (req, res) => {
    if (!requireUserKey(req, res, config)) return;
    const schedule = await store.getStudySchedule();
    res.json({ schedule });
  });

  app.put('/api/study-schedule', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const schedule = await store.setStudySchedule(req.body?.schedule || req.body || {});
      res.json({ ok: true, schedule });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  /**
   * One-shot admin tool: cards whose last grade was Easy become Due now
   * (due_at = now). Does not change last_result. Default scope = all users.
   */
  app.post('/api/admin/progress/reset-easy-to-due', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    try {
      const rawKey = req.body?.user_key ?? req.body?.userKey ?? null;
      const userKey =
        rawKey == null || String(rawKey).trim() === '' ? null : String(rawKey).trim();
      const result = await store.resetEasyLastCardsToDue({ userKey });
      res.json({
        ok: true,
        ...result,
        note:
          'Updated progress rows with last_result=easy so they appear in Study → Due. last_result stays easy; grading Easy again will re-apply the Easy schedule.'
      });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  function assertImportMutationAccess(req, res) {
    if (!requireAdmin(req, res, config)) return false;
    if (config.importPassword) {
      const provided = String(req.header('x-glider-import-password') || req.body?.password || '');
      if (provided !== config.importPassword) {
        res.status(401).json({ error: 'import password required' });
        return false;
      }
    }
    return true;
  }

  app.get('/api/imports', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const imports = await store.listImports();
    res.json({ imports });
  });

  app.post('/api/import', async (req, res) => {
    try {
      if (!assertImportMutationAccess(req, res)) return;
      const payload = parseImportPayload(req.body || {});
      const result = await store.importCards(payload);
      res.json({ ok: true, ...result });
    } catch (error) {
      res.status(400).json({ error: error.message || String(error) });
    }
  });

  app.post('/api/cards/:cardId/flag', async (req, res) => {
    const uk = requireUserKey(req, res, config);
    if (!uk) return;
    const cardId = String(req.params.cardId || '').trim();
    if (!cardId) {
      res.status(400).json({ error: 'cardId required' });
      return;
    }
    const note = String(req.body?.note || '').trim();
    const flag = await store.flagCard(uk, cardId, note);
    if (!flag) {
      res.status(404).json({ error: 'card not found' });
      return;
    }
    res.json({ ok: true, flag });
  });

  app.get('/api/admin/flags', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const status = String(req.query.status || 'open').trim() || 'open';
    const flags = await store.listCardFlags({ status, limit: Number(req.query.limit) || 100 });
    res.json({ flags });
  });

  app.post('/api/admin/flags/:flagId/unflag', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const flag = await store.unflagCard(req.params.flagId);
    if (!flag) {
      res.status(404).json({ error: 'Open flag not found' });
      return;
    }
    res.json({ ok: true, flag });
  });

  app.get('/api/admin/users', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const users = await store.listUsers();
    res.json({ users });
  });

  app.patch('/api/admin/users/:googleSub', async (req, res) => {
    if (!requireAdmin(req, res, config)) return;
    const googleSub = String(req.params.googleSub || '').trim();
    if (!googleSub) {
      res.status(400).json({ error: 'googleSub required' });
      return;
    }
    const isAdmin = Boolean(req.body?.is_admin ?? req.body?.isAdmin);
    const me = getSessionUser(req);
    if (me?.sub && me.sub === googleSub && !isAdmin) {
      res.status(400).json({ error: 'You cannot remove your own admin access' });
      return;
    }
    const users = await store.listUsers();
    const target = users.find((u) => u.google_sub === googleSub);
    if (!target) {
      res.status(404).json({ error: 'user not found' });
      return;
    }
    if (target.is_admin && !isAdmin) {
      const adminCount = users.filter((u) => u.is_admin).length;
      if (adminCount <= 1) {
        res.status(400).json({ error: 'At least one admin is required' });
        return;
      }
    }
    const user = await store.setUserAdmin(googleSub, isAdmin);
    if (!user) {
      res.status(404).json({ error: 'user not found' });
      return;
    }
    res.json({ ok: true, user });
  });
}
