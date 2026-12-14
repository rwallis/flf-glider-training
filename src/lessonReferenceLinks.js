/**
 * Map lesson-plan reference citations to authoritative public URLs.
 * Format stored in content: "Human-readable citation — https://..."
 * References with no public source stay plain text.
 */

const FAA = 'https://www.faa.gov';
const AIM = `${FAA}/air_traffic/publications/atpubs/aim_html`;
/** GFH chapter PDFs (FAA-H-8083-13). */
const GFH_CH = (n) =>
  `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook/gfh_chapter_${n}.pdf`;
/**
 * AIH chapter PDFs (FAA-H-8083-9): files are numbered cover=00 … so chapter N → (N+2).
 * Example: chapter 3 → 05_aih_chapter_3.pdf
 */
const AIH_CH = (n) =>
  `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/${String(
    Number(n) + 2
  ).padStart(2, '0')}_aih_chapter_${n}.pdf`;
/**
 * PHAK chapter PDFs (FAA-H-8083-25): same (N+2) file prefix as AIH.
 * Example: chapter 5 → 07_phak_ch5.pdf
 */
const PHAK_CH = (n) =>
  `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/${String(
    Number(n) + 2
  ).padStart(2, '0')}_phak_ch${n}.pdf`;

const URLS = {
  gfhFull: `${FAA}/sites/faa.gov/files/Glider-Flying-Handbook.pdf`,
  gfhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/glider_handbook`,
  phakPdf: `${FAA}/regulations_policies/handbooks_manuals/aviation/faa-h-8083-25c.pdf`,
  phakHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/phak`,
  aihPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook/aviation_instructors_handbook.pdf`,
  aihHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/aviation_instructors_handbook`,
  afhHub: `${FAA}/regulations_policies/handbooks_manuals/aviation/airplane_handbook`,
  afhPdf: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/airplane_handbook/00_afh_full.pdf`,
  riskPdf: `${FAA}/sites/faa.gov/files/2022-06/risk_management_handbook_2A.pdf`,
  riskHub: `${FAA}/regulationspolicies/handbooksmanuals/risk-management-handbook-faa-h-8083-2a`,
  weightBalance: `${FAA}/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/FAA-H-8083-1.pdf`,
  weatherHub: `${FAA}/regulationspolicies/handbooksmanuals/aviation/faa-h-8083-28-aviation-weather-handbook`,
  aimRoot: `${AIM}/`,
  ptsPrivateGlider: `${FAA}/training_testing/testing/acs/private_glider_pts_22.pdf`,
  ptsCommercialGlider: `${FAA}/training_testing/testing/acs/commercial_glider_pts_23.pdf`,
  ptsCfiGlider: `${FAA}/training_testing/testing/acs/cfi_glider_pts_8.pdf`,
  ptsIndex: `${FAA}/training_testing/testing/test_standards`,
  ac6165k: `${FAA}/documentlibrary/media/advisory_circular/ac_61-65K.pdf`,
  ac9066c: `${FAA}/documentLibrary/media/Advisory_Circular/AC_90-66C.pdf`,
  ac150534018: `${FAA}/documentLibrary/media/Advisory_Circular/150_5340_18F.pdf`,
  ac150534018Page: `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/150/5340-18`,
  ac15053401: `${FAA}/documentLibrary/media/Advisory_Circular/150_5340_1L.pdf`,
  ac15053401Page: `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/150/5340-1`,
  chartSupplement: `${FAA}/air_traffic/flight_info/aeronav/digital_products/dafd/`,
  sectional: `${FAA}/air_traffic/flight_info/aeronav/digital_products/vfr/`,
  chartGuide: `${FAA}/air_traffic/flight_info/aeronav/digital_products/aero_guide`,
  aviationWeather: 'https://aviationweather.gov/',
  handbooksIndex: `${FAA}/regulations_policies/handbooks_manuals/aviation`,
  sgs233: '/aircraft/sgs-233-flight-erection-maintenance-manual.pdf'
};

/** Patterns that intentionally stay plain (club/local/private sources). */
export const PLAIN_REFERENCE_PATTERNS = [
  /^Club /i,
  /^Local /i,
  /^FLF `/i,
  /^FLF commercial/i,
  /^FLF polar/i,
  /^FLF field/i,
  /^FLF weather/i,
  /^Commercial study guide/i,
  /^CFI-G question bank/i,
  /^SSA \/ local soaring/i,
  /^SSA Standard American Soaring Signals/i,
  /^Soaring Flight Manual/i,
  /^Obtaining Weather Information lesson/i,
  /private-bank Figures/i,
  /`schweizer-2-33-supplement\.md`/i,
  /`commercial-glider-practical-study-guide\.md`/i,
  /content\/cfi-g-import/i,
  /^TCDS\b/i
];

