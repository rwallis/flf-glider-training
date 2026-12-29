import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  filterLessonCatalogForViewer,
  getLessonPlan,
  isInstructorOnlyLesson,
  listLessonPlanFiles,
  listLessonPlanSummaries,
  loadLessonPlanIndex
} from './src/lessonPlans.js';
import {
  LESSON_SECTION_TITLES,
  cleanObjectiveText,
  isRestructuredLesson,
  schedulePartLabel,
  teachingSequenceParts,
  toRestructuredLesson
} from './src/lessonPlanFormat.js';
import { parseLesson, parseSchedule } from './scripts/build-cfi-g-lesson-plans.mjs';

const EXPECTED_TITLES = [
  '1. Affirmation',
  '2. Objective',
  '3. Schedule',
  '4. Equipment, Setup and Safety',
  '5. Instructor Actions',
  '6. Learner Actions',
  '7. Completion Standards',
  '8. Common Errors',
  '9. Teaching Aid and Understanding Check',
  '10. References',
  '11. Notes Log'
];

async function allLessons() {
  const index = await loadLessonPlanIndex({ force: true });
  const out = [];
  for (const summary of index.lessons) {
    out.push(await getLessonPlan(summary.id, { force: true }));
  }
  return out;
}

const EXPECTED_INDEX_FOLDS = [
  ['I', 'Preflight preparation', 6],
  ['II', 'Preflight procedures', 4],
  ['III', 'Airport and gliderport operations', 3],
  ['IV-AT', 'Launches — Aerotow', 7],
  ['IV-GT', 'Launches — Ground tow', 3],
  ['IV-SL', 'Launches — Self-launch', 7],
  ['IV-LD', 'Landings', 3],
  ['V', 'Performance airspeeds', 2],
  ['VI', 'Soaring techniques', 3],
  ['VII', 'Performance maneuvers', 3],
  ['VIII', 'Navigation', 2],
  ['IX', 'Slow flight and stalls', 2],
  ['X', 'Emergency operations', 2],
  ['FLF', 'FLF practice', 9],
  ['XIII', 'Instructor Lessons', 9]
];

function catalogLessonOrder(payload) {
  return (payload.areas || []).flatMap((a) => a.lesson_ids || []);
}

function foldOf(payload, lessonId) {
  return (payload.areas || []).find((a) => (a.lesson_ids || []).includes(lessonId));
}

test('lesson plan index lists 64 lessons in Private PTS folds', async () => {
  const index = await loadLessonPlanIndex({ force: true });
  assert.equal(index.count, 65);
  assert.equal(index.lessons.length, 65);
  assert.equal(index.areas.length, EXPECTED_INDEX_FOLDS.length);
  assert.deepEqual(
    index.areas.map((a) => [a.area, a.area_title, a.lesson_ids.length]),
    EXPECTED_INDEX_FOLDS
  );
  assert.equal(index.index_organization_pts, 'FAA-S-8081-22');
  assert.ok(index.verification_notes.length >= 8);
  assert.match(index.description || '', /Private Pilot Practical Test Standards/i);
  assert.equal(index.area_iv_note, undefined);
  assert.doesNotMatch(JSON.stringify(index.verification_notes), /DPE|checkride|Area IV Task/i);
  const allFoldIds = catalogLessonOrder(index);
  assert.equal(allFoldIds.length, 65);
  assert.equal(new Set(allFoldIds).size, 65);
  assert.equal(foldOf(index, 'flf-pre-solo-exam')?.area, 'FLF');
});

test('listLessonPlanSummaries groups by area and exposes task codes', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  assert.equal(payload.count, 65);
  const aero = payload.areas.find((a) => a.area === 'IV-AT');
  assert.ok(aero);
  assert.equal(aero.lesson_ids.length, 7);
  const xiii = payload.areas.find((a) => a.area === 'XIII');
  assert.ok(xiii);
  assert.equal(xiii.lesson_ids.length, 9);
  assert.equal(xiii.area_title, 'Instructor Lessons');
  const first = payload.lessons.find((l) => l.id === 'vii-a-aerotow-before-takeoff-check');
  assert.ok(first);
  assert.equal(first.task, 'A');
  assert.match(first.pts_task, /Area VII Task A/);
  assert.deepEqual(
    payload.section_order.map((s) => `${s.number}. ${s.title}`),
    EXPECTED_TITLES
  );
});

test('section titles follow the requested order and naming', () => {
  assert.deepEqual(LESSON_SECTION_TITLES, EXPECTED_TITLES);
});

test('every lesson is stored in the eleven-section structure', async () => {
  const lessons = await allLessons();
  assert.equal(lessons.length, 65);
  for (const lesson of lessons) {
    assert.ok(isRestructuredLesson(lesson), `${lesson.id} not restructured`);
    assert.deepEqual(lesson.section_order, [
      'affirmation',
      'objective',
      'schedule',
      'equipment_setup_safety',
      'instructor_actions',
      'student_actions',
      'completion_standards',
      'common_errors',
      'teaching_aid_and_understanding_check',
      'references',
      'notes_log'
    ]);
    assert.equal(lesson.affirmation, lesson.instructor_affirmation, `${lesson.id} affirmation kept`);
    assert.ok(lesson.affirmation.length > 10, `${lesson.id} affirmation`);
    assert.ok(lesson.objective.includes(lesson.student_objective), `${lesson.id} objective`);
    assert.ok(lesson.equipment_setup_safety.includes(lesson.setup_and_safety), `${lesson.id} setup kept`);
    assert.equal(lesson.instructor_actions, lesson.teaching_sequence, `${lesson.id} sequence kept`);
    assert.ok(lesson.student_actions.length > 40, `${lesson.id} student actions`);
    assert.ok(lesson.completion_standards.length > 20, `${lesson.id} completion standards`);
    assert.ok(lesson.common_errors.length >= 2, `${lesson.id} common errors`);
    assert.ok(lesson.teaching_aid, `${lesson.id} aid`);
    assert.ok(lesson.understanding_check, `${lesson.id} check`);
    assert.ok(lesson.references.length >= 2, `${lesson.id} references`);
    assert.match(lesson.notes_log, /Notes|notes/);
  }
});

