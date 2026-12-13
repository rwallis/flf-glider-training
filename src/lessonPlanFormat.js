/**
 * Canonical lesson-plan section order and the mapping from the earlier
 * six-section layout (objective_and_completion_standard, setup_and_safety,
 * teaching_sequence, ...) onto it.
 *
 * Used by scripts/build-cfi-g-lesson-plans.mjs when lessons are generated and by
 * src/lessonPlans.js when a lesson is served, so both freshly built content and
 * any lesson still stored in the earlier layout render in the same order.
 */

export const LESSON_SECTION_ORDER = [
  { key: 'affirmation', number: 1, title: 'Affirmation' },
  { key: 'objective', number: 2, title: 'Objective' },
  { key: 'schedule', number: 3, title: 'Schedule' },
  { key: 'equipment_setup_safety', number: 4, title: 'Equipment, Setup and Safety' },
  { key: 'instructor_actions', number: 5, title: 'Instructor Actions' },
  { key: 'student_actions', number: 6, title: 'Learner Actions' },
  { key: 'completion_standards', number: 7, title: 'Completion Standards' },
  { key: 'common_errors', number: 8, title: 'Common Errors' },
  {
    key: 'teaching_aid_and_understanding_check',
    number: 9,
    title: 'Teaching Aid and Understanding Check'
  },
  { key: 'references', number: 10, title: 'References' },
  { key: 'notes_log', number: 11, title: 'Notes Log' }
];

export const LESSON_SECTION_TITLES = LESSON_SECTION_ORDER.map((s) => `${s.number}. ${s.title}`);

export const NOTES_LOG_TEXT =
  'Record what was covered, what the learner did well, and what to repeat next time. Entries are saved per learner and per lesson with the lesson progress notes below.';

