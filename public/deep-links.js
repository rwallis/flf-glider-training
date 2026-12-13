/**
 * Deep-link parse / build for the FLF study SPA.
 * Loaded as a classic script (window.FlfDeepLinks) and imported by Node tests.
 */
(function (root) {
  const TRACK_IDS = ['commercial', 'common', 'aircraft_233', 'foi', 'cfi_g', 'private', 'private_ground', 'lessons'];
  const TRACK_ALIASES = {
    commercial: 'commercial',
    common: 'common',
    aircraft_233: 'aircraft_233',
    'aircraft-233': 'aircraft_233',
    '2-33': 'aircraft_233',
    '233': 'aircraft_233',
    'sgs-233': 'aircraft_233',
    'sgs233': 'aircraft_233',
    foi: 'foi',
    cfi_g: 'cfi_g',
    'cfi-g': 'cfi_g',
    cfig: 'cfi_g',
    private: 'private',
    private_ground: 'private_ground',
    'private-ground': 'private_ground',
    ground: 'private_ground',
    lessons: 'lessons',
    lesson: 'lessons'
  };
  const TRACK_SLUG = {
    commercial: 'commercial',
    common: 'common',
    aircraft_233: '2-33',
    foi: 'foi',
    cfi_g: 'cfi-g',
    private: 'private',
    private_ground: 'ground',
    lessons: 'lessons'
  };
  const MODES = ['due', 'new', 'all', 'weak', 'difficult', 'missed'];
  const SORTS = ['schedule', 'number'];
  const GRADES = ['again', 'hard', 'good', 'easy'];
  const LIMITS = [10, 20, 40, 80, 200, 500];
  const VOCAB_COURSES = ['foi', 'aircraft_233', 'common', 'private', 'commercial', 'cfi_g'];
  const SECTIONS = {
    1: 'affirmation',
    affirmation: 'affirmation',
    2: 'objective',
    objective: 'objective',
    3: 'schedule',
    schedule: 'schedule',
    4: 'equipment',
    equipment: 'equipment',
    'equipment-setup-safety': 'equipment',
    equipment_setup_safety: 'equipment',
    5: 'instructor-actions',
    'instructor-actions': 'instructor-actions',
    instructor_actions: 'instructor-actions',
    6: 'student-actions',
    'student-actions': 'student-actions',
    student_actions: 'student-actions',
    'learner-actions': 'student-actions',
    learner_actions: 'student-actions',
    7: 'completion',
    completion: 'completion',
    'completion-standards': 'completion',
    completion_standards: 'completion',
    8: 'common-errors',
    'common-errors': 'common-errors',
    common_errors: 'common-errors',
    errors: 'common-errors',
    9: 'teaching-aid',
    'teaching-aid': 'teaching-aid',
    teaching_aid_and_understanding_check: 'teaching-aid',
    10: 'references',
    references: 'references',
    11: 'notes',
    notes: 'notes',
    'notes-log': 'notes',
    notes_log: 'notes',
    lessonnoteslog: 'notes'
  };
  const SECTION_HASH = {
    affirmation: 'affirmation',
    objective: 'objective',
    schedule: 'schedule',
    equipment: 'equipment',
    'instructor-actions': 'instructor-actions',
    'student-actions': 'student-actions',
    completion: 'completion',
    'common-errors': 'common-errors',
    'teaching-aid': 'teaching-aid',
    references: 'references',
    notes: 'notes'
  };

  function decodePart(value) {
    try {
      return decodeURIComponent(String(value || ''));
    } catch {
      return String(value || '');
    }
  }

  function slugTerm(term) {
    return String(term || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function resolveTrack(raw) {
    const key = String(raw || '').trim().toLowerCase();
    return TRACK_ALIASES[key] || null;
  }

  function resolveVocabCourse(raw) {
    const track = resolveTrack(raw);
    if (track && (VOCAB_COURSES.includes(track) || track === 'private_ground')) return track;
    const id = String(raw || '').trim();
    if (VOCAB_COURSES.includes(id)) return id;
    return track;
  }

  function resolveSection(raw) {
    const key = String(raw || '').trim().toLowerCase().replace(/^#/, '');
    if (!key) return '';
    return SECTIONS[key] || '';
  }

  function parseQuery(search) {
    const q = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    q.delete('_refresh');
    return q;
  }

  function readStudyQuery(q, base) {
    const modeRaw = String(q.get('filter') || q.get('mode') || base.mode || 'due').toLowerCase();
    const sortRaw = String(q.get('order') || q.get('sort') || base.sort || 'schedule').toLowerCase();
    const limitRaw = Number(q.get('limit'));
    const grades = String(q.get('grades') || '')
      .split(',')
      .map((g) => g.trim().toLowerCase())
      .filter((g) => GRADES.includes(g));
    const panelRaw = String(q.get('panel') || '').toLowerCase();
    return {
      mode: MODES.includes(modeRaw) ? modeRaw : 'due',
      sort: sortRaw === 'number' || sortRaw === 'by-number' || sortRaw === 'by#' ? 'number' : 'schedule',
      topic: String(q.get('topic') || '').trim(),
      limit: LIMITS.includes(limitRaw) ? limitRaw : (base.limit || 20),
      grades,
      cardId: base.cardId || String(q.get('card') || '').trim() || '',
      panel: base.panel || (['figure', 'details', 'calc'].includes(panelRaw) ? panelRaw : '')
    };
  }

  function emptyRoute(view) {
    return {
      view: view || 'home',
      fallback: false,
      fallbackTo: '',
      track: 'commercial',
      mode: 'due',
      sort: 'schedule',
      topic: '',
      limit: 20,
      grades: [],
      cardId: '',
      panel: '',
      lessonId: '',
      section: '',
      lessonFilter: '',
      vocabCourse: '',
      vocabTerm: '',
      vocabMode: 'list',
      aircraftPage: 'hub',
      classId: '',
      classLive: false,
      leagueUser: '',
      unknownCourse: false,
      lessonQuizId: '',
      lessonQuizOrigin: '',
      lessonPresentationId: ''
    };
  }

  function homeFallback() {
    const route = emptyRoute('home');
    route.fallback = true;
    route.fallbackTo = 'home';
    return route;
  }

  function parseAppLocation(input) {
    let pathname = '/';
    let search = '';
    let hash = '';
    if (input && typeof input === 'object' && input.pathname != null) {
      pathname = input.pathname || '/';
      search = input.search || '';
      hash = input.hash || '';
    } else {
      const raw = String(input || '/');
      try {
        const url = new URL(raw, 'http://flf.local');
        pathname = url.pathname;
        search = url.search;
        hash = url.hash;
      } catch {
        pathname = raw.split('?')[0].split('#')[0] || '/';
      }
    }

    let path = pathname || '/';
    if (path.length > 1) path = path.replace(/\/+$/, '');
    if (path === '/index.html') path = '/';

    const parts = path.split('/').filter(Boolean).map(decodePart);
    const q = parseQuery(search);
    const hashSection = resolveSection(hash);
    const querySection = resolveSection(q.get('section') || '');

    if (!parts.length || parts[0] === 'home') {
      return emptyRoute('home');
    }

    const head = parts[0];

    if (head === 'study' || head === 'cards' || head === 'card') {
      const route = emptyRoute('study');
      if (head === 'study' && parts[1] === 'card') {
        route.cardId = parts[2] || '';
        if (parts[3] === 'figure') route.panel = 'figure';
        else if (parts[3] === 'details') route.panel = 'details';
        else if (parts[3] === 'calculator' || parts[3] === 'calc') route.panel = 'calc';
        else if (parts[3]) {
          route.fallback = true;
          route.fallbackTo = 'study';
        }
      } else if (head === 'cards' || head === 'card') {
        route.cardId = parts[1] || '';
        if (!route.cardId) {
          route.fallback = true;
          route.fallbackTo = 'study';
        }
        if (parts[2] === 'figure') route.panel = 'figure';
        else if (parts[2] === 'details') route.panel = 'details';
        else if (parts[2] === 'calculator' || parts[2] === 'calc') route.panel = 'calc';
        else if (parts[2]) {
          route.fallback = true;
          route.fallbackTo = 'study';
          route.panel = '';
        }
      } else if (parts[1]) {
        const track = resolveTrack(parts[1]);
        if (!track) {
          route.unknownCourse = true;
          route.fallback = true;
          route.fallbackTo = 'study';
          route.track = 'commercial';
        } else {
          route.track = track;
        }
        if (parts[2] && MODES.includes(parts[2])) route.mode = parts[2];
      }
      const study = readStudyQuery(q, route);
      route.mode = parts[2] && MODES.includes(parts[2]) && head === 'study' && parts[1] !== 'card'
        ? parts[2]
        : study.mode;
      route.sort = study.sort;
      route.topic = study.topic;
      route.limit = study.limit;
      route.grades = study.grades;
      if (!route.cardId) route.cardId = study.cardId;
      if (!route.panel) route.panel = study.panel;
      if (q.get('course') || q.get('track')) {
        const fromQuery = resolveTrack(q.get('course') || q.get('track'));
        if (fromQuery) route.track = fromQuery;
      }
      if (route.track === 'lessons') {
        const lesson = String(q.get('lesson') || '').trim();
        if (lesson) {
          route.lessonQuizId = lesson;
          route.lessonQuizOrigin = 'study';
          route.topic = 'lesson_' + lesson;
          if (!q.get('filter') && !q.get('mode') && !(parts[2] && MODES.includes(parts[2]))) {
            route.mode = 'all';
          }
        }
      }
      return route;
    }

    if (head === 'lessons' || head === 'lesson') {
      const route = emptyRoute('lessons');
      route.lessonId = parts[1] || '';
      route.lessonFilter = String(q.get('q') || '').trim();
      if (parts[2] === 'quiz') {
        route.lessonQuizId = route.lessonId;
        route.lessonQuizOrigin = 'lesson';
        route.view = 'study';
        route.track = 'lessons';
        route.topic = route.lessonId ? 'lesson_' + route.lessonId : '';
        route.mode = 'all';
        return route;
      }
      if (parts[2] === 'presentation') {
        route.lessonPresentationId = route.lessonId;
        route.view = 'lessons';
        return route;
      }
      route.section = hashSection || querySection || resolveSection(parts[2] || '');
      if (parts[2] && !resolveSection(parts[2])) {
        route.fallback = true;
        route.fallbackTo = 'lessons';
      }
      return route;
    }

    if (head === 'vocab' || head === 'vocabulary') {
      const route = emptyRoute('vocabulary');
      if (parts[1]) {
        const course = resolveVocabCourse(parts[1]);
        if (!course) {
          route.fallback = true;
          route.fallbackTo = 'vocabulary';
        } else {
          route.vocabCourse = course;
        }
      }
      if (parts[2] === 'flash' || parts[2] === 'flashcards') {
        route.vocabMode = 'flash';
      } else if (parts[2] === 'term' && parts[3]) {
        route.vocabTerm = parts.slice(3).join('/');
      } else if (parts[2]) {
        route.vocabTerm = parts.slice(2).join('/');
      }
      if (q.get('term')) route.vocabTerm = String(q.get('term'));
      if (q.get('mode') === 'flash') route.vocabMode = 'flash';
      return route;
    }

    if (head === 'aircraft') {
      const route = emptyRoute('aircraft');
      const page = String(parts[1] || '').toLowerCase();
      if (!page || page === 'hub') route.aircraftPage = 'hub';
      else if (['sgs233', 'sgs-233', '2-33', '233', 'polar', 'sgs-2-33'].includes(page)) {
        route.aircraftPage = 'sgs233';
      } else {
        route.aircraftPage = 'hub';
        route.fallback = true;
        route.fallbackTo = 'aircraft';
      }
      return route;
    }

    if (head === 'league' || head === 'progress') {
      const route = emptyRoute('progress');
      route.leagueUser = parts[1] || String(q.get('user') || '').trim();
      return route;
    }

    if (head === 'classes') {
      const route = emptyRoute('classes');
      route.classId = parts[1] || '';
      route.classLive = parts[2] === 'live';
      if (parts[2] && parts[2] !== 'live') {
        route.fallback = true;
        route.fallbackTo = 'classes';
        route.classLive = false;
      }
      return route;
    }

    if (head === 'classes-admin' || head === 'admin-class' || head === 'adminClass') {
      const route = emptyRoute('adminClass');
      route.classId = parts[1] || '';
      route.classLive = parts[2] === 'live';
      return route;
    }

    if (head === 'admin') {
      return emptyRoute('admin');
    }

    return homeFallback();
  }

  function studyParams(route, { cardInQuery } = {}) {
    const q = new URLSearchParams();
    if (route.mode && route.mode !== 'due') q.set('filter', route.mode);
    if (route.sort && route.sort !== 'schedule') q.set('order', route.sort);
    if (route.topic && !(route.lessonQuizId && route.lessonQuizOrigin === 'study')) q.set('topic', route.topic);
    if (route.limit && Number(route.limit) !== 20) q.set('limit', String(route.limit));
    if (route.grades && route.grades.length) q.set('grades', route.grades.join(','));
    if (cardInQuery && route.cardId) q.set('card', route.cardId);
    if (route.lessonQuizId && route.lessonQuizOrigin === 'study') q.set('lesson', route.lessonQuizId);
    const s = q.toString();
    return s ? '?' + s : '';
  }

  function pathForRoute(route) {
    const r = route || emptyRoute('home');
    const view = r.view || 'home';
    if (view === 'home') return '/';
    if (view === 'study' && r.lessonQuizId && r.lessonQuizOrigin === 'lesson') {
      return '/lessons/' + encodeURIComponent(r.lessonQuizId) + '/quiz';
    }
    if (view === 'study') {
      if (r.lessonQuizId && r.lessonQuizOrigin === 'study') {
        const copy = { ...r, lessonQuizOrigin: 'study', cardId: '' };
        const slug = TRACK_SLUG.lessons;
        return '/study/' + slug + studyParams(copy);
      }
      if (r.cardId) {
        let path = '/cards/' + encodeURIComponent(r.cardId);
        if (r.panel === 'figure') path += '/figure';
        else if (r.panel === 'details') path += '/details';
        else if (r.panel === 'calc') path += '/calculator';
        return path + studyParams(r);
      }
      const slug = TRACK_SLUG[r.track] || r.track || 'commercial';
      return '/study/' + encodeURIComponent(slug) + studyParams(r);
    }
    if (view === 'lessons') {
      if (r.lessonPresentationId) {
        return '/lessons/' + encodeURIComponent(r.lessonPresentationId) + '/presentation';
      }
      if (r.lessonId) {
        let path = '/lessons/' + encodeURIComponent(r.lessonId);
        if (r.section && SECTION_HASH[r.section]) path += '#' + SECTION_HASH[r.section];
        return path;
      }
      const q = r.lessonFilter ? ('?q=' + encodeURIComponent(r.lessonFilter)) : '';
      return '/lessons' + q;
    }
    if (view === 'vocabulary') {
      if (!r.vocabCourse) return '/vocab';
      const course = TRACK_SLUG[r.vocabCourse] || r.vocabCourse;
      let path = '/vocab/' + encodeURIComponent(course);
      if (r.vocabMode === 'flash' && !r.vocabTerm) path += '/flash';
      else if (r.vocabTerm) path += '/term/' + encodeURIComponent(slugTerm(r.vocabTerm) || r.vocabTerm);
      return path;
    }
    if (view === 'aircraft') {
      return r.aircraftPage === 'sgs233' ? '/aircraft/sgs-233' : '/aircraft';
    }
    if (view === 'progress') {
      return r.leagueUser ? '/league/' + encodeURIComponent(r.leagueUser) : '/league';
    }
    if (view === 'classes') {
      if (!r.classId) return '/classes';
      return '/classes/' + encodeURIComponent(r.classId) + (r.classLive ? '/live' : '');
    }
    if (view === 'adminClass') {
      if (!r.classId) return '/classes-admin';
      return '/classes-admin/' + encodeURIComponent(r.classId) + (r.classLive ? '/live' : '');
    }
    if (view === 'admin') return '/admin';
    return '/';
  }

  function authorizeRoute(route, access) {
    const next = { ...(route || emptyRoute('home')) };
    const isAdmin = Boolean(access && access.isAdmin);
    const canSeeClasses = Boolean(access && access.canSeeClasses);
    const instructorOnly = new Set(
      Array.isArray(access && access.instructorOnlyLessonIds)
        ? access.instructorOnlyLessonIds
        : []
    );
    if (next.view === 'admin' && !isAdmin) {
      const home = emptyRoute('home');
      home.fallback = true;
      home.fallbackTo = 'home';
      home.denied = 'admin';
      return home;
    }
    if ((next.view === 'classes' || next.view === 'adminClass') && !canSeeClasses) {
      const home = emptyRoute('home');
      home.fallback = true;
      home.fallbackTo = 'home';
      home.denied = 'classes';
      return home;
    }
    if (!isAdmin && next.view === 'lessons' && next.lessonId && instructorOnly.has(next.lessonId)) {
      const lessons = emptyRoute('lessons');
      lessons.fallback = true;
      lessons.fallbackTo = 'lessons';
      lessons.denied = 'instructor_lesson';
      return lessons;
    }
    if (
      !isAdmin &&
      next.view === 'lessons' &&
      next.lessonPresentationId &&
      instructorOnly.has(next.lessonPresentationId)
    ) {
      const lessons = emptyRoute('lessons');
      lessons.fallback = true;
      lessons.fallbackTo = 'lessons';
      lessons.denied = 'instructor_lesson';
      return lessons;
    }
    if (
      !isAdmin &&
      next.view === 'study' &&
      next.track === 'lessons' &&
      next.lessonQuizId &&
      instructorOnly.has(next.lessonQuizId)
    ) {
      const study = emptyRoute('study');
      study.track = 'lessons';
      study.fallback = true;
      study.fallbackTo = 'study';
      study.denied = 'instructor_lesson';
      return study;
    }
    if (next.sort === 'number' && !isAdmin) next.sort = 'schedule';
    if (next.limit > 80 && !isAdmin && ![10, 20, 40, 80].includes(Number(next.limit))) {
      next.limit = 80;
    }
    return next;
  }

  function differsOnlyBySearchText(current, next) {
    try {
      const a = new URL(current, 'http://flf.local');
      const b = new URL(next, 'http://flf.local');
      if (a.pathname !== b.pathname || a.hash !== b.hash) return false;
      const aq = new URLSearchParams(a.search);
      const bq = new URLSearchParams(b.search);
      const aText = aq.get('q') || '';
      const bText = bq.get('q') || '';
      aq.delete('q');
      bq.delete('q');
      return aText !== bText && aq.toString() === bq.toString();
    } catch {
      return false;
    }
  }

  const api = {
    TRACK_IDS,
    parseAppLocation,
    pathForRoute,
    authorizeRoute,
    resolveTrack,
    resolveSection,
    slugTerm,
    differsOnlyBySearchText
  };

  root.FlfDeepLinks = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