test('every schedule is timed, sums to its total, and ends with flight and postflight', async () => {
  for (const lesson of await allLessons()) {
    const s = lesson.schedule;
    assert.ok(Array.isArray(s) && s.length >= 3, `${lesson.id} schedule`);
    assert.equal(s[0].item, 'Discussion', `${lesson.id} starts with Discussion`);
    assert.equal(s[s.length - 2].item, 'Flight Lesson', `${lesson.id} flight lesson`);
    assert.equal(s[s.length - 1].item, 'Postflight discussion', `${lesson.id} ends with postflight`);
    for (const item of s) {
      const groundFlightZero =
        item.item === 'Flight Lesson' &&
        item.minutes === 0 &&
        (lesson.planned_flight_minutes === 0 || /not applicable/i.test(item.detail || ''));
      assert.ok(
        Number.isInteger(item.minutes) && (item.minutes > 0 || groundFlightZero),
        `${lesson.id} minutes`
      );
      assert.ok(item.item.length > 2, `${lesson.id} label`);
    }
    const sum = s.reduce((acc, item) => acc + item.minutes, 0);
    assert.equal(sum, lesson.schedule_total_minutes, `${lesson.id} total`);
    assert.equal(s[s.length - 2].minutes, lesson.planned_flight_minutes, `${lesson.id} flight time`);
    if (lesson.planned_flight_minutes === 0) {
      assert.equal(lesson.planned_flight_minutes, 0);
      assert.match(s[s.length - 2].detail || '', /Not applicable/);
    } else if (lesson.id === 'vii-ground-handling') {
      assert.equal(lesson.planned_flight_minutes, 15);
      assert.match(s[s.length - 2].detail || '', /Ground-handling practice/);
    } else if (lesson.id === 'vii-visual-signals' || lesson.id === 'vii-radio-atc-light-signals') {
      assert.equal(lesson.planned_flight_minutes, 15);
    } else {
      assert.ok(lesson.planned_flight_minutes >= 20 && lesson.planned_flight_minutes <= 45);
    }
    assert.ok(sum >= 40 && sum <= 80, `${lesson.id} total ${sum} sensible`);
  }
});

test('Objective sections carry no "Learner/Student objective" label or repeated paragraphs', async () => {
  for (const lesson of await allLessons()) {
    assert.doesNotMatch(lesson.objective, /student objective/i, `${lesson.id} label removed`);
    assert.doesNotMatch(lesson.objective, /^\s*(?:\*\*)?(?:lesson |learning )?objective\s*:/im, `${lesson.id}`);
    assert.ok(lesson.objective.startsWith(lesson.student_objective), `${lesson.id} objective text kept`);
    const paragraphs = lesson.objective.split(/\n{2,}/).map((p) => p.replace(/\W+/g, ' ').trim().toLowerCase());
    assert.equal(new Set(paragraphs).size, paragraphs.length, `${lesson.id} no repeated paragraph`);
  }
  const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Student objective:/);
  assert.doesNotMatch(html, /Learner objective:/);
});

test('cleanObjectiveText removes labels, heading lines, and duplicate paragraphs', () => {
  assert.equal(
    cleanObjectiveText('**Student objective:** Track a landmark.\n\n**Objective:** Track a landmark.\n\nObjective\n\nHold speed.'),
    'Track a landmark.\n\nHold speed.'
  );
  assert.equal(cleanObjectiveText('Lesson objective: Fly safe turns.'), 'Fly safe turns.');
  assert.equal(cleanObjectiveText('Track a landmark.\n\nHold speed.'), 'Track a landmark.\n\nHold speed.');
  assert.equal(cleanObjectiveText(''), '');
});

test('Objective text stored with the old label is cleaned when the lesson is mapped', () => {
  const stored = {
    id: 'x',
    schedule_version: 2,
    schedule: [],
    student_objective: 'Track a landmark.',
    objective: '**Student objective:** Track a landmark.\n\nHold speed.'
  };
  assert.equal(toRestructuredLesson(stored).objective, 'Track a landmark.\n\nHold speed.');
});

