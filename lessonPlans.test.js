import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getLessonPlan,
  listLessonPlanFiles,
  listLessonPlanSummaries,
  loadLessonPlanIndex
} from './src/lessonPlans.js';

test('lesson plan index lists 32 Area VII–XII lessons', async () => {
  const index = await loadLessonPlanIndex({ force: true });
  assert.equal(index.count, 32);
  assert.equal(index.lessons.length, 32);
  assert.equal(index.areas.length, 6);
  assert.ok(index.verification_notes.length >= 8);
  assert.match(index.description || '', /teaching/i);
  assert.equal(index.area_iv_note, undefined);
  assert.doesNotMatch(JSON.stringify(index.verification_notes), /DPE|checkride|Area IV Task/i);
});

test('listLessonPlanSummaries groups by area and exposes task codes', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  assert.equal(payload.count, 32);
  const vii = payload.areas.find((a) => a.area === 'VII');
  assert.ok(vii);
  assert.equal(vii.lesson_ids.length, 20);
  const first = payload.lessons.find((l) => l.id === 'vii-a-aerotow-before-takeoff-check');
  assert.ok(first);
  assert.equal(first.task, 'A');
  assert.match(first.pts_task, /Area VII Task A/);
});

test('getLessonPlan returns structured sections and common errors', async () => {
  const lesson = await getLessonPlan('viii-a-fundamentals-straight-glides', { force: true });
  assert.ok(lesson);
  assert.equal(lesson.area, 'VIII');
  assert.equal(lesson.task, 'A');
  assert.ok(lesson.instructor_affirmation.includes('pitch'));
  assert.ok(lesson.student_objective.length > 10);
  assert.ok(lesson.objective_and_completion_standard.includes('Private PTS'));
  assert.ok(Array.isArray(lesson.common_errors));
  assert.ok(lesson.common_errors.length >= 2);
  assert.ok(lesson.common_errors[0].cue);
  assert.ok(lesson.common_errors[0].cause);
  assert.ok(lesson.common_errors[0].correction);
  assert.ok(lesson.teaching_aid);
  assert.ok(lesson.understanding_check);
  assert.ok(lesson.references.length >= 2);
  assert.match(lesson.pts_task, /VIII Task A/);
});

test('getLessonPlan rejects missing and unsafe ids', async () => {
  assert.equal(await getLessonPlan('does-not-exist'), null);
  assert.equal(await getLessonPlan('../index'), null);
  assert.equal(await getLessonPlan(''), null);
});

test('content directory has index plus one file per lesson', async () => {
  const files = await listLessonPlanFiles();
  assert.ok(files.includes('index.json'));
  const lessonFiles = files.filter((f) => f !== 'index.json' && f !== 'area-intros.json');
  assert.equal(lessonFiles.length, 32);
});
