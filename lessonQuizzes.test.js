import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLessonQuizContent, lessonQuizTopicId } from './src/lessonQuizzes.js';
import { loadLessonPlanIndex } from './src/lessonPlans.js';

const root = path.dirname(fileURLToPath(import.meta.url));

function loadDeepLinks() {
  const src = readFileSync(path.join(root, 'public/deep-links.js'), 'utf8');
  const context = { URL, URLSearchParams, decodeURIComponent, encodeURIComponent };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(src, context);
  return context.FlfDeepLinks;
}

test('every lesson has a quiz of 5 to 10 three-choice questions', async () => {
  const index = await loadLessonPlanIndex();
  const order = [];
  for (const area of index.areas || []) {
    for (const id of area.lesson_ids || []) order.push(id);
  }
  assert.equal(order.length, 65);
  const quizable = order.filter((id) => {
    const lesson = (index.lessons || []).find((row) => row.id === id);
    return !(lesson?.pre_solo_exam || id === 'flf-pre-solo-exam');
  });
  assert.equal(quizable.length, 64);
  const content = await loadLessonQuizContent();
  assert.equal(content.track.id, 'lessons');
  assert.equal(content.track.title, 'Lessons');
  assert.equal(content.lessonCount, quizable.length);
  assert.deepEqual(content.catalog.map((lesson) => lesson.id), quizable);
  const byTopic = new Map();
  for (const card of content.cards) {
    assert.equal(card.track_id, 'lessons');
    assert.equal(card.choices.length, 3);
    assert.equal(new Set(card.choices).size, 3);
    assert.ok(card.choices.includes(card.answer), card.id);
    assert.ok(card.details?.summary?.length > 20, card.id);
    assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(card.details.summary), false, card.id);
    byTopic.set(card.topic_id, (byTopic.get(card.topic_id) || 0) + 1);
  }
  for (const id of quizable) {
    const count = byTopic.get(lessonQuizTopicId(id)) || 0;
    assert.ok(count >= 5 && count <= 10, `${id} has ${count}`);
  }
  assert.equal(content.questionCount, content.cards.length);
  const ids = new Set(content.cards.map((card) => card.id));
  assert.equal(ids.size, content.cards.length);
});