test('getLessonPlan returns structured sections and common errors', async () => {
  const lesson = await getLessonPlan('viii-a-fundamentals-straight-glides', { force: true });
  assert.ok(lesson);
  assert.equal(lesson.area, 'VIII');
  assert.equal(lesson.task, 'A');
  assert.ok(lesson.instructor_affirmation.includes('pitch'));
  assert.ok(lesson.student_objective.length > 10);
  assert.ok(lesson.objective_and_completion_standard.includes('Private PTS'));
  assert.ok(lesson.completion_standards.includes('Private PTS'));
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

test('aerotow abnormal occurrences teaches simulator practice below 200 feet', async () => {
  const lesson = await getLessonPlan('vii-g-aerotow-abnormal-occurrences', { force: true });
  const text = [
    lesson.instructor_actions,
    lesson.student_actions,
    lesson.completion_standards,
    lesson.teaching_aid,
    lesson.understanding_check,
    lesson.setup_and_safety,
    ...(lesson.references || [])
  ].join('\n');
  assert.match(text, /simulator/i);
  assert.match(text, /below about 200|below-~200|below ~200/i);
  assert.match(text, /land ahead/i);
  assert.match(text, /nose/i);
  assert.ok(
    (lesson.schedule || []).some((row) => /Simulator/i.test(row.item || ''))
  );
});

test('aerotow slack line lesson teaches outside rudder recovery', async () => {
  const slack = await getLessonPlan('vii-d-aerotow-slack-line', { force: true });
  const text = [
    slack.instructor_actions,
    slack.student_actions,
    slack.completion_standards,
    slack.teaching_aid,
    slack.understanding_check,
    ...(slack.references || [])
  ].join('\n');
  assert.match(text, /outside rudder/i);
  assert.match(text, /yaw away from the bow|outside of the slack/i);
  assert.match(text, /skid/i);
  assert.match(text, /gfh_chapter_7\.pdf/i);
  assert.match(text, /gfh_chapter_8\.pdf/i);
  assert.ok(slack.common_errors.some((e) => /outside rudder|Pulls or climbs|Rudder into the bow/i.test(e.cue + e.correction)));
  assert.ok(
    (slack.schedule || []).some((row) => /Outside rudder/i.test(row.item || ''))
  );
});

test('thermal soaring affirmation keeps landable outs altitude-dependent', async () => {
  const lesson = await getLessonPlan('x-a-soaring-thermal-soaring', { force: true });
  assert.match(lesson.affirmation, /within reach for this height/i);
  assert.match(lesson.affirmation, /see the gliders|join their turn/i);
  assert.doesNotMatch(lesson.affirmation, /always leave a landable field under the circle/i);
  const text = [
    lesson.objective,
    lesson.instructor_actions,
    lesson.student_actions,
    lesson.setup_and_safety,
    lesson.equipment_setup_safety,
    lesson.understanding_check,
    ...(lesson.common_errors || []).map((e) => `${e.cue} ${e.correction}`),
    ...(lesson.references || [])
  ].join('\n');
  assert.match(text, /within (easy )?reach|for this (height|altitude)/i);
  assert.match(text, /same (way|direction)|first glider sets/i);
  assert.match(text, /clear of their path|cut(s|ting)? (ahead|into)/i);
  assert.match(text, /leave.*(lose|sight|integrate)|lose sight/i);
  assert.match(text, /radio/i);
  assert.match(text, /91\.113|see-and-avoid/i);
  assert.match(text, /gfh_chapter_10\.pdf/i);
  assert.match(text, /FLF practice/i);
  assert.doesNotMatch(text, /always leave a landable field under the circle/i);
});

test('speed-to-fly lesson links the in-app 2-33 dynamic polar', async () => {
  const lesson = await getLessonPlan('ix-b-performance-airspeeds-speed-to-fly', { force: true });
  const text = [
    lesson.objective,
    lesson.instructor_actions,
    lesson.student_actions,
    lesson.teaching_aid,
    lesson.equipment_setup_safety,
    ...(lesson.references || [])
  ].join('\n');
  assert.match(text, /\/aircraft\/sgs-233/);
  assert.match(text, /dynamic polar/i);
  assert.match(text, /MacCready/i);
  assert.ok(
    (lesson.references || []).some((r) => /\/aircraft\/sgs-233/.test(r) && /polar/i.test(r))
  );
});

test('ground tow normal takeoff teaches pitch ladder, GFH profile, and auto-tow brief', async () => {
  const lesson = await getLessonPlan('vii-i-ground-tow-normal-and-crosswind-takeoff', { force: true });
  const text = [
    lesson.objective,
    lesson.instructor_actions,
    lesson.student_actions,
    lesson.completion_standards,
    lesson.teaching_aid,
    lesson.understanding_check,
    ...(lesson.references || [])
  ].join('\n');
  assert.match(text, /15°.?at 50|15° at 50/i);
  assert.match(text, /30°.?at 100|30° at 100/i);
  assert.match(text, /45°.?at 200|45° at 200/i);
  assert.match(text, /Soaring Flight Manual/i);
  assert.match(text, /not GFH|not in GFH|not from the GFH|—not GFH/i);
  assert.match(text, /200 feet|200 ft/i);
  assert.match(text, /75–100|75-100/);
  assert.match(text, /auto-tow driver|auto tow driver/i);
  assert.match(text, /land ahead when low/i);
  assert.doesNotMatch(text, /50\/150\/400/);
  assert.match(text, /gfh_chapter_7\.pdf/i);
  assert.match(text, /gfh_chapter_8\.pdf/i);
  assert.match(text, /Fig\.?\s*7-21|Figure 7-21/i);
  assert.match(text, /automobile tow speed|car-tow speed|car tow speed/i);
  assert.match(text, /69 mph/);
  assert.match(text, /44 mph/);
  assert.match(text, /safety factor/i);
  assert.match(text, /not the glider|separate from glider ASI|≠ glider ASI|not the glider’s indicated/i);
  assert.match(text, /2-33 GFM|Flight Limits|Winch or Auto Tows/i);
  assert.ok((lesson.schedule || []).some((row) => /auto-tow driver/i.test(row.item || '')));
  assert.ok((lesson.schedule || []).some((row) => /cable-break response per GFH/i.test(row.item || '')));
  assert.ok((lesson.schedule || []).some((row) => /automobile tow-speed|tow-speed calculation/i.test(row.item || '')));
  const before = await getLessonPlan('vii-h-ground-tow-before-takeoff-check', { force: true });
  assert.match(
    [before.objective, before.instructor_actions, before.completion_standards].join('\n'),
    /75–100|75-100/
  );
});

test('earlier requested lesson edits survive the restructure', async () => {
  const landing = await getLessonPlan('vii-r-landings-normal-and-crosswind-landing', { force: true });
  const cues = landing.common_errors.map((e) => e.cue);
  assert.ok(cues.some((c) => /Late wind awareness on base/.test(c)));
  assert.ok(cues.some((c) => /Overshoots centerline/.test(c)));
  assert.ok(cues.some((c) => /Too low on final in a headwind/.test(c)));
  assert.ok(cues.some((c) => /Touches down still crabbed/.test(c)));
  assert.ok(cues.some((c) => /Wing-low too much/.test(c)));
  assert.ok(cues.some((c) => /Weathervanes on rollout/.test(c)));
  assert.equal(landing.common_errors.length, 11);
  const landingText = [
    landing.instructor_actions,
    landing.student_actions,
    landing.completion_standards,
    landing.teaching_aid,
    landing.understanding_check,
    ...(landing.references || [])
  ].join('\n');
  assert.match(landingText, /crab into the wind to maintain desired path/i);
  assert.match(landingText, /upwind wing/i);
  assert.match(landingText, /opposite rudder/i);
  assert.match(landingText, /\/aircraft\/sgs-233-flight-erection-maintenance-manual\.pdf/i);
  assert.match(landingText, /gfh_chapter_7\.pdf/i);
  assert.ok(
    (landing.schedule || []).some((row) => /crab then align vs wing-low/i.test(row.item || ''))
  );

  for (const id of [
    'vii-k-self-launch-engine-starting',
    'vii-l-self-launch-taxiing',
    'vii-m-self-launch-before-takeoff-check',
    'vii-n-self-launch-normal-and-crosswind-takeoff-and-climb',
    'vii-o-self-launch-engine-shutdown-in-flight',
    'vii-p-self-launch-engine-restart-in-flight',
    'vii-q-self-launch-abnormal-occurrences'
  ]) {
    const lesson = await getLessonPlan(id, { force: true });
    assert.doesNotMatch(JSON.stringify(lesson), /not a self-launch glider/);
  }

  const tow = await getLessonPlan('vii-c-aerotow-maintaining-tow-positions', { force: true });
  assert.match(JSON.stringify(tow), /low tow/i);
  assert.match(tow.objective + tow.instructor_actions, /low/i);

  const release = await getLessonPlan('vii-f-aerotow-tow-release', { force: true });
  assert.match(release.affirmation, /normal tension/);

  const details = JSON.parse(await readFile(new URL('./content/card-details.json', import.meta.url), 'utf8'));
  const detailRows = Array.isArray(details) ? details : details.details || Object.values(details);
  const pitch = JSON.stringify(detailRows);
  assert.match(pitch, /15° at 50 ft, 30° at 100 ft, and 45° at 200 ft/);
  assert.match(pitch, /Soaring Flight Manual \(p\. 13-9\)/);
});

test('lesson sources use the new headings in order', async () => {
  const dir = new URL('./content/cfi-g-lessons/source/', import.meta.url);
  const { readdir } = await import('node:fs/promises');
  let blocks = 0;
  for (const name of (await readdir(dir)).filter((n) => n.endsWith('.md') && !n.startsWith('_'))) {
    const md = await readFile(new URL(name, dir), 'utf8');
    assert.doesNotMatch(md, /### \d\. (Objective and completion standard|Setup and safety|Teaching sequence)\n/);
    for (const block of md.split(/\n(?=## )/).filter((b) => b.startsWith('## ') && !b.startsWith('## Lessons'))) {
      blocks += 1;
      const headings = [...block.matchAll(/^### (.+)$/gm)].map((m) => m[1].trim());
      const lesson = parseLesson(block.trim());
      const expectedTitles = lesson.instructor_only
        ? EXPECTED_TITLES.map((t) =>
            t === '6. Learner Actions' ? '6. Instructor Practice Actions' : t
          )
        : EXPECTED_TITLES;
      assert.deepEqual(headings, expectedTitles, `${name}: ${block.slice(0, 60)}`);
      assert.ok(isRestructuredLesson(lesson));
      if (lesson.instructor_only) {
        assert.equal(lesson.student_actions_title, 'Instructor Practice Actions');
      }
    }
  }
  assert.equal(blocks, 64);
});

test('legacy six-section lessons are mapped onto the new structure on read', () => {
  const legacy = {
    id: 'viii-a-fundamentals-straight-glides',
    area: 'VIII',
    title: 'Fundamentals — Straight Glides',
    instructor_affirmation: 'I make pitch the airspeed captain.',
    student_objective: 'Track a landmark at a specified airspeed.',
    objective_and_completion_standard:
      '**Private PTS:** heading **±10°**, airspeed **±10 knots**.\n\n**2-33 teaching speeds:** best glide ~50 mph dual.',
    setup_and_safety: '- Clear area; pick a prominent landmark.',
    teaching_sequence: '1. Explain pitch ↔ IAS.\n2. Demonstrate brake effect.\n3. Student flies/trims.',
    common_errors: [{ cue: 'Never trims', cause: 'Busy hands', correction: 'Trim until pressure free' }],
    teaching_aid: 'Landmark on sectional.',
    understanding_check: '“Hold 55 mph”',
    references: ['GFH Ch. 7', 'PTS VIII.A']
  };
  const mapped = toRestructuredLesson(legacy);
  assert.ok(isRestructuredLesson(mapped));
  assert.equal(mapped.affirmation, legacy.instructor_affirmation);
  assert.ok(mapped.objective.includes('best glide ~50 mph dual'));
  assert.ok(mapped.objective.includes(legacy.student_objective));
  assert.doesNotMatch(mapped.objective, /Student objective/);
  assert.ok(mapped.objective.startsWith(legacy.student_objective));
  assert.ok(mapped.completion_standards.includes('Private PTS'));
  assert.ok(mapped.equipment_setup_safety.includes('Clear area'));
  assert.equal(mapped.instructor_actions, legacy.teaching_sequence);
  assert.match(mapped.student_actions, /Student flies\/trims/);
  assert.deepEqual(mapped.common_errors, legacy.common_errors);
  assert.deepEqual(mapped.references, legacy.references);
  assert.equal(mapped.schedule[0].item, 'Discussion');
  assert.equal(mapped.schedule.length, 3 + 3);
  assert.equal(toRestructuredLesson(mapped), mapped, 'mapping is idempotent');

  const fromSource = parseLesson(`## Fundamentals — Straight Glides

> **Affirmation:** I make pitch the airspeed captain.

**Student objective:** Track a landmark at a specified airspeed.

### 1. Objective and completion standard

**Completion:** Holds heading and airspeed.

### 2. Setup and safety

- Clear area.

### 3. Teaching sequence

1. Explain pitch.
2. Demonstrate trim.

### 4. Common errors

| Cue you notice | Likely cause | Correction you coach |
| --- | --- | --- |
| Never trims | Busy hands | Trim |

### 5. Teaching aid and understanding check

**Aid:** Landmark.

**Check:** “Hold 55.”

### 6. References

- GFH Ch. 7
- PTS VIII.A

---
*PTS task: FAA-S-8081-8C Area VIII Task A*`);
  assert.ok(isRestructuredLesson(fromSource));
  assert.equal(fromSource.completion_standards, '**Completion:** Holds heading and airspeed.');
  assert.equal(fromSource.id, 'viii-a-fundamentals-straight-glides');
});

test('schedule parsing round-trips the markdown list', () => {
  const parsed = parseSchedule(
    '- Discussion 10 minutes — Brief the objective.\n- Explain pitch 3 minutes\n- Flight Lesson 30 minutes — Practice.\n- Postflight discussion 5 minutes — Review.\n\n**Total:** 48 minutes (flight lesson 30 minutes).'
  );
  assert.equal(parsed.items.length, 4);
  assert.equal(parsed.items[0].detail, 'Brief the objective.');
  assert.equal(parsed.items[2].minutes, 30);
  assert.equal(parsed.total_minutes, 48);
  assert.equal(parsed.flight_minutes, 30);
});

test('teaching sequence parts and labels', () => {
  assert.deepEqual(teachingSequenceParts('Explain A → demonstrate B → student does C.'), [
    'Explain A',
    'demonstrate B',
    'student does C.'
  ]);
  assert.deepEqual(
    teachingSequenceParts('1. First step.\n2. Second step:\n    1. nested\n    2. nested\n3. Third.'),
    ['First step.', 'Second step:', 'Third.']
  );
  assert.equal(schedulePartLabel('**Explain:** Walk the checklist aloud; connect items.', 0), 'Explain: Walk the checklist aloud');
  assert.equal(schedulePartLabel('demonstrate clear call', 1), 'Demonstrate clear call');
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
  assert.equal(lessonFiles.length, 65);
});

test('ground and launch lessons keep stable ids and map into Private PTS folds', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  assert.deepEqual(payload.areas.find((a) => a.area === 'I').lesson_ids, [
    'vii-certificates-documentation',
    'vii-obtaining-weather-information',
    'vii-operations-of-glider-systems',
    'vii-performance-limitations',
    'vii-glider-weight-balance',
    'vii-aeromedical-factors'
  ]);
  assert.deepEqual(payload.areas.find((a) => a.area === 'II').lesson_ids, [
    'vii-assembly',
    'vii-ground-handling',
    'vii-cockpit-resource-management',
    'vii-visual-signals'
  ]);
  assert.deepEqual(payload.areas.find((a) => a.area === 'IV-AT').lesson_ids.slice(0, 2), [
    'vii-a-aerotow-before-takeoff-check',
    'vii-b-aerotow-normal-and-crosswind-takeoff'
  ]);
  assert.equal(foldOf(payload, 'vii-regulations-publications')?.area, 'FLF');
  assert.equal(foldOf(payload, 'vii-principles-of-flight')?.area, 'FLF');
  const ids = payload.lessons.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [
    'vii-a-aerotow-before-takeoff-check',
    'vii-h-ground-tow-before-takeoff-check',
    'vii-m-self-launch-before-takeoff-check'
  ]) {
    assert.ok(ids.includes(id), `${id} still present`);
  }
  const expected = {
    'vii-assembly': 'AS',
    'vii-ground-handling': 'GH',
    'vii-introduction-to-flight-controls': 'FC'
  };
  for (const [id, code] of Object.entries(expected)) {
    const summary = payload.lessons.find((l) => l.id === id);
    assert.equal(summary.display_code, code);
    assert.equal(summary.task, code);
    const lesson = await getLessonPlan(id, { force: true });
    assert.equal(lesson.display_code, code);
    assert.equal(lesson.area, 'VII');
    assert.match(lesson.affirmation, /^I /);
    assert.doesNotMatch(lesson.objective, /student objective/i);
    assert.equal(lesson.schedule[0].item, 'Discussion');
    assert.equal(lesson.schedule.at(-2).item, 'Flight Lesson');
    assert.equal(lesson.schedule.at(-1).item, 'Postflight discussion');
    assert.ok(lesson.common_errors.length >= 5);
    assert.ok(lesson.references.some((r) => /GFH/.test(r)));
    assert.match(lesson.notes_log, /^Record what was covered/);
    assert.doesNotMatch(lesson.notes_log, /Ground lesson|Lesson id/);
  }
  const assembly = await getLessonPlan('vii-assembly', { force: true });
  assert.match(assembly.objective, /positive control check/i);
  assert.match(assembly.objective, /critical assembly checklist/i);
  const crm = await getLessonPlan('vii-cockpit-resource-management', { force: true });
  assert.match(crm.affirmation, /ballast as the weight and balance \(W&B\) requires/i);
  assert.doesNotMatch(crm.affirmation, /ballast as the placard requires/i);
  assert.match(crm.objective, /ballast as the weight and balance \(W&B\) requires/i);
  const wb = await getLessonPlan('vii-glider-weight-balance', { force: true });
  assert.match(wb.affirmation, /ballast as the weight and balance \(W&B\) requires/i);
  const handling = await getLessonPlan('vii-ground-handling', { force: true });
  assert.match(handling.objective, /half the wingspan/);
  assert.match(handling.objective, /brisk walk/);
  assert.match(handling.objective, /facing into the wind/i);
  assert.match(handling.objective, /wheel brake/i);
  assert.match(handling.objective, /upwind wing up/i);
  assert.match(handling.objective, /downwind tip/i);
  assert.match(handling.objective, /unattended/i);
  assert.match(handling.objective, /SSA Ground Handling/i);
  assert.match(handling.objective, /upwind wing on the ground/i);
  const handlingText = JSON.stringify(handling);
  assert.doesNotMatch(handlingText, /tie-down|tied down|tiedown|tie down|untied/i);
  assert.match(
    handling.references.join('\n'),
    /ssa\.org\/ground-handling/
  );
  assert.match(handling.completion_standards, /spoilers\/dive brakes open/i);
  assert.match(handling.completion_standards, /upwind wing up/i);
  assert.match(handling.student_actions, /upwind wing up/i);
  assert.match(crm.setup_and_safety, /upwind wing up/i);
  assert.match(crm.setup_and_safety, /SSA Ground Handling/i);
  assert.match(crm.references.join('\n'), /ssa\.org\/ground-handling/);
  assert.match(handling.understanding_check, /spoilers/i);
  const controls = await getLessonPlan('vii-introduction-to-flight-controls', { force: true });
  assert.match(controls.objective, /adverse yaw/i);
  assert.match(controls.objective, /Ailerons/);
  const before = await getLessonPlan('vii-a-aerotow-before-takeoff-check', { force: true });
  assert.equal(before.task, 'A');
  assert.equal(before.display_code, undefined);
  const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  assert.match(html, /l\.display_code \|\| l\.task/);
  assert.match(html, /flight lesson not applicable/);
});

test('lesson index categories are foldable with persisted open state', async () => {
  const html = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-lesson-area-toggle/);
  assert.match(html, /aria-expanded/);
  assert.match(html, /data-lesson-areas-expand-all/);
  assert.match(html, /data-lesson-areas-collapse-all/);
  assert.match(html, /flf\.lessonAreaOpen/);
  assert.match(html, /flf\.lastLessonId/);
  assert.match(html, /lesson-area-chevron/);
  assert.match(html, /isLessonAreaOpen/);
  assert.match(html, /formatLessonAreaHeading/);
  assert.match(html, /filterActive && hasMatches/);
  assert.match(html, /lesson_ids \|\| \[\]\)\.includes\(focusId\)/);
});

test('six added lessons map to Private PTS folds with stable display codes', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  assert.equal(foldOf(payload, 'vii-certificates-documentation')?.area, 'I');
  assert.equal(foldOf(payload, 'vii-ground-handling')?.area, 'II');
  assert.equal(foldOf(payload, 'vii-regulations-publications')?.area, 'FLF');
  assert.equal(foldOf(payload, 'vii-national-airspace-system')?.area, 'VIII');
  assert.equal(foldOf(payload, 'vii-obtaining-weather-information')?.area, 'I');
  assert.equal(foldOf(payload, 'vii-navigation-flight-planning')?.area, 'VIII');
  assert.equal(foldOf(payload, 'vii-cockpit-resource-management')?.area, 'II');
  assert.equal(foldOf(payload, 'vii-aeromedical-factors')?.area, 'I');
  assert.equal(foldOf(payload, 'vii-visual-scanning-collision-avoidance')?.area, 'FLF');
  assert.equal(foldOf(payload, 'vii-operations-of-glider-systems')?.area, 'I');
  assert.equal(foldOf(payload, 'vii-emergency-equipment-survival-gear')?.area, 'X');
  assert.equal(foldOf(payload, 'vii-visual-signals')?.area, 'II');
  assert.equal(foldOf(payload, 'vii-radio-atc-light-signals')?.area, 'III');
  assert.equal(foldOf(payload, 'vii-airport-signs-lighting-markings')?.area, 'III');
  assert.equal(foldOf(payload, 'vii-a-aerotow-before-takeoff-check')?.area, 'IV-AT');
  assert.equal(foldOf(payload, 'vii-traffic-pattern')?.area, 'III');
  assert.equal(foldOf(payload, 'vii-r-landings-normal-and-crosswind-landing')?.area, 'IV-LD');
  assert.equal(foldOf(payload, 'vii-q-self-launch-abnormal-occurrences')?.area, 'IV-SL');
  assert.equal(foldOf(payload, 'vii-t-landings-downwind-landing')?.area, 'IV-LD');
  assert.equal(foldOf(payload, 'vii-simulated-off-airport-landing')?.area, 'X');
  assert.deepEqual(payload.areas.find((a) => a.area === 'III').lesson_ids, [
    'vii-radio-atc-light-signals',
    'vii-traffic-pattern',
    'vii-airport-signs-lighting-markings'
  ]);
  assert.deepEqual(payload.areas.find((a) => a.area === 'X').lesson_ids, [
    'vii-simulated-off-airport-landing',
    'vii-emergency-equipment-survival-gear'
  ]);

  const expected = {
    'vii-cockpit-resource-management': 'CR',
    'vii-emergency-equipment-survival-gear': 'EE',
    'vii-visual-signals': 'VS',
    'vii-radio-atc-light-signals': 'RA',
    'vii-airport-signs-lighting-markings': 'SM',
    'vii-traffic-pattern': 'TP',
    'vii-simulated-off-airport-landing': 'OA'
  };
  const codes = payload.lessons.filter((l) => l.area === 'VII').map((l) => l.display_code || l.task);
  assert.equal(new Set(codes).size, codes.length, 'Area VII display codes stay unique');
  for (const [id, code] of Object.entries(expected)) {
    const summary = payload.lessons.find((l) => l.id === id);
    assert.equal(summary.display_code, code);
    const lesson = await getLessonPlan(id, { force: true });
    assert.equal(lesson.display_code, code);
    assert.equal(lesson.area, 'VII');
    assert.match(lesson.affirmation, /^I /);
    assert.doesNotMatch(lesson.objective, /student objective/i);
    assert.equal(lesson.schedule[0].item, 'Discussion');
    assert.equal(lesson.schedule.at(-2).item, 'Flight Lesson');
    assert.equal(lesson.schedule.at(-1).item, 'Postflight discussion');
    assert.ok(lesson.common_errors.length >= 5);
    assert.match(lesson.notes_log, /^Record what was covered/);
    assert.deepEqual(lesson.section_order.length, 11);
  }
  const crm = await getLessonPlan('vii-cockpit-resource-management', { force: true });
  for (const word of ['belt', 'harness', 'canopy', 'pedal', 'Ballast', 'Parachute', 'ater bottle', 'towage']) {
    assert.match(crm.objective, new RegExp(word, 'i'), `CRM objective covers ${word}`);
  }
  assert.doesNotMatch(crm.objective, /cannopy|peddle/i);
  assert.match(crm.equipment_setup_safety, /canopy/i);
  const radio = await getLessonPlan('vii-radio-atc-light-signals', { force: true });
  assert.match(radio.objective, /Steady green/);
  assert.match(radio.objective, /cleared for takeoff/i);
  assert.match(radio.objective, /airport unsafe, do not land/i);
  assert.doesNotMatch(radio.objective, /^\|/m);
  assert.match(radio.objective, /Alternating red and green/);
  assert.match(radio.objective, /91\.125/);
  assert.match(radio.objective, /rocking the wings/);
  assert.match(radio.objective, /AIM 4-2-13/);
  assert.match(radio.objective, /moving the ailerons or rudder/);
  assert.match(radio.student_actions, /rocking the wings/);
  assert.match(radio.references.join('\n'), /AIM 4-2-13/);
  const visual = await getLessonPlan('vii-visual-signals', { force: true });
  assert.match(visual.objective, /Take up slack/);
  assert.match(visual.objective, /release immediately/i);
  const pattern = await getLessonPlan('vii-traffic-pattern', { force: true });
  assert.match(pattern.objective, /90-66C/);
  assert.match(pattern.objective, /initial point/i);
  const off = await getLessonPlan('vii-simulated-off-airport-landing', { force: true });
  assert.match(off.objective, /2,000 feet AGL/);
  assert.match(off.objective, /1,000 feet AGL/);
  const crmParked = await getLessonPlan('vii-cockpit-resource-management', { force: true });
  assert.match(crmParked.equipment_setup_safety, /spoilers open/i);
  assert.doesNotMatch(JSON.stringify(crmParked), /tie-down|tied down|tie down/i);
  for (const id of [
    'vii-assembly',
    'vii-introduction-to-flight-controls',
    'vii-emergency-equipment-survival-gear',
    'vii-visual-signals',
    'vii-radio-atc-light-signals',
    'vii-traffic-pattern',
    'vii-simulated-off-airport-landing'
  ]) {
    const lesson = await getLessonPlan(id, { force: true });
    assert.doesNotMatch(JSON.stringify(lesson), /tie-down|tied down|tiedown|tie down/i, `${id} has no conflicting tie-down instruction`);
  }
  const gear = await getLessonPlan('vii-emergency-equipment-survival-gear', { force: true });
  assert.match(gear.objective, /121\.5/);
  assert.match(gear.objective, /water/i);
});

test('four knowledge lessons sit in PTS folds with display codes and quiz-ready content', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  const prep = payload.areas.find((a) => a.area === 'I').lesson_ids;
  assert.equal(prep.indexOf('vii-obtaining-weather-information'), prep.indexOf('vii-certificates-documentation') + 1);
  assert.equal(prep.indexOf('vii-operations-of-glider-systems'), prep.indexOf('vii-obtaining-weather-information') + 1);
  assert.equal(prep.indexOf('vii-glider-weight-balance'), prep.indexOf('vii-performance-limitations') + 1);
  assert.equal(foldOf(payload, 'vii-ground-handling')?.area, 'II');
  assert.equal(foldOf(payload, 'vii-national-airspace-system')?.area, 'VIII');
  assert.equal(foldOf(payload, 'vii-visual-scanning-collision-avoidance')?.area, 'FLF');
  assert.equal(foldOf(payload, 'vii-introduction-to-flight-controls')?.area, 'FLF');
  assert.equal(foldOf(payload, 'vii-b-aerotow-normal-and-crosswind-takeoff')?.area, 'IV-AT');
  const expected = {
    'vii-certificates-documentation': 'CD',
    'vii-obtaining-weather-information': 'WX',
    'vii-operations-of-glider-systems': 'GS',
    'vii-performance-limitations': 'PL'
  };
  for (const [id, code] of Object.entries(expected)) {
    const summary = payload.lessons.find((l) => l.id === id);
    assert.equal(summary.display_code, code);
    const lesson = await getLessonPlan(id, { force: true });
    assert.equal(lesson.display_code, code);
    assert.match(lesson.affirmation, /^I /);
    assert.doesNotMatch(lesson.objective, /student objective/i);
    assert.ok(lesson.objective.startsWith(lesson.student_objective));
    assert.equal(lesson.schedule.at(-2).item, 'Flight Lesson');
    assert.ok(lesson.common_errors.length >= 5);
    assert.doesNotMatch(JSON.stringify(lesson), /tie-down|tied down|tie down/i);
  }
  const docs = await getLessonPlan('vii-certificates-documentation', { force: true });
  assert.match(docs.objective, /61\.23\(b\)\(3\)/);
  assert.match(docs.objective, /61\.56/);
  assert.match(docs.objective, /91\.203/);
  assert.equal(docs.planned_flight_minutes, 0);
  const wx = await getLessonPlan('vii-obtaining-weather-information', { force: true });
  assert.match(wx.objective, /1-800-WX-BRIEF|1-800-992-7433/);
  assert.match(wx.objective, /aviationweather\.gov/);
  assert.match(wx.objective, /METAR/);
  assert.equal(wx.planned_flight_minutes, 0);
  const systems = await getLessonPlan('vii-operations-of-glider-systems', { force: true });
  assert.match(systems.objective, /variometer/i);
  assert.match(systems.objective, /wheel brake/i);
  assert.match(systems.objective, /no water ballast/i);
  assert.equal(systems.planned_flight_minutes, 20);
  const perf = await getLessonPlan('vii-performance-limitations', { force: true });
  assert.match(perf.objective, /minimum sink/i);
  assert.match(perf.objective, /best glide|maximum L\/D/i);
  assert.match(perf.objective, /\bVa\b/);
  assert.match(perf.objective, /\bVne\b/);
  assert.equal(perf.planned_flight_minutes, 25);
});

test('airport signs lighting markings lesson sits in airport ops fold and covers AIM sign colors', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  const airport = payload.areas.find((a) => a.area === 'III').lesson_ids;
  assert.equal(airport.indexOf('vii-airport-signs-lighting-markings'), airport.indexOf('vii-traffic-pattern') + 1);
  assert.equal(foldOf(payload, 'vii-radio-atc-light-signals')?.area, 'III');
  assert.equal(foldOf(payload, 'vii-a-aerotow-before-takeoff-check')?.area, 'IV-AT');
  const lesson = await getLessonPlan('vii-airport-signs-lighting-markings', { force: true });
  assert.equal(lesson.display_code, 'SM');
  assert.equal(lesson.area, 'VII');
  assert.match(lesson.affirmation, /^I /);
  assert.match(lesson.objective, /Mandatory instruction signs/i);
  assert.match(lesson.objective, /red/i);
  assert.match(lesson.objective, /Location signs/i);
  assert.match(lesson.objective, /black/i);
  assert.match(lesson.objective, /yellow/i);
  assert.match(lesson.objective, /distance remaining/i);
  assert.match(lesson.objective, /LAHSO/i);
  assert.match(lesson.objective, /REIL/i);
  assert.match(lesson.objective, /PAPI/i);
  assert.match(lesson.objective, /white and green/i);
  assert.match(lesson.teaching_aid, /figure-65\.jpg/);
  assert.match(lesson.teaching_aid, /figure-66\.jpg/);
  assert.equal(lesson.planned_flight_minutes, 0);
  assert.match(lesson.schedule.at(-2).detail || '', /Not applicable/);
  assert.ok(lesson.references.some((r) => /AIM Chapter 2/.test(r)));
  assert.ok(lesson.references.some((r) => /150\/5340-18/.test(r)));
  assert.ok(lesson.references.some((r) => /150\/5340-1/.test(r)));
});