function ecfrSection(section) {
  const clean = String(section).replace(/^§\s*/, '').trim();
  return `https://www.ecfr.gov/current/title-14/section-${clean}`;
}

function stripExistingUrl(text) {
  return String(text || '')
    .replace(/(?:\s*[—–-]\s*)?(?:https?:\/\/\S+|\/aircraft\/\S+)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstCfrSection(text) {
  const m = String(text).match(/§?\s*((?:61|91|43|119)\.\d+[a-z]?(?:\([a-z0-9]+\))?)/i);
  return m ? m[1].replace(/§\s*/, '') : null;
}

function aimUrlFromText(text) {
  const t = String(text);
  // AIM 4-3-13 style
  const para = t.match(/\bAIM\s+(\d+)-(\d+)(?:-(\d+))?/i);
  if (para) {
    const chap = para[1];
    const sec = para[2];
    const anchor = para[3] ? `#${chap}-${sec}-${para[3]}` : '';
    return `${AIM}/chap${chap}_section_${sec}.html${anchor}`;
  }
  // AIM Chapter 2 — Section 1 / Section 3
  const chapSec = t.match(/AIM\s+Chapter\s+(\d+)[\s\S]*?Section\s+(\d+)/i);
  if (chapSec) return `${AIM}/chap${chapSec[1]}_section_${chapSec[2]}.html`;
  const chapOnly = t.match(/AIM\s+Chapter\s+(\d+)/i);
  if (chapOnly) return `${AIM}/chap_${chapOnly[1]}.html`;
  if (/\bAIM\b/i.test(t) && /sterile/i.test(t)) return `${AIM}/chap4_section_3.html`;
  if (/\bAIM\b/i.test(t) && /aeromedical|fitness|oxygen/i.test(t)) {
    return `${AIM}/chap8_section_1.html`;
  }
  if (/\bAIM\b/i.test(t) && /collision/i.test(t)) return `${AIM}/chap7_section_5.html`;
  if (/\bAIM\b/i.test(t) && /emergency|121\.5/i.test(t)) return `${AIM}/chap6_section_3.html`;
  if (/\bAIM\b/i.test(t) && /airspace/i.test(t)) return `${AIM}/chap3_section_1.html`;
  if (/\bAeronautical Information Manual\b/i.test(t) || /\bAIM\b/.test(t)) return URLS.aimRoot;
  return null;
}

function chapterNumberNear(text, bookRe) {
  const t = String(text);
  // "GFH Ch. 7" / "PHAK Chapter 14" / "AIH (FAA-H-8083-9) Chapter 2"
  const near = t.match(
    new RegExp(
      String.raw`(?:${bookRe.source})[^\n]{0,100}?\bCh(?:apter|\.)?\s*(\d{1,2})\b`,
      'i'
    )
  );
  if (near) return Number(near[1]);
  // "Chapter 3 — The Learning Process" when the book name appears elsewhere on the line
  if (bookRe.test(t)) {
    const bare = t.match(/\bCh(?:apter|\.)?\s*(\d{1,2})\b/i);
    if (bare) return Number(bare[1]);
  }
  return null;
}

/** True when the line cites GFH positively (not only “not in GFH”). */
function citesGfh(text) {
  const t = String(text);
  if (/Glider Flying Handbook|FAA-H-8083-13/i.test(t)) return true;
  const withoutNegation = t.replace(/\bnot\s+(?:in\s+)?GFH\b/gi, '');
  return /\bGFH\b/i.test(withoutNegation);
}

function gfhChapter(text) {
  if (!citesGfh(text)) return null;
  return chapterNumberNear(text, /GFH|Glider Flying Handbook|FAA-H-8083-13/i);
}

function aihChapter(text) {
  const n = chapterNumberNear(text, /AIH|Aviation Instructor.?s Handbook|FAA-H-8083-9/i);
  if (n) return n;
  // Topic-based AIH chapter mapping (matches existing lesson link targets for 8083-9)
  if (/Human Behavior/i.test(text)) return 2;
  if (/Learning Process/i.test(text)) return 3;
  if (/Instructional Aids/i.test(text)) return 5;
  if (/Teaching Methods|teaching methods and student supervision/i.test(text)) return 5;
  if (/Critique and Evaluation|Critique & Evaluation|Assessment of Piloting/i.test(text)) return 6;
  if (/Planning Instructional Activity|Lesson Plans|blocks of learning/i.test(text)) return 7;
  if (/Instructor as a Professional|Responsibilities of Aviation Instructors|professionalism/i.test(text)) {
    return 8;
  }
  return null;
}

/** PHAK chapter when Ch./Chapter N is cited, or a well-known topic title. */
function phakChapter(text) {
  const t = String(text);
  if (!/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i.test(t)) return null;
  const n = chapterNumberNear(t, /PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i);
  if (n) return n;
  // Prefer GFH when it is named first on a dual-cite line without an explicit PHAK chapter.
  const phakPos = t.search(/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i);
  const gfhPos = t.search(/GFH|Glider Flying Handbook|FAA-H-8083-13/i);
  if (gfhPos >= 0 && (phakPos < 0 || gfhPos < phakPos)) return null;
  if (/Aeromedical/i.test(t)) return 17;
  if (/Airport Operations|airport signs/i.test(t)) return 14;
  if (/airspace/i.test(t)) return 15;
  if (/weather theory|temperature\/dew-point|cumulus-base/i.test(t)) return 12;
  if (/Aerodynamics of Flight|relative wind|\bAoA\b/i.test(t)) return 5;
  if (/principles of flight|primary control/i.test(t)) return 4;
  if (/weight and balance/i.test(t)) return 10;
  if (/navigation and charting/i.test(t)) return 16;
  if (/human factors|collision avoidance/i.test(t)) return 2;
  if (/high-lift|drag device/i.test(t)) return 6;
  return null;
}

function resolveUrl(label) {
  const text = label;

  // Advisory circulars
  if (/AC\s*61-65/i.test(text)) return URLS.ac6165k;
  if (/AC\s*61-83/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-83K.pdf`;
  }
  if (/AC\s*61-91/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-91K.pdf`;
  }
  if (/AC\s*61-98/i.test(text)) {
    return `${FAA}/documentLibrary/media/Advisory_Circular/AC_61-98E.pdf`;
  }
  if (/AC\s*90-66/i.test(text)) return URLS.ac9066c;
  if (/AC\s*150\/5340-18/i.test(text)) return URLS.ac150534018;
  if (/AC\s*150\/5340-1\b/i.test(text)) return URLS.ac15053401;
  if (/AC\s*61-67/i.test(text)) {
    return `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/61-67`;
  }
  if (/AC\s*61-94/i.test(text)) {
    // Self-launch / powered-glider related AC — link to AC search page if PDF unknown
    return `${FAA}/regulations_policies/advisory_circulars/index.cfm/go/document.information/documentNumber/61-94`;
  }
  if (/^Advisory Circulars\b/i.test(text)) {
    return `${FAA}/regulations_policies/advisory_circulars/`;
  }

  // FAASafety / WINGS
  if (/FAASafety\.gov\s+WINGS\s+FAQ/i.test(text)) {
    return 'https://www.faasafety.gov/onlinehelp/faq.aspx';
  }
  if (/FAASafety\.gov\s+WINGS|WINGS.?Pilot Proficiency/i.test(text)) {
    return 'https://www.faasafety.gov/WINGS/pub/default.aspx';
  }

  // Federal Register (instructor certificate expiration rule)
  if (/Federal Register.*Expiration Date on a Flight Instructor/i.test(text)) {
    return 'https://www.federalregister.gov/documents/2024/10/01/2024-22018/removal-of-expiration-date-on-a-flight-instructor-certificate-additional-qualification-requirements';
  }

  // SSA public pages we already cite
  if (/SSA Ground Handling/i.test(text)) return 'https://www.ssa.org/ground-handling/';

  // PTS / ACS (prefer the edition named on this — already-split — line)
  if (/FAA-S-8081-23/i.test(text) || /Commercial Pilot Glider PTS/i.test(text)) {
    return URLS.ptsCommercialGlider;
  }
  if (
    /FAA-S-8081-22/i.test(text) ||
    /Private Pilot Glider PTS/i.test(text) ||
    /Private Pilot Glider ACS or PTS|current Private Pilot Glider/i.test(text)
  ) {
    return URLS.ptsPrivateGlider;
  }
  if (
    /FAA-S-8081-8C/i.test(text) ||
    /\bPTS:\s*FAA-S-8081-8C/i.test(text) ||
    (/CFI PTS|CFI-G/i.test(text) && /8081-8/i.test(text)) ||
    /current CFI PTS or ACS/i.test(text)
  ) {
    return URLS.ptsCfiGlider;
  }

  // Aircraft manual (even when a club FLF note is tagged on the same line)
  if (/Schweizer 2-33|2-33 GFM|SGS 2-33/i.test(text)) return URLS.sgs233;

  // Handbooks — prefer chapter PDFs when a chapter is cited
  const gfhCh = gfhChapter(text);
  if (gfhCh && gfhCh >= 1 && gfhCh <= 13) return GFH_CH(gfhCh);

  const aihCh = aihChapter(text);
  if (aihCh && aihCh >= 1 && aihCh <= 10 && /\bAIH\b|Instructor.?s Handbook|8083-9/i.test(text)) {
    return AIH_CH(aihCh);
  }

  // Explicit handbook hubs / landing pages (before full-PDF fallback)
  if (/AIH handbook landing page|confirm current chapter list/i.test(text)) return URLS.aihHub;
  if (/GFH full handbook|GFH handbook landing/i.test(text)) return URLS.gfhFull;

  const phakCh = phakChapter(text);
  if (phakCh && phakCh >= 1 && phakCh <= 25) return PHAK_CH(phakCh);

  // Full handbook / hub when no chapter PDF applies (first named book wins)
  const hits = [
    [/PHAK|Pilot.?s Handbook of Aeronautical Knowledge|FAA-H-8083-25/i, URLS.phakPdf],
    [/\bAIH\b|Aviation Instructor.?s Handbook|FAA-H-8083-9/i, URLS.aihPdf],
    [/Airplane Flying Handbook|FAA-H-8083-3/i, URLS.afhPdf],
    [/Risk Management Handbook|FAA-H-8083-2/i, URLS.riskPdf],
    [/Weight and Balance Handbook|FAA-H-8083-1/i, URLS.weightBalance],
    [/Aviation Weather Handbook|FAA-H-8083-28/i, URLS.weatherHub]
  ];
  let best = null;
  if (citesGfh(text)) {
    const m = text.match(/\bGFH\b|Glider Flying Handbook|FAA-H-8083-13/i);
    if (m) best = { pos: m.index ?? 0, url: URLS.gfhFull };
  }
  for (const [re, url] of hits) {
    const m = text.match(re);
    if (!m) continue;
    const pos = m.index ?? 0;
    if (!best || pos < best.pos) best = { pos, url };
  }
  if (best) return best.url;

  // AIM
  const aim = aimUrlFromText(text);
  if (aim) return aim;

  // 14 CFR
  if (/14\s*CFR|§\s*\d+\.\d+/i.test(text)) {
    const sec = firstCfrSection(text);
    if (sec) return ecfrSection(sec.replace(/\([^)]*\)/g, ''));
    if (/parts?\s+61\b/i.test(text)) {
      return 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-D/part-61';
    }
    if (/parts?\s+91\b/i.test(text)) {
      return 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-91';
    }
    if (/parts?\s+23\b/i.test(text)) {
      return 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-C/part-23';
    }
  }

  // Weather / charts / pubs
  if (/aviationweather\.gov|1-800-WX-BRIEF|Flight Service/i.test(text)) return URLS.aviationWeather;
  if (/Chart Supplement/i.test(text)) return URLS.chartSupplement;
  if (/Sectional Chart|TAC legend/i.test(text)) return URLS.sectional;
  if (/NOTAMs and TFR/i.test(text)) return `${FAA}/air_traffic/publications/`;
  if (/FAA Pilot.?s Guide to Airport Signs/i.test(text)) {
    return `${FAA}/airports/runway_safety/publications/`;
  }

  // Club / local / private study-guide-only citations stay plain.
  if (PLAIN_REFERENCE_PATTERNS.some((re) => re.test(text))) return null;

  return null;
}

function existingUrlFrom(raw) {
  const text = String(raw || '').trim();
  const m = text.match(/\s+[—–]\s+((?:https?:\/\/|\/)[^\s]+)\s*$/);
  if (m) return m[1].replace(/[.,;)]+$/, '');
  const only = text.match(/^((?:https?:\/\/|\/aircraft\/)\S+)\s*$/);
  return only ? only[1] : null;
}