test('radio light-signals quiz covers in-flight wing rock and ground control acknowledgment', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-radio-atc-light-signals')
  );
  assert.ok(cards.length >= 5 && cards.length <= 10, `vii-radio-atc-light-signals has ${cards.length}`);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /rocking the wings/i);
  assert.match(text, /AIM 4-2-13/);
  assert.match(text, /moving the ailerons or rudder/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('four knowledge lesson quizzes each have 5 to 10 questions', async () => {
  const content = await loadLessonQuizContent();
  const ids = [
    'vii-certificates-documentation',
    'vii-obtaining-weather-information',
    'vii-operations-of-glider-systems',
    'vii-performance-limitations'
  ];
  for (const id of ids) {
    const cards = content.cards.filter((card) => card.topic_id === lessonQuizTopicId(id));
    assert.ok(cards.length >= 5 && cards.length <= 10, `${id} has ${cards.length}`);
  }
  const docs = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('vii-certificates-documentation'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(docs, /61\.23\(b\)\(3\)/);
  assert.match(docs, /medical/i);
  const wx = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('vii-obtaining-weather-information'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(wx, /WX-BRIEF|aviationweather/i);
  const systems = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('vii-operations-of-glider-systems'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(systems, /wheel brake/i);
  const perf = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('vii-performance-limitations'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(perf, /minimum sink/i);
});

test('aerotow abnormal occurrences quiz covers simulator rope-break practice', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-g-aerotow-abnormal-occurrences')
  );
  assert.ok(cards.length >= 5 && cards.length <= 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /simulator/i);
  assert.match(text, /200/);
  assert.match(text, /land ahead|land-ahead/i);
  assert.match(text, /nose|approach/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('aerotow slack line quiz covers outside rudder technique', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-d-aerotow-slack-line')
  );
  assert.ok(cards.length >= 6 && cards.length <= 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /outside rudder/i);
  assert.match(text, /yaw away from the bow|outside of the bow/i);
  assert.match(text, /skid/i);
  assert.match(text, /release/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('thermal soaring quiz treats landable outs as altitude-dependent', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('x-a-soaring-thermal-soaring')
  );
  assert.ok(cards.length >= 8 && cards.length <= 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /within reach for this height|closer and with more margin when low/i);
  assert.match(text, /same direction as the glider already circling/i);
  assert.match(text, /clear of their path|safe distance and altitude separation/i);
  assert.match(text, /bleed.*before|before reaching the thermal/i);
  assert.match(text, /radio/i);
  assert.match(text, /leave the thermal/i);
  assert.doesNotMatch(text, /always leave a landable field under the circle/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('ground tow normal takeoff quiz covers pitch ladder, break actions, and driver brief', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-i-ground-tow-normal-and-crosswind-takeoff')
  );
  assert.ok(cards.length >= 8 && cards.length <= 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /15°.?at 50|15° at 50/i);
  assert.match(text, /Soaring Flight Manual/i);
  assert.match(text, /200/);
  assert.match(text, /75–100|75-100/);
  assert.match(text, /auto-tow|auto tow|driver|car-tow|automobile tow/i);
  assert.match(text, /land ahead when low|land ahead/i);
  assert.match(text, /crab/i);
  assert.match(text, /44 mph/);
  assert.match(text, /69 mph/);
  assert.match(text, /safety factor|wind gradient|placarded max|auto\/winch/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('normal and crosswind landing quiz covers crab and wing-low techniques', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-r-landings-normal-and-crosswind-landing')
  );
  assert.equal(cards.length, 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /crab/i);
  assert.match(text, /wing-low|upwind wing low/i);
  assert.match(text, /opposite rudder/i);
  assert.match(text, /roundout|flare/i);
  assert.match(text, /17 mph/);
  assert.match(text, /2-33 GFM|GFM/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(text), false);
});

test('airport signs lighting markings quiz has ten questions on colors and hold short', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter(
    (card) => card.topic_id === lessonQuizTopicId('vii-airport-signs-lighting-markings')
  );
  assert.equal(cards.length, 10);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n');
  assert.match(text, /mandatory/i);
  assert.match(text, /location sign/i);
  assert.match(text, /holding-position/i);
  assert.match(text, /PAPI/);
  assert.match(text, /LAHSO/);
  assert.match(text, /blue/);
  assert.match(text, /green/);
});

test('CRM quiz ballast follows weight and balance for the pilot weight', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter((card) => card.topic_id === lessonQuizTopicId('vii-cockpit-resource-management'));
  const ballast = cards.find((card) => /ballast/i.test(card.question) && /weight and balance/i.test(card.question));
  assert.ok(ballast);
  assert.match(ballast.answer, /weight and balance requires/i);
  assert.doesNotMatch(ballast.answer, /as the placard requires/i);
  assert.match(ballast.details.summary, /Weight and balance/i);
});

test('ground handling quiz parks facing the wind with spoilers open and no tie-down', async () => {
  const content = await loadLessonQuizContent();
  const cards = content.cards.filter((card) => card.topic_id === lessonQuizTopicId('vii-ground-handling'));
  const parking = cards.find((card) => /how is it parked/i.test(card.question));
  assert.ok(parking);
  assert.match(parking.answer, /upwind wing up/i);
  assert.match(parking.answer, /facing into the wind/i);
  assert.match(parking.answer, /wheel brake/i);
  const text = cards.map((card) => `${card.question} ${card.answer} ${card.details.summary}`).join('\n').toLowerCase();
  assert.match(text, /facing into the wind|facing the wind/);
  assert.match(text, /spoiler/);
  assert.match(text, /wheel brake/);
  assert.match(text, /upwind wing up/);
  assert.match(text, /downwind tip/);
  assert.match(parking.details.summary, /SSA Ground Handling/i);
  assert.match(parking.details.summary, /upwind wing on the ground/i);
  assert.doesNotMatch(parking.answer, /upwind wing lowered|upwind wing on the ground/i);
  assert.equal(/tie[- ]?down/.test(text), false);
});

test('student quiz catalog omits instructor-only lessons', async () => {
  const full = await loadLessonQuizContent({ includeInstructorOnly: true });
  const student = await loadLessonQuizContent({ includeInstructorOnly: false });
  assert.equal(full.lessonCount, 64);
  assert.equal(student.lessonCount, 55);
  assert.equal(student.catalog.some((lesson) => lesson.id.startsWith('xiii-')), false);
  assert.ok(full.catalog.some((lesson) => lesson.id === 'xiii-teaching-methods'));
  assert.ok(student.catalog.some((lesson) => lesson.id === 'vii-aeromedical-factors'));
});

test('Area XIII quizzes address the instructor, not a trainee actor', async () => {
  const content = await loadLessonQuizContent({ includeInstructorOnly: true });
  const xiiiIds = content.catalog.filter((lesson) => lesson.id.startsWith('xiii-')).map((l) => l.id);
  assert.equal(xiiiIds.length, 9);
  for (const id of xiiiIds) {
    const cards = content.cards.filter((card) => card.topic_id === lessonQuizTopicId(id));
    assert.ok(cards.length >= 5, `${id} quiz missing`);
    for (const card of cards) {
      assert.match(card.question, /^As an instructor/i, `${id}: ${card.question}`);
      assert.doesNotMatch(`${card.question}\n${card.answer}`, /\btrainee\b/i);
    }
  }
});

test('new group A and B lesson quizzes each have 5 to 10 questions', async () => {
  const content = await loadLessonQuizContent();
  const ids = [
    'xiii-the-learning-process',
    'xiii-teaching-methods',
    'xiii-critique-evaluation',
    'xiii-instructor-characteristics-responsibilities',
    'xiii-planning-instructional-activity',
    'xiii-use-of-distracted-during-flight-training',
    'xiii-logbook-entries-certificate-endorsements',
    'xiii-cfi-g-currency',
    'xiii-flight-review-and-wings',
    'vii-regulations-publications',
    'vii-national-airspace-system',
    'vii-navigation-flight-planning',
    'vii-aeromedical-factors',
    'vii-visual-scanning-collision-avoidance',
    'vii-principles-of-flight',
    'vii-elevator-ailerons-rudder',
    'vii-trim-lift-drag-devices',
    'vii-glider-weight-balance'
  ];
  for (const id of ids) {
    const cards = content.cards.filter((card) => card.topic_id === lessonQuizTopicId(id));
    assert.ok(cards.length >= 5 && cards.length <= 10, `${id} has ${cards.length}`);
  }
  const endorsements = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('xiii-logbook-entries-certificate-endorsements'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(endorsements, /61\.189|61-65K|3 years/i);
  const currencyQuiz = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('xiii-cfi-g-currency'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(currencyQuiz, /61\.197|recent experience|FIRC/i);
  const learningQuiz = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('xiii-the-learning-process'))
    .map((card) => `${card.question} ${card.answer}`)
    .join('\n');
  assert.match(learningQuiz, /rote|primacy|laws of learning/i);
  const flightReviewQuiz = content.cards
    .filter((card) => card.topic_id === lessonQuizTopicId('xiii-flight-review-and-wings'))
    .map((card) => `${card.question} ${card.answer} ${card.details.summary}`)
    .join('\n');
  assert.match(flightReviewQuiz, /61\.56|flight review/i);
  assert.match(flightReviewQuiz, /three instructional|traffic-pattern altitude/i);
  assert.match(flightReviewQuiz, /WINGS|61\.56\(e\)/i);
  assert.match(flightReviewQuiz, /A\.69|A\.70|61-65/i);
  assert.match(flightReviewQuiz, /FLF practice|FAASafety/i);
  assert.equal(/\b(is correct|is wrong|incorrect)\b/i.test(flightReviewQuiz), false);
});

test('lesson quiz deep links parse and rebuild', () => {
  const links = loadDeepLinks();
  const fromLesson = links.parseAppLocation('/lessons/vii-ground-handling/quiz');
  assert.equal(fromLesson.view, 'study');
  assert.equal(fromLesson.track, 'lessons');
  assert.equal(fromLesson.lessonQuizId, 'vii-ground-handling');
  assert.equal(fromLesson.lessonQuizOrigin, 'lesson');
  assert.equal(fromLesson.topic, 'lesson_vii-ground-handling');
  assert.equal(fromLesson.mode, 'all');
  assert.equal(links.pathForRoute(fromLesson), '/lessons/vii-ground-handling/quiz');

  const fromStudy = links.parseAppLocation('/study/lessons?lesson=vii-assembly&filter=all');
  assert.equal(fromStudy.track, 'lessons');
  assert.equal(fromStudy.lessonQuizId, 'vii-assembly');
  assert.equal(fromStudy.lessonQuizOrigin, 'study');
  assert.equal(fromStudy.mode, 'all');
  assert.equal(links.pathForRoute(fromStudy), '/study/lessons?filter=all&lesson=vii-assembly');

  const list = links.parseAppLocation('/study/lessons');
  assert.equal(list.track, 'lessons');
  assert.equal(list.lessonQuizId, '');
  assert.equal(links.pathForRoute({ view: 'study', track: 'lessons', mode: 'due', sort: 'schedule', limit: 20 }), '/study/lessons');

  const lesson = links.parseAppLocation('/lessons/vii-assembly');
  assert.equal(lesson.view, 'lessons');
  assert.equal(lesson.lessonId, 'vii-assembly');
  assert.equal(lesson.lessonQuizId, '');
});