test('instructor-only Area XIII lessons are marked and filtered for students', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  const xiii = payload.areas.find((a) => a.area === 'XIII');
  assert.equal(xiii.area_title, 'Instructor Lessons');
  assert.deepEqual(xiii.lesson_ids, [
    'xiii-the-learning-process',
    'xiii-teaching-methods',
    'xiii-critique-evaluation',
    'xiii-instructor-characteristics-responsibilities',
    'xiii-planning-instructional-activity',
    'xiii-use-of-distracted-during-flight-training',
    'xiii-logbook-entries-certificate-endorsements',
    'xiii-cfi-g-currency',
    'xiii-flight-review-and-wings'
  ]);
  for (const id of xiii.lesson_ids) {
    const summary = payload.lessons.find((l) => l.id === id);
    assert.equal(summary.instructor_only, true);
    const lesson = await getLessonPlan(id, { force: true });
    assert.ok(isInstructorOnlyLesson(lesson));
    assert.equal(lesson.instructor_only, true);
    assert.match(lesson.affirmation, /^I /);
    assert.equal(lesson.student_actions_title, 'Instructor Practice Actions');
    assert.doesNotMatch(
      [lesson.affirmation, lesson.objective, lesson.student_actions, lesson.instructor_actions].join(
        '\n'
      ),
      /\btrainee\b/i
    );
    assert.equal(lesson.planned_flight_minutes, 0);
    assert.equal(lesson.schedule.at(-2).item, 'Flight Lesson');
    assert.match(lesson.schedule.at(-2).detail || '', /not applicable|instructor/i);
  }
  const endorsements = await getLessonPlan('xiii-logbook-entries-certificate-endorsements', {
    force: true
  });
  assert.ok(endorsements.references.some((r) => /ecfr\.gov.*61\.189/.test(r)));
  assert.ok(endorsements.references.some((r) => /ac_61-65K\.pdf/i.test(r)));
  assert.match(endorsements.objective, /61\.189/);

  const learning = await getLessonPlan('xiii-the-learning-process', { force: true });
  assert.equal(learning.display_code, 'LP');
  assert.match(learning.objective, /laws of learning|rote|correlation/i);
  assert.ok(learning.references.some((r) => /05_aih_chapter_3\.pdf/.test(r)));

  const currency = await getLessonPlan('xiii-cfi-g-currency', { force: true });
  assert.equal(currency.display_code, 'CC');
  assert.match(currency.objective, /61\.197/);
  assert.match(currency.objective, /61\.199/);
  assert.ok(currency.references.some((r) => /ecfr\.gov.*61\.197/.test(r)));
  assert.ok(currency.references.some((r) => /AC_61-83K\.pdf/i.test(r)));

  const flightReview = await getLessonPlan('xiii-flight-review-and-wings', { force: true });
  assert.equal(flightReview.display_code, 'FR');
  assert.match(flightReview.affirmation, /flight review|WINGS/i);
  assert.match(flightReview.objective, /61\.56/);
  assert.match(flightReview.objective, /61\.56\(b\)|three instructional/i);
  assert.match(flightReview.objective, /WINGS|61\.56\(e\)/i);
  assert.match(flightReview.objective, /FLF practice/i);
  assert.ok(flightReview.references.some((r) => /ecfr\.gov.*61\.56/.test(r)));
  assert.ok(flightReview.references.some((r) => /AC_61-98E\.pdf/i.test(r)));
  assert.ok(flightReview.references.some((r) => /AC_61-91K\.pdf/i.test(r)));
  assert.ok(flightReview.references.some((r) => /faasafety\.gov/i.test(r)));
  assert.ok(flightReview.references.some((r) => /ac_61-65K\.pdf/i.test(r)));

  const studentView = filterLessonCatalogForViewer(payload, { isInstructor: false });
  assert.equal(studentView.count, 56);
  assert.equal(studentView.areas.some((a) => a.area === 'XIII'), false);
  assert.equal(studentView.lessons.some((l) => l.id.startsWith('xiii-')), false);
  const instructorView = filterLessonCatalogForViewer(payload, { isInstructor: true });
  assert.equal(instructorView.count, 65);
  assert.ok(instructorView.areas.some((a) => a.area === 'XIII'));
});