/** Keep only authoritative / in-app URLs when the mapper has no rewrite. */
function isPreservableUrl(url) {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  return /^https:\/\/(?:www\.)?(?:faa\.gov|ecfr\.gov|aviationweather\.gov|ssa\.org|soaringsafety\.org|federalregister\.gov|faasafety\.gov)\b/i.test(
    url
  );
}

/**
 * @returns {{ label: string, url: string|null, linked: boolean, original: string }}
 */
export function resolveLessonReference(raw) {
  const original = String(raw || '').trim();
  const label = stripExistingUrl(original) || original;
  // Prefer a mapped URL so stale mirrors (NTSB, study sites) can be corrected.
  const mapped = resolveUrl(label);
  const prior = mapped ? null : existingUrlFrom(original);
  const preserved = prior && isPreservableUrl(prior) ? prior : null;
  const url = mapped || preserved || null;
  return {
    original,
    label,
    url,
    linked: Boolean(url)
  };
}

/** Normalize handbook edition labels to match the linked PDF. */
function normalizeCitationLabel(label) {
  return String(label || '')
    .replace(/\bFAA-H-8083-25(?![A-Z])/gi, 'FAA-H-8083-25C')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectBookPrefix(text) {
  const t = String(text);
  const gfh = t.match(/\bGFH\b(?:\s*\([^)]*\))?/i);
  if (gfh && citesGfh(t)) return gfh[0];
  const phak = t.match(/\bPHAK\b(?:\s*\([^)]*\))?/i);
  if (phak) return phak[0];
  const aih = t.match(/\bAIH\b(?:\s*\([^)]*\))?/i);
  if (aih) return aih[0];
  if (/\bAIM\b/i.test(t)) return 'AIM';
  return null;
}