/** Short schedule label for one numbered teaching-sequence step. */
export function schedulePartLabel(stepText, index) {
  let text = String(stepText || '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const lead = text.match(/^([^:]{2,40}):\s*(.*)$/);
  let label;
  if (lead && lead[2]) {
    const detail = lead[2].split(/[.;(—]/)[0].trim();
    label = detail ? `${lead[1].trim()}: ${detail}` : lead[1].trim();
  } else {
    label = text.split(/[.;(—:]| → |->/)[0].trim();
    if (label.split(' ').length < 3) {
      label = text.split(/[.;(]/)[0].trim();
    }
  }
  label = label.replace(/[,:]$/, '').trim();
  if (label.length > 64) {
    const cut = label.slice(0, 64);
    label = cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : 64).trim() + '…';
  }
  label = label || `Part ${index + 1}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Split a teaching sequence into its top-level parts. */
export function teachingSequenceParts(sequence) {
  const raw = String(sequence || '').trim();
  if (!raw) return [];
  const lines = raw.split('\n');
  const numbered = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^\d+\.\s+(.*)$/);
    if (m) {
      current = m[1];
      numbered.push(current);
    } else if (current !== null && /^\s+\d+\.\s+/.test(line)) {
      // nested step: belongs to the current part, not its own schedule line
    }
  }
  if (numbered.length) return numbered;
  if (/\s(?:→|->)\s/.test(raw)) {
    return raw
      .split(/\s(?:→|->)\s/)
      .map((p) => p.trim())
      .filter(Boolean);
  }
  return [raw.replace(/\s+/g, ' ')];
}

function words(text) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean).length;
}

function plannedFlightMinutes(lesson) {
  const id = String(lesson.id || '');
  const area = String(lesson.area || '');
  if (/taxiing/.test(id)) return 20;
  if (/before-takeoff-check|engine-starting/.test(id)) return 25;
  if (/abnormal/.test(id)) return 30;
  if (area === 'VII') return 35;
  if (area === 'X' && /thermal/.test(id)) return 45;
  if (area === 'X') return 30;
  return 30;
}

function isMostlyOral(lesson) {
  return /\b(usually|primarily|mostly) oral\b|\boral allowed\b|\bmay be primarily oral\b/i.test(
    `${lesson.objective_and_completion_standard || ''} ${lesson.objective || ''}`
  );
}

/** Build the timed schedule list from the lesson content. */
export function buildSchedule(lesson) {
  const sequence = lesson.teaching_sequence || lesson.instructor_actions || '';
  const parts = teachingSequenceParts(sequence);
  const errors = Array.isArray(lesson.common_errors) ? lesson.common_errors.length : 0;
  const objectiveWords =
    words(lesson.student_objective) + words(lesson.objective_and_completion_standard || lesson.objective);

  let discussion = 10;
  if (objectiveWords > 90) discussion += 2;
  if (objectiveWords > 140) discussion += 3;
  if (errors >= 5) discussion += 1;

  const discussionDetail = ['objective'];
  if (lesson.setup_and_safety || lesson.equipment_setup_safety) {
    discussionDetail.push('equipment, setup and safety');
  }
  if (errors) discussionDetail.push('common errors');
  discussionDetail.push('understanding check');
  const detailText =
    discussionDetail.length > 1
      ? `${discussionDetail.slice(0, -1).join(', ')} and ${discussionDetail[discussionDetail.length - 1]}`
      : discussionDetail[0];

  const items = [
    {
      item: 'Discussion',
      minutes: discussion,
      detail: `Brief the ${detailText} for ${lesson.title || 'this lesson'}.`
    }
  ];

  parts.forEach((part, i) => {
    const nested = (String(sequence).match(/^\s+\d+\.\s+/gm) || []).length;
    let minutes = 3;
    if (words(part) > 18) minutes += 1;
    if (i === 1 && nested >= 4) minutes += 2;
    items.push({ item: schedulePartLabel(part, i), minutes, part: i + 1 });
  });

  let flight = plannedFlightMinutes(lesson);
  let flightDetail = 'Practice the maneuver with the instructor demonstrating, coaching, and intervening as needed.';
  if (isMostlyOral(lesson)) {
    flightDetail =
      'Practice in flight when conditions allow; otherwise cover the same elements orally during this block.';
  }
  if (/taxiing|engine-starting|before-takeoff-check/.test(String(lesson.id || ''))) {
    flightDetail =
      'Apply the procedure on the ground and through the launch, with the instructor coaching and intervening as needed.';
  }
  items.push({ item: 'Flight Lesson', minutes: flight, detail: flightDetail });

  let postflight = 5;
  if (errors >= 4) postflight += 2;
  if (errors >= 6) postflight += 1;
  items.push({
    item: 'Postflight discussion',
    minutes: postflight,
    detail: 'Compare the flight with the completion standards, review errors seen, and set the next practice.'
  });

  const total = items.reduce((sum, it) => sum + it.minutes, 0);
  return { items, total_minutes: total, flight_minutes: flight };
}

function splitObjectiveAndStandards(lesson) {
  const body = String(lesson.objective_and_completion_standard || '').trim();
  const paragraphs = body ? body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : [];
  const completion = [];
  const objective = [];
  let collectingList = false;
  for (const p of paragraphs) {
    if (collectingList && /^[-*]\s+/.test(p)) {
      completion.push(p);
      continue;
    }
    collectingList = false;
    if (/^\*\*(Completion|Private PTS \(FAA-S-8081-22A\) completion standards)/i.test(p)) {
      completion.push(p);
      collectingList = /:\*\*\s*$/.test(p);
    } else if (/^\*\*Commercial PTS \(FAA-S-8081-23B\):\*\*\s*approach/i.test(p)) {
      completion.push(p);
    } else if (/^\*\*If no crosswind:\*\*/i.test(p)) {
      completion.push(p);
    } else if (/^\*\*Demonstration standard:\*\*/i.test(p)) {
      completion.push(p);
    } else if (/^\*\*Private\/Commercial:\*\*\s*maintain/i.test(p)) {
      completion.push(p);
      objective.push(p);
    } else {
      objective.push(p);
      // Standards stated as tolerances inside a teaching paragraph also belong in Completion Standards.
      if (/\bPTS\b/.test(p) && /(±|\+10|knots|bank|heading|recover)/i.test(p) && !/completion standards/i.test(p)) {
        completion.push(p);
      }
    }
  }
  return { objectiveParagraphs: objective, completionParagraphs: completion };
}

function draftCompletionStandards(lesson, completionParagraphs) {
  if (completionParagraphs.length) return completionParagraphs.join('\n\n');
  const standards = paragraphsFor(lesson).filter(
    (p) => /\bPTS\b/.test(p) || /standard/i.test(p) || /(±|\+10|−5)\s*\d*\s*(knots|°|feet)/.test(p)
  );
  const lines = standards.map((p) => `- ${p.replace(/\n/g, ' ')}`);
  lines.push(
    `- The learner meets the objective — ${String(lesson.student_objective || '').replace(/\.$/, '')} — consistently, with the instructor coaching only for safety.`
  );
  return lines.join('\n');
}

function paragraphsFor(lesson) {
  const body = String(lesson.objective_and_completion_standard || '').trim();
  return body ? body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : [];
}

function draftStudentActions(lesson) {
  const sequence = String(lesson.teaching_sequence || '');
  const parts = teachingSequenceParts(sequence);
  const studentSteps = parts.filter((p) => /\bstudent\b/i.test(p));
  const lines = [
    '- Review the affirmation, objective, and completion standards before the discussion.',
    '- Ask questions during the briefing and restate the key points in your own words.'
  ];
  if (studentSteps.length) {
    lines.push('- During the lesson parts:');
    for (const step of studentSteps) {
      lines.push(`  - ${step.replace(/\*\*/g, '').trim()}`);
    }
  } else {
    lines.push('- Follow each instructor demonstration, then practice the maneuver while naming the cues you use.');
  }
  lines.push(
    '- In flight, fly the maneuver, apply the corrections the instructor coaches, and hand over the controls promptly when asked.',
    '- After landing, compare your performance with the completion standards and answer the understanding check.',
    '- Add questions or reflections to the Notes Log.'
  );
  return lines.join('\n');
}

function equipmentIntro(lesson) {
  const id = String(lesson.id || '');
  const items = ['Training glider with its flight manual (GFM), checklist, and airspeed/limit placards'];
  if (/self-launch/.test(id)) {
    items.push('Motorglider used for the lesson and that aircraft’s GFM procedures');
  }
  if (/aerotow|before-takeoff-check|tow-release|slack-line|boxing|maintaining-tow/.test(id)) {
    items.push('Towplane, towline with the correct weak link, and a briefed wing runner / tow pilot');
  }
  if (/ground-tow/.test(id)) {
    items.push('Ground-launch equipment (winch or automobile), cable, weak link, and briefed launch crew');
  }
  if (lesson.teaching_aid) items.push(`Teaching aid: ${lesson.teaching_aid}`);
  return `**Equipment:**\n${items.map((i) => `- ${i}`).join('\n')}\n\n**Setup and safety:**\n${String(
    lesson.setup_and_safety || ''
  ).trim()}`;
}

const OBJECTIVE_LABEL_RE =
  /^\s*(?:\*\*|__)?\s*(?:student|learner|lesson|learning|overall|performance|terminal)?\s*objectives?\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*/i;

const OBJECTIVE_HEADING_RE =
  /^\s*(?:#{1,6}\s*|(?:\*\*|__))?\s*(?:student|learner|lesson|learning|overall|performance|terminal)?\s*objectives?\s*:?\s*(?:\*\*|__)?\s*:?\s*$/i;

function objectiveKey(text) {
  return String(text || '')
    .replace(/\*\*|__/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Objective text as one flowing section: no "Learner objective" label or similar
 * sub-heading, and no paragraph that repeats the objective statement or an
 * earlier paragraph word for word.
 */
export function cleanObjectiveText(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  const blocks = raw.split(/\n{2,}/);
  const kept = [];
  const seen = new Set();
  for (let block of blocks) {
    const lines = block.split('\n').filter((line) => !OBJECTIVE_HEADING_RE.test(line));
    if (!lines.length) continue;
    block = lines.join('\n').replace(OBJECTIVE_LABEL_RE, '').trim();
    if (!block) continue;
    const key = objectiveKey(block);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    kept.push(block);
  }
  return kept.join('\n\n');
}

export function isRestructuredLesson(lesson) {
  return Boolean(lesson && Array.isArray(lesson.schedule) && lesson.schedule_version === 2);
}

/**
 * Map a lesson in the earlier layout onto the new section structure.
 * Already-restructured lessons are returned unchanged. Legacy fields are kept
 * so older consumers keep working.
 */
export function toRestructuredLesson(lesson) {
  if (!lesson || typeof lesson !== 'object') return lesson;
  if (isRestructuredLesson(lesson)) {
    const cleaned = cleanObjectiveText(lesson.objective);
    return cleaned === lesson.objective ? lesson : { ...lesson, objective: cleaned };
  }

  const { objectiveParagraphs, completionParagraphs } = splitObjectiveAndStandards(lesson);
  const schedule = buildSchedule(lesson);
  const objectiveText = cleanObjectiveText(
    [lesson.student_objective ? String(lesson.student_objective).trim() : '', objectiveParagraphs.join('\n\n')]
      .filter(Boolean)
      .join('\n\n')
  );

  return {
    ...lesson,
    schedule_version: 2,
    section_order: LESSON_SECTION_ORDER.map((s) => s.key),
    affirmation: String(lesson.instructor_affirmation || '').trim(),
    objective: objectiveText,
    schedule: schedule.items,
    schedule_total_minutes: schedule.total_minutes,
    planned_flight_minutes: schedule.flight_minutes,
    equipment_setup_safety: equipmentIntro(lesson),
    instructor_actions: String(lesson.teaching_sequence || '').trim(),
    student_actions: draftStudentActions(lesson),
    completion_standards: draftCompletionStandards(lesson, completionParagraphs),
    notes_log: NOTES_LOG_TEXT
  };
}

/** Display title for section 6 (Learner Actions vs Instructor Practice Actions). */
export function sectionSixTitle(lesson) {
  if (lesson?.student_actions_title) return String(lesson.student_actions_title);
  if (lesson?.instructor_only || String(lesson?.area || '') === 'XIII') {
    return 'Instructor Practice Actions';
  }
  return 'Learner Actions';
}

/** Ordered sections for rendering or export: [{ number, key, title, ... }]. */
export function lessonSections(lesson) {
  const l = toRestructuredLesson(lesson);
  return LESSON_SECTION_ORDER.map((s) => {
    if (s.key === 'student_actions') {
      return { ...s, title: sectionSixTitle(l), lesson: l };
    }
    return { ...s, lesson: l };
  });
}