test('nine student ground knowledge lessons keep codes and no tie-down language', async () => {
  const payload = await listLessonPlanSummaries({ force: true });
  const expected = {
    'vii-regulations-publications': 'RP',
    'vii-national-airspace-system': 'NS',
    'vii-navigation-flight-planning': 'NF',
    'vii-aeromedical-factors': 'AM',
    'vii-visual-scanning-collision-avoidance': 'SC',
    'vii-principles-of-flight': 'PF',
    'vii-elevator-ailerons-rudder': 'EA',
    'vii-trim-lift-drag-devices': 'TD',
    'vii-glider-weight-balance': 'WB'
  };
  const codes = payload.lessons.filter((l) => l.area === 'VII').map((l) => l.display_code || l.task);
  assert.equal(new Set(codes).size, codes.length, 'Area VII display codes stay unique');
  for (const [id, code] of Object.entries(expected)) {
    const summary = payload.lessons.find((l) => l.id === id);
    assert.equal(summary.display_code, code);
    assert.equal(summary.instructor_only, undefined);
    const lesson = await getLessonPlan(id, { force: true });
    assert.equal(lesson.display_code, code);
    assert.match(lesson.affirmation, /^I /);
    assert.equal(lesson.planned_flight_minutes, 0);
    assert.doesNotMatch(JSON.stringify(lesson), /tie-down|tied down|tiedown|tie down/i);
  }
  const wb = await getLessonPlan('vii-glider-weight-balance', { force: true });
  assert.match(wb.objective, /78\.20|86\.10|CG/i);
  const scan = await getLessonPlan('vii-visual-scanning-collision-avoidance', { force: true });
  assert.match(scan.objective, /91\.113|see-and-avoid|collision/i);
});