function looksLikeNewCitationSegment(seg) {
  const s = String(seg || '').trim();
  if (!s) return false;
  // Do not treat "commercial study guide" as a PTS Commercial cite.
  if (/^commercial study guide/i.test(s)) return false;
  if (
    /^(?:PHAK|GFH|AIH|AIM|AC\s|14\s*CFR|§|PTS:|FAA-S|Sectional|Chart Supplement|Flight Service|aviationweather|NOTAMs)/i.test(
      s
    )
  ) {
    return true;
  }
  // PTS Private/Commercial task fragments only (not club study guides)
  if (/^(?:Private|Commercial)\s+(?:Pilot|FAA-S|Glider|V\.|IV\.|VI\.|VII\.|IX\.|X\.|XI\.|XII\.)/i.test(s)) {
    return true;
  }
  // New handbook/AIM chapter on the same book line
  if (/^Ch(?:apter|\.)?\s*\d{1,2}\b/i.test(s)) return true;
  return false;
}

/**
 * Split a citation that names more than one document into one label per document.
 * Same-handbook multi-chapter lines become one entry per chapter PDF.
 */
export function expandCombinedReference(raw) {
  const label = normalizeCitationLabel(stripExistingUrl(raw) || String(raw || '').trim());
  if (!label) return [];

  // 14 CFR parts 61 and 91
  if (/14\s*CFR\s+parts?\s+61\s+and\s+91/i.test(label)) {
    return ['14 CFR part 61', '14 CFR part 91'];
  }

  // Chart Supplement and Advisory Circulars
  if (/Chart Supplement and Advisory Circulars/i.test(label)) {
    return [
      'Chart Supplement',
      'Advisory Circulars (FAA.gov advisory circular index)'
    ];
  }

  // Multiple AIM paragraph cites: "AIM 4-2 …; AIM 4-3-13 …"
  if (/(?:\bAIM\s+\d+-\d+)/i.test(label) && (label.match(/\bAIM\s+\d+-\d+/gi) || []).length >= 2) {
    return label
      .split(/\s*;\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  // PTS lines that name CFI + Private and/or Commercial standards
  if (/^PTS:/i.test(label) || (/FAA-S-8081-8C/i.test(label) && /;\s*(?:Private|Commercial)/i.test(label))) {
    const body = label.replace(/^PTS:\s*/i, '');
    const bits = body.split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean);
    if (bits.length >= 2) {
      return bits.map((bit) => {
        if (/FAA-S-8081-8C/i.test(bit) || /^CFI\b/i.test(bit)) {
          const rest = bit.replace(/^FAA-S-8081-8C\s*/i, '').trim();
          return normalizeCitationLabel(`PTS: FAA-S-8081-8C ${rest}`.trim());
        }
        if (/FAA-S-8081-22|^\s*Private\b/i.test(bit)) {
          const rest = bit
            .replace(/^\s*Private\s*(?:Pilot\s*)?(?:Glider\s*)?(?:PTS\s*)?(?:FAA-S-8081-22A?\s*)?/i, '')
            .trim();
          return normalizeCitationLabel(
            `Private Pilot Glider PTS (FAA-S-8081-22A)${rest ? ` ${rest}` : ''}`
          );
        }
        if (/FAA-S-8081-23|^\s*Commercial\b/i.test(bit)) {
          const rest = bit
            .replace(/^\s*Commercial\s*(?:Pilot\s*)?(?:Glider\s*)?(?:PTS\s*)?(?:FAA-S-8081-23B?\s*)?/i, '')
            .trim();
          return normalizeCitationLabel(
            `Commercial Pilot Glider PTS (FAA-S-8081-23)${rest ? ` ${rest}` : ''}`
          );
        }
        return normalizeCitationLabel(bit);
      });
    }
  }

  // Private + Commercial on a non-PTS: prefix line
  if (
    /FAA-S-8081-22/i.test(label) &&
    /Commercial/i.test(label) &&
    /;/.test(label) &&
    !/^PTS:/i.test(label)
  ) {
    const bits = label.split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean);
    if (bits.length >= 2) {
      return bits.map((bit) => {
        if (/^Commercial\b/i.test(bit) && !/FAA-S-8081-23/i.test(bit)) {
          return normalizeCitationLabel(`Commercial Pilot Glider PTS (FAA-S-8081-23): ${bit}`);
        }
        return normalizeCitationLabel(bit);
      });
    }
  }

  // Multiple top-level CFR sections separated by "; §"
  if (/§/.test(label) && /;\s*§/.test(label)) {
    const chunks = label.split(/\s*;\s*(?=§)/);
    if (chunks.length >= 2) {
      return chunks.map((chunk, i) => {
        let t = chunk.trim();
        if (i === 0) return normalizeCitationLabel(t);
        if (!/^14\s*CFR/i.test(t)) t = `14 CFR ${t}`;
        return normalizeCitationLabel(t);
      });
    }
  }

  let units = [label];

  // Semicolon-separated distinct sources / chapters
  if (label.includes(';')) {
    const segments = label.split(/\s*;\s*/);
    const built = [];
    let current = segments[0].trim();
    let bookPrefix = detectBookPrefix(current);

    for (let i = 1; i < segments.length; i += 1) {
      const seg = segments[i].trim();
      if (!seg) continue;
      if (looksLikeNewCitationSegment(seg)) {
        if (current) built.push(normalizeCitationLabel(current));
        if (/^Ch(?:apter|\.)?\s*\d{1,2}\b/i.test(seg) && bookPrefix) {
          current = `${bookPrefix} ${seg}`;
        } else {
          current = seg;
          bookPrefix = detectBookPrefix(seg) || bookPrefix;
        }
      } else {
        current = `${current}; ${seg}`;
      }
    }
    if (current) built.push(normalizeCitationLabel(current));
    if (built.length >= 2) units = built;
  }

  // Second pass: "Ch. 5 … and Ch. 6 …" inside any unit
  return units.flatMap((unit) => splitSameBookChapters(unit));
}

/** Split one handbook line that names two+ chapter numbers into one unit per chapter. */
function splitSameBookChapters(label) {
  const bookPrefix = detectBookPrefix(label);
  const chapterStarts = [...String(label).matchAll(/\bCh(?:apter|\.)?\s*\d{1,2}\b/gi)];
  if (!bookPrefix || chapterStarts.length < 2) return [normalizeCitationLabel(label)];

  const units = [];
  for (let i = 0; i < chapterStarts.length; i += 1) {
    const start = chapterStarts[i].index ?? 0;
    const end = i + 1 < chapterStarts.length ? chapterStarts[i + 1].index : label.length;
    let chunk = label.slice(start, end).replace(/\s+and\s*$/i, '').trim();
    chunk = chunk.replace(/^[,\s;]+|[,\s;]+$/g, '');
    chunk = chunk.replace(/\s+and\s*$/i, '').trim();
    if (!chunk) continue;
    const escaped = bookPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`^${escaped}`, 'i').test(chunk)) chunk = `${bookPrefix} ${chunk}`;
    units.push(normalizeCitationLabel(chunk));
  }
  return units.length >= 2 ? units : [normalizeCitationLabel(label)];
}

/** Store format with citation as label and URL after an em dash. */
export function formatStoredReference(raw) {
  const expanded = expandCombinedReference(raw);
  // Single-entry path (most callers); multi-entry goes through formatStoredReferences.
  const { label, url, linked } = resolveLessonReference(expanded[0] || raw);
  const normalized = normalizeCitationLabel(label);
  if (!linked) return normalized;
  return `${normalized} — ${url}`;
}

/** Expand combined citations, then format each as a stored reference line. */
export function formatStoredReferences(raw) {
  const units = expandCombinedReference(raw);
  // Single unit: resolve from the original string so in-app / preserved URLs survive.
  if (units.length <= 1) {
    const { label, url, linked } = resolveLessonReference(raw);
    const normalized = normalizeCitationLabel(label);
    if (!linked) return [normalized];
    return [`${normalized} — ${url}`];
  }
  return units.map((unit) => {
    const { label, url, linked } = resolveLessonReference(unit);
    const normalized = normalizeCitationLabel(label);
    if (!linked) return normalized;
    return `${normalized} — ${url}`;
  });
}

/**
 * Parse a stored reference into label + optional URL for rendering.
 * Supports "Label — https://..." and bare URLs.
 */
export function parseStoredReference(raw) {
  const text = String(raw || '').trim();
  const m = text.match(/^(.*?)\s+[—–]\s+((?:https?:\/\/|\/)[^\s]+)\s*$/);
  if (m) return { label: m[1].trim(), url: m[2].replace(/[.,;)]+$/, '') };
  const only = text.match(/^((?:https?:\/\/|\/aircraft\/)\S+)\s*$/);
  if (only) return { label: only[1], url: only[1] };
  const embedded = text.match(/^(.*?)\s+(https?:\/\/\S+)(?:\s+\((.*)\))?\s*$/);
  if (embedded && /ecfr\.gov|faa\.gov|aviationweather/i.test(embedded[2])) {
    const label = embedded[1].replace(/[—–-]\s*$/, '').trim() || embedded[2];
    return { label, url: embedded[2].replace(/[.,;)]+$/, '') };
  }
  return { label: text, url: null };
}

export function referenceUrlsForVerification() {
  const samples = [
    URLS.gfhFull,
    GFH_CH(6),
    GFH_CH(7),
    URLS.phakPdf,
    PHAK_CH(5),
    PHAK_CH(14),
    URLS.aihPdf,
    AIH_CH(2),
    AIH_CH(3),
    AIH_CH(7),
    URLS.afhPdf,
    URLS.riskPdf,
    URLS.riskHub,
    URLS.weightBalance,
    URLS.weatherHub,
    URLS.ptsPrivateGlider,
    URLS.ptsCommercialGlider,
    URLS.ptsCfiGlider,
    URLS.ac6165k,
    URLS.ac9066c,
    URLS.ac150534018,
    URLS.ac15053401,
    `${AIM}/chap4_section_3.html`,
    `${AIM}/chap2_section_1.html`,
    `${AIM}/chap7_section_1.html`,
    ecfrSection('91.113'),
    ecfrSection('61.51'),
    URLS.aviationWeather,
    URLS.chartSupplement,
    URLS.sgs233
  ];
  return samples;
}

export { URLS, GFH_CH, AIH_CH, PHAK_CH, ecfrSection };
