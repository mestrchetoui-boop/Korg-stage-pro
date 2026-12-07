import { CustomPadButton, NoteName } from '../types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES, KORG_SOUND_LIBRARY } from '../data/korgPresets';
import { midiEngine } from './midiEngine';
import {
  loadSavedSmartModelId,
  resolveUnifiedSoundRouting,
  getSmartModelSpec,
} from './protocolRouter';
import { KeyboardEngineMode } from './korgExtraMidi';
import { sendYamahaStyleControl, sendYamahaStyleStartStop } from './yamahaMidi';
import {
  MixerTrackId,
  setMixerTrackVolume,
  adjustMixerTrackVolume,
  setMixerTrackMute,
  setMixerTrackPan,
  resetAllMixerTracks,
  setFilterCutoffAndResonance,
  setEffectsReverbAndChorus,
  applyMasteringPresetById,
  setGlobalTransposeValue,
  adjustGlobalTransposeValue,
  setGlobalOctaveValue,
  adjustGlobalOctaveValue,
  setTempoBpmValue,
  adjustTempoBpmValue,
  resetPitchBendAndModulation,
  runSmartMidiDiagnosticsAndClean,
} from './midiControlSuite';

import {
  normalizeAr,
  normalizeLooseAr,
  phoneticCorrectArabic,
  fuzzyFindBestPad,
  getNextOrPrevSoundPad,
} from './smartVoiceIndex';

export interface LocalCopilotResult {
  handled: boolean;
  replyText?: string;
  shortStatusText?: string;
}

export interface CopilotHistoryItem {
  sender: 'user' | 'assistant';
  text: string;
}

export interface LocalCopilotActions {
  lang: 'ar' | 'en';
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  skipEncyclopediaWhenOnline?: boolean;
  onApplyMaqam: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq: () => void;
  onPanic: () => void;
}

const NOTE_SEMITONE_INDEX: Record<NoteName, number> = {
  C: 0,
  'C#': 1,
  D: 2,
  'D#': 3,
  E: 4,
  F: 5,
  'F#': 6,
  G: 7,
  'G#': 8,
  A: 9,
  'A#': 10,
  B: 11,
};

function noteAtSemitone(idx: number): NoteName {
  const normalized = ((idx % 12) + 12) % 12;
  return NOTE_NAMES[normalized];
}

function formatNotesAr(notes: NoteName[]): string {
  return notes
    .map((n) => `${NOTE_ARABIC_NAMES[n]?.ar || n} (${n} -50¢)`)
    .join(' و ');
}

function formatNotesEn(notes: NoteName[]): string {
  return notes.map((n) => `${n} (-50¢)`).join(' & ');
}

function extractNoteTokens(normalizedText: string): NoteName[] {
  const found: NoteName[] = [];
  const pushUnique = (n: NoteName) => {
    if (!found.includes(n)) found.push(n);
  };

  const compoundRules: Array<{ regex: RegExp; note: NoteName }> = [
    { regex: /(?:دو\s*(?:دييز|شارب)|c#|c\s*sharp|db|ري\s*بيمول)/i, note: 'C#' },
    { regex: /(?:ري\s*(?:دييز|شارب)|d#|d\s*sharp|eb|مي\s*بيمول)/i, note: 'D#' },
    { regex: /(?:فا\s*(?:دييز|شارب)|f#|f\s*sharp|gb|صول\s*بيمول)/i, note: 'F#' },
    { regex: /(?:صول\s*(?:دييز|شارب)|سول\s*(?:دييز|شارب)|g#|g\s*sharp|ab|لا\s*بيمول)/i, note: 'G#' },
    { regex: /(?:لا\s*(?:دييز|شارب)|a#|a\s*sharp|bb|سي\s*بيمول)/i, note: 'A#' },
  ];

  let cleaned = normalizedText;
  for (const rule of compoundRules) {
    if (rule.regex.test(cleaned)) {
      pushUnique(rule.note);
      cleaned = cleaned.replace(rule.regex, ' ');
    }
  }

  // Strip common Arabic/Pan-Arabic preposition & definite article prefixes ("على اللا", "عاللا", "على الدو", "عالري", "باللا")
  const prepPrefix = '(?:(?:على|علي|عال|عل|ع|بال|ب|في|ف|ل|و)?\\s*(?:ال)?)?';
  const singleRules: Array<{ regex: RegExp; note: NoteName }> = [
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:دو|راست|c)(?=$|[\\s,،.+])`, 'i'), note: 'C' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:ري|دوكاه|d)(?=$|[\\s,،.+])`, 'i'), note: 'D' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:مي|سيكاه|e)(?=$|[\\s,،.+])`, 'i'), note: 'E' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:فا|جهاركاه|f)(?=$|[\\s,،.+])`, 'i'), note: 'F' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:صول|سول|نوي|نوى|g)(?=$|[\\s,،.+])`, 'i'), note: 'G' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:لا|حسيني|a)(?=$|[\\s,،.+])`, 'i'), note: 'A' },
    { regex: new RegExp(`(?:^|[\\s,،.+])${prepPrefix}(?:سي|عراق|b)(?=$|[\\s,،.+])`, 'i'), note: 'B' },
  ];

  for (const rule of singleRules) {
    if (rule.regex.test(cleaned)) {
      pushUnique(rule.note);
    }
  }

  return found;
}

type MaqamFamily =
  | 'bayati'
  | 'rast'
  | 'sikah'
  | 'saba'
  | 'hijaz'
  | 'kurd'
  | 'nahawand'
  | 'ajam'
  | 'huzam'
  | 'suznak'
  | 'jiharkah'
  | 'nawa_athar';

interface MaqamDef {
  family: MaqamFamily;
  keywords: RegExp;
  defaultRoot: NoteName;
  nameAr: string;
  nameEn: string;
  computeQuarterNotes: (root: NoteName) => NoteName[];
  describeNoQuarterAr?: string;
  describeNoQuarterEn?: string;
  theoryTipsAr: string;
}

const MAQAM_DEFS: MaqamDef[] = [
  {
    family: 'bayati',
    keywords: /(?:بياتي|البياتي|بيات|bayati|bayat)/i,
    defaultRoot: 'D',
    nameAr: 'بياتي',
    nameEn: 'Bayati',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      const second = noteAtSemitone(rIdx + 2);
      if (root === 'D') return ['E', 'B'];
      return [second];
    },
    theoryTipsAr:
      'يتكون من جنس بياتي على القرار وجنس نهاوند أو راست على النوى، وأشهر إيقاعاته: المقسوم، البلدي، والصعيدي.',
  },
  {
    family: 'rast',
    keywords: /(?:راست|الراست|رست|rast)/i,
    defaultRoot: 'C',
    nameAr: 'راست',
    nameEn: 'Rast',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 4), noteAtSemitone(rIdx + 11)];
    },
    theoryTipsAr:
      'سيد المقامات العربية؛ يمتاز بالفخامة والوقار، ويُستخدم معه غالباً إيقاع الوحدة، المصمودي، أو السماعي.',
  },
  {
    family: 'sikah',
    keywords: /(?:سيكاه|السيكاه|سيكه|sikah|segah|عراق|iraq)/i,
    defaultRoot: 'E',
    nameAr: 'سيكاه',
    nameEn: 'Sikah',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [root, noteAtSemitone(rIdx + 7)];
    },
    theoryTipsAr:
      'يرتكز على درجة مشرّقة (-50¢) ويجمع بين الرقة والطرب الأصيل، مناسب للتقاسيم على العود والكمان والناي.',
  },
  {
    family: 'huzam',
    keywords: /(?:هزام|الهزام|huzam)/i,
    defaultRoot: 'E',
    nameAr: 'هزام',
    nameEn: 'Huzam',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [root, noteAtSemitone(rIdx + 7)];
    },
    theoryTipsAr:
      'فرع طربي من عائلة السيكاه يجمع جنس سيكاه على القرار وجنس حجاز على الدرجة الثالثة.',
  },
  {
    family: 'saba',
    keywords: /(?:صبا|الصبا|saba)/i,
    defaultRoot: 'D',
    nameAr: 'صبا',
    nameEn: 'Saba',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 2)];
    },
    theoryTipsAr:
      'مقام شجي وعاطفي جداً؛ نوتته الرابعة منخفضة (مثل صول بيمول على صبا الري) لتعطي الإحساس الدافئ الحزين.',
  },
  {
    family: 'suznak',
    keywords: /(?:سوزناك|السوزناك|suznak)/i,
    defaultRoot: 'C',
    nameAr: 'سوزناك',
    nameEn: 'Suznak',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 4), noteAtSemitone(rIdx + 11)];
    },
    theoryTipsAr:
      'يمزج جنس راست على القرار مع جنس حجاز على الدرجة الخامسة (صول - لا بيمول - سي - دو).',
  },
  {
    family: 'jiharkah',
    keywords: /(?:جهاركاه|الجهاركاه|jiharkah)/i,
    defaultRoot: 'F',
    nameAr: 'جهاركاه',
    nameEn: 'Jiharkah',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 4), noteAtSemitone(rIdx + 11)];
    },
    theoryTipsAr:
      'مقام مشرق ومبهج يرتكز على الفا مع إيحاءات شرقية خفيفة على السي والمي (-50¢).',
  },
  {
    family: 'hijaz',
    keywords: /(?:حجاز|الحجاز|hijaz)/i,
    defaultRoot: 'D',
    nameAr: 'حجاز',
    nameEn: 'Hijaz',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'مقام حجاز لا يستخدم ربع تون (التشريق مضبوط على الطبيعي 0¢).',
    describeNoQuarterEn: 'Hijaz uses standard equal temperament (0¢, no quarter-tones).',
    theoryTipsAr:
      'يتميز بالبعد الزائد بين الدرجة الثانية والثالثة (مثلاً على الري: ري - مي بيمول - فا دييز - صول)، رائع مع الناي والقانون.',
  },
  {
    family: 'kurd',
    keywords: /(?:كرد|كورد|الكرد|الكورد|kurd)/i,
    defaultRoot: 'D',
    nameAr: 'كرد',
    nameEn: 'Kurd',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'مقام كرد لا يستخدم ربع تون (التشريق مضبوط على الطبيعي 0¢).',
    describeNoQuarterEn: 'Kurd uses standard equal temperament (0¢, no quarter-tones).',
    theoryTipsAr:
      'من أكثر المقامات انتشاراً في الأغاني الحديثة والرغبة الرومانسية (على الري: ري - مي بيمول - فا - صول - لا - سي بيمول - دو - ري).',
  },
  {
    family: 'nahawand',
    keywords: /(?:نهاوند|النهاوند|nahawand|nahavand)/i,
    defaultRoot: 'C',
    nameAr: 'نهاوند',
    nameEn: 'Nahawand',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'مقام نهاوند لا يستخدم ربع تون (التشريق مضبوط على الطبيعي 0¢).',
    describeNoQuarterEn: 'Nahawand uses standard equal temperament (0¢, no quarter-tones).',
    theoryTipsAr:
      'يقابل السلم الصغير الهارموني والطبيعي (على الدو: دو - ري - مي بيمول - فا - صول - لا بيمول - سي/سي بيمول)، ويبرز فيه الكمان والبيانو والأكورديون.',
  },
  {
    family: 'ajam',
    keywords: /(?:عجم|العجم|ajam)/i,
    defaultRoot: 'C',
    nameAr: 'عجم',
    nameEn: 'Ajam',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'مقام عجم يطابق السلم الكبير بدون ربع تون (0¢).',
    describeNoQuarterEn: 'Ajam is a major scale with no quarter-tones (0¢).',
    theoryTipsAr:
      'مقام فرح وانتصار (على السي بيمول أو الدو)، يعطي طابعاً أوبرالياً واحتفالياً متناسقاً مع الآلات النحاسية والسترينغ.',
  },
  {
    family: 'nawa_athar',
    keywords: /(?:نوي\s*اثر|nawa\s*athar)/i,
    defaultRoot: 'C',
    nameAr: 'نوى أثر',
    nameEn: 'Nawa Athar',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'مقام نوى أثر يعتمد على السلم الدرامي بدون ربع تون (0¢).',
    describeNoQuarterEn: 'Nawa Athar uses equal temperament (0¢).',
    theoryTipsAr:
      'يمتاز ببعدين زائدين في أوكتاف واحد (دو - ري - مي بيمول - فا دييز - صول - لا بيمول - سي - دو) وطابع درامي عميق.',
  },
];

interface ArabicSongEntry {
  regex: RegExp;
  titleAr: string;
  artistAr: string;
  maqamAr: string;
  rootNote: NoteName;
  quarterNotes: NoteName[];
  rhythmAr: string;
  soundAr: string;
  howToPlayAr: string;
}

const ARABIC_SONGS_ENCYCLOPEDIA: ArabicSongEntry[] = [
  {
    regex: /(?:سيره\s*الحب|sirat\s*el\s*hob)/i,
    titleAr: 'سيرة الحب',
    artistAr: 'أم كلثوم',
    maqamAr: 'راست / هزام',
    rootNote: 'C',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'مقسوم وواحدة متوسطة (Tempo ~92-98)',
    soundAr: 'وتر شرقي (String 1) + قانون + ناي للتقاسيم',
    howToPlayAr:
      'تبدأ بمقدمة قانون/أوركسترا على راست الدو (دو - ري - مي نصف بيمول - فا - صول) مع انتقالات هزام وبياتي.',
  },
  {
    regex: /(?:اهواك|أهواك|ahwak)/i,
    titleAr: 'أهواك',
    artistAr: 'عبد الحليم حافظ',
    maqamAr: 'كرد / نهاوند',
    rootNote: 'D',
    quarterNotes: [],
    rhythmAr: 'رومبا / بلدي ناعم (Tempo ~95)',
    soundAr: 'أكورديون شرقي + وتريات ناعمة + غيتار',
    howToPlayAr:
      'تبدأ بمقدمة غيتار وأكورديون شهيرة على كرد الري (ري - مي بيمول - فا - صول) دون أي ربع تون.',
  },
  {
    regex: /(?:جانا\s*الهوي|جانا\s*الهوى|gana\s*el\s*hawa)/i,
    titleAr: 'جانا الهوى',
    artistAr: 'عبد الحليم حافظ',
    maqamAr: 'نهاوند / راست',
    rootNote: 'C',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'مقسوم طربي وواحدة ونص (Tempo ~104)',
    soundAr: 'وتريات + ساكسفون + أورغ ليد',
    howToPlayAr:
      'تبدأ بمقدمة وتريات حماسية ثم تقفز لجو الطرب الشرقي على الراست مع استخدام المي والسي المشرّقين (-50¢).',
  },
  {
    regex: /(?:الف\s*ليله\s*وليله|ألف\s*ليلة|alf\s*leila)/i,
    titleAr: 'ألف ليلة وليلة',
    artistAr: 'أم كلثوم',
    maqamAr: 'فرحفزا / نهاوند',
    rootNote: 'C',
    quarterNotes: [],
    rhythmAr: 'وحدة كبيرة / مصمودي / مقسوم (Tempo ~96)',
    soundAr: 'قانون + عود + وتريات + ناي',
    howToPlayAr:
      'مقدمتها الموسيقية من أروع ما لحن بليغ حمدي: تبدأ بنهاوند صول/دو بدون تشريق ثم تتنقل بين النهواند والبياتي.',
  },
  {
    regex: /(?:دارت\s*الايام|دارت\s*الأيام|daret\s*el\s*ayam)/i,
    titleAr: 'دارت الأيام',
    artistAr: 'أم كلثوم',
    maqamAr: 'بياتي',
    rootNote: 'D',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'مقسوم شرقي أصيل (Tempo ~94)',
    soundAr: 'أكورديون + وتريات + ناي',
    howToPlayAr:
      'من أشهر روائع بياتي الدوكاه (ري)؛ شرّق المي والسي (-50¢) وركز في المقدمة على ارتكاز الدو والري والمي نصف بيمول.',
  },
  {
    regex: /(?:الاطلال|الأطلال|atlal)/i,
    titleAr: 'الأطلال',
    artistAr: 'أم كلثوم',
    maqamAr: 'هزام / سيكاه',
    rootNote: 'E',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'وحدة طربية بطيئة (Tempo ~72)',
    soundAr: 'كمان سولو شرقي + وتريات',
    howToPlayAr:
      'ترتكز على السيكاه (مي -50¢) والهزام مع حليات كمان دافئة وجوابات حجاز على الصول واللا بيمول.',
  },
  {
    regex: /(?:يا\s*مسهرني|مسهرني|moshaharni)/i,
    titleAr: 'يا مسهرني',
    artistAr: 'أم كلثوم',
    maqamAr: 'راست',
    rootNote: 'C',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'مقسوم / بلدي طربي (Tempo ~98)',
    soundAr: 'عود + قانون + وتريات',
    howToPlayAr:
      'قمة في بساطة وجمال مقام راست الدو (دو - ري - مي نصف بيمول - فا - صول - لا - سي نصف بيمول - دو).',
  },
  {
    regex: /(?:علي\s*رمش\s*عيونها|رمش\s*عيونها)/i,
    titleAr: 'على رمش عيونها',
    artistAr: 'وديع الصافي',
    maqamAr: 'بياتي',
    rootNote: 'D',
    quarterNotes: ['E', 'B'],
    rhythmAr: 'دبكة / بلدي لبناني (Tempo ~108)',
    soundAr: 'بزق + وتريات + ناي',
    howToPlayAr:
      'تُعزف على بياتي الري (مي و سي -50¢) مع تطعيم بزق شرقي وزخارف جبلية سريعة.',
  },
  {
    regex: /(?:قدك\s*المياس|قدك)/i,
    titleAr: 'قدك المياس',
    artistAr: 'صباح فخري / قدود حلبية',
    maqamAr: 'حجاز',
    rootNote: 'D',
    nameNote: undefined,
    quarterNotes: [],
    rhythmAr: 'مصمودي / إيقاع 10/8 أو لف حلبي (Tempo ~102)',
    soundAr: 'عود + كمان + قانون',
    howToPlayAr:
      'تُعزف على مقام حجاز الدوكاه (ري - مي بيمول - فا دييز - صول - لا - سي بيمول - دو - ري) بدون ربع تون.',
  } as ArabicSongEntry,
  {
    regex: /(?:لما\s*بدا\s*يتثني|لما\s*بدا\s*يتثنى)/i,
    titleAr: 'لما بدا يتثنى',
    artistAr: 'موشح أندلسي',
    maqamAr: 'نهاوند',
    rootNote: 'C',
    quarterNotes: [],
    rhythmAr: 'سماعي دارج 3/4 أو 10/8 (Tempo ~110)',
    soundAr: 'عود + قانون + وتريات',
    howToPlayAr:
      'موشح أندلسي شهير على نهاوند الدو أو الري بدون تشريق، يُبرز الإحساس الإيقاعي والانتقال السلس للدرجة الخامسة.',
  },
  {
    regex: /(?:نسم\s*علينا\s*الهوي|نسم\s*علينا)/i,
    titleAr: 'نسم علينا الهوى',
    artistAr: 'فيروز',
    maqamAr: 'كرد / نهاوند',
    rootNote: 'D',
    quarterNotes: [],
    rhythmAr: 'وحدة ناعمة / لف هادئ (Tempo ~86)',
    soundAr: 'بيانو + وتريات + ناي / بزق',
    howToPlayAr:
      'من أجمل أغاني الكرد (بدون ربع تون)؛ ركّز على نعومة الـ Velocity واستخدام الـ Reverb بنسبة 40-50%.',
  },
  {
    regex: /(?:بنت\s*الشلبيه|الشلبيه)/i,
    titleAr: 'بنت الشلبية',
    artistAr: 'فيروز',
    maqamAr: 'نهاوند',
    rootNote: 'C',
    quarterNotes: [],
    rhythmAr: 'رومبا / لف مرح (Tempo ~115)',
    soundAr: 'بزق + أكورديون + وتريات',
    howToPlayAr:
      'تُعزف على نهاوند الري أو الدو بدون تشريق مع زخارف رحبانية سريعة وخفيفة.',
  },
  {
    regex: /(?:حبيتك\s*بالصيف)/i,
    titleAr: 'حبيتك بالصيف',
    artistAr: 'فيروز',
    maqamAr: 'كرد',
    rootNote: 'D',
    quarterNotes: [],
    rhythmAr: 'سلو / رومبا هادئة (Tempo ~82)',
    soundAr: 'بيانو + أكورديون + وتريات',
    howToPlayAr:
      'مقام كرد صافي بدون تشريق (0¢) مع عزف كوردات ناعمة في اليد اليسرى (Lower).',
  },
];

const SOUND_KEYWORD_MAP: Array<{ regex: RegExp; tokens: string[] }> = [
  { regex: /(?:عود|العود|oud)/i, tokens: ['oud'] },
  { regex: /(?:ناي|الناي|nay)/i, tokens: ['nay', 'kawala'] },
  { regex: /(?:كوالا|الكوالا|kawala|kamala)/i, tokens: ['kawala', 'kamala', 'nay'] },
  { regex: /(?:قانون|القانون|kanun|qanun)/i, tokens: ['kanun', 'qanun'] },
  { regex: /(?:سترينغ|سترينج|وتريات|كمان|كمنجه|فيولين|string|violin)/i, tokens: ['string', 'violin'] },
  { regex: /(?:اكورديون|الاكورديون|accord)/i, tokens: ['accord'] },
  { regex: /(?:بزق|البزق|bouzouk)/i, tokens: ['bouzouk'] },
  { regex: /(?:مزمار|مجوز|زورنه|زورنا|mizmar|mijwiz|mejwez|zourna)/i, tokens: ['zourna', 'mejwez', 'mizmar'] },
  { regex: /(?:بيانو|البيانو|piano)/i, tokens: ['piano'] },
  { regex: /(?:ساكس|sax)/i, tokens: ['sax'] },
  { regex: /(?:ترامبت|نحاس|trumpet|brass)/i, tokens: ['trumpet', 'brass'] },
  { regex: /(?:جيتار|غيتار|guitar)/i, tokens: ['guitar'] },
  { regex: /(?:ليد|ترايتون|تريتون|lead|triton)/i, tokens: ['lead', 'triton'] },
  { regex: /(?:اورجان|organ)/i, tokens: ['organ'] },
];

const STYLE_ALIAS_MAP: Array<{ regex: RegExp; tokens: string[] }> = [
  { regex: /(?:صعيدي|saidi)/i, tokens: ['saidi'] },
  { regex: /(?:وحده|وحدة|wehda)/i, tokens: ['wehda'] },
  { regex: /(?:رومبا|rumba)/i, tokens: ['rumba'] },
  { regex: /(?:بلدي|baladi)/i, tokens: ['baladi'] },
  { regex: /(?:لف|laff)/i, tokens: ['laff'] },
  { regex: /(?:دبكه|دبكة|dabke)/i, tokens: ['dabke'] },
  { regex: /(?:هجع|هجعه|hajaa)/i, tokens: ['hajaa'] },
  { regex: /(?:سطايفي|staifi)/i, tokens: ['staifi'] },
  { regex: /(?:مزود|mezoued)/i, tokens: ['mezoued'] },
  { regex: /(?:فزاني|fezzani)/i, tokens: ['fezzani'] },
  { regex: /(?:علاوي|allaouy|allawi)/i, tokens: ['allaouy', 'allawi'] },
  { regex: /(?:ركاده|رقاده|reggada)/i, tokens: ['reggada'] },
  { regex: /(?:مقسوم|maqsoum|maqsoom)/i, tokens: ['maqsoum', 'baladi', 'saidi'] },
  { regex: /(?:شاوي|chaoui|chawii)/i, tokens: ['chaoui', 'chawii'] },
  { regex: /(?:مغربي|مغاربي|maghreb)/i, tokens: ['maghreb'] },
  { regex: /(?:سماعي|samai)/i, tokens: ['samai'] },
  { regex: /(?:كناوه|قناوه|gnawa)/i, tokens: ['gnawa'] },
  { regex: /(?:شعبي|chaabi)/i, tokens: ['chaabi'] },
  { regex: /(?:زندالي|zendali)/i, tokens: ['zendali'] },
  { regex: /(?:طرب|tarab)/i, tokens: ['tarab'] },
  { regex: /(?:فالس|waltz)/i, tokens: ['waltz'] },
  { regex: /(?:سيرتو|sirto)/i, tokens: ['sirto'] },
  { regex: /(?:خليجي|khaliji)/i, tokens: ['khaliji'] },
  { regex: /(?:مالوف|ملوف|malouf)/i, tokens: ['malouf'] },
  { regex: /(?:راي|rai|ray)/i, tokens: ['ray', 'rai'] },
  { regex: /(?:شرقي|oriental|عربي)/i, tokens: ['saidi', 'maqsoum', 'baladi', 'wehda'] },
];

export function loadSavedStageSoundPads(): CustomPadButton[] {
  try {
    const raw = localStorage.getItem('korg_arabscale_sounds');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is CustomPadButton => Boolean(p && typeof p === 'object' && p.name));
      }
    }
  } catch {}
  return [];
}

export function loadSavedStageStylePads(): CustomPadButton[] {
  try {
    const raw = localStorage.getItem('korg_arabscale_styles');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is CustomPadButton => Boolean(p && typeof p === 'object' && p.name));
      }
    }
  } catch {}
  return [];
}

function triggerSavedPad(
  pad: CustomPadButton,
  activeBrand: 'korg' | 'yamaha',
  keyboardMode: KeyboardEngineMode
): { bankNumber: number; performanceNumber: number; modelLabel: string } {
  const smartId = loadSavedSmartModelId();
  const routing = resolveUnifiedSoundRouting(smartId, activeBrand, keyboardMode);
  const bankNumber = pad.bankNumber ?? (pad.page ? pad.page - 1 : 0);
  const performanceNumber = pad.performanceNumber ?? (pad.slotIndex ?? 0) + 1;

  midiEngine.sendUnifiedSoundBurst({
    mode: routing.mode,
    modelLabel: routing.modelLabel,
    bankNumber,
    performanceNumber,
    soundId: pad.id,
    soundName: pad.name,
    octaveShift: pad.octave,
  });

  try {
    localStorage.setItem('korg_stage_active_sound_id', pad.id);
    localStorage.setItem('korg_stage_active_sound_bank', String(pad.page ?? bankNumber + 1));
    window.dispatchEvent(
      new CustomEvent('korg-stage-select-pad', {
        detail: { padId: pad.id, page: pad.page ?? bankNumber + 1 },
      })
    );
  } catch {}

  return { bankNumber, performanceNumber, modelLabel: routing.modelLabel };
}

function triggerSavedStylePad(pad: CustomPadButton, autoStart: boolean = true): void {
  try {
    localStorage.setItem('korg_stage_active_style_id', pad.id);
    localStorage.setItem('korg_stage_active_style_bank', String(pad.page ?? 1));
    window.dispatchEvent(
      new CustomEvent('korg-stage-select-style-pad', {
        detail: { padId: pad.id, page: pad.page ?? 1, autoStart },
      })
    );
  } catch {}
}

function matchEncyclopediaKnowledge(norm: string, isAr: boolean): string | null {
  // A. Sound Design & Réglage (Upper 1/2/3, Cutoff/Resonance, 7-Band EQ, Reverb/Delay, Pitch Ribbon, Velocity)
  if (/(?:upper|طبق|طبقات|دمج\s*الاصوات|دمج\s*صوت|ريغلاج|reglage|sound\s*design|لاير|layer)/i.test(norm)) {
    return isAr
      ? `دليل برمجة ودمج الأصوات (Upper 1, 2, 3 & Lower):\n• Upper 1 (Ch 1): الصوت الأساسي للسولو (مثل String 1 أو Nay أو Oud).\n• Upper 2 (Ch 2): طبقة داعمة في أوكتاف أعلى (+1) أو أغلظ لإعطاء عرض سماعي.\n• Upper 3 (Ch 3): طبقة لمسات ناعمة (Pad خفيف أو Choir أو Harmonics) بنسبة صوت منخفضة (30–45).\n• Lower (Ch 4): للفرقة/البيانو/السترينغ في اليد اليسرى بعد نقطة التقسيم (Split Point).\n• نصيحة احترافية: لا تضع صوتين بنفس التردد المتوسط معاً، بل وزّع الطبقات بين دفء ووضوح واضبط الـ Pan يمين/يسار قليلاً.`
      : `Sound Layering Guide (Upper 1, 2, 3 & Lower):\n• Upper 1 (Ch 1): Lead solo sound.\n• Upper 2 (Ch 2): Supporting octave or harmonic layer.\n• Upper 3 (Ch 3): Subtle air/pad texture (level 30–45).\n• Lower (Ch 4): Left-hand chord/accompaniment below the Split point.`;
  }

  if (/(?:cutoff|resonance|فلتر|فلاتر|كات\s*اوف|ريزونانس|filter|attack|release)/i.test(norm)) {
    return isAr
      ? `ضبط الفلاتر والـ Envelope (Cutoff / Resonance):\n• Cutoff (تردد القطع): رفعه يفتح الصوت ويجعله حاداً ومشرقاً (مناسب للزورنة، Brass، والليدات)، وخفضه يعطي دفئاً ونعومة (مناسب للعود والوتريات الدافئة).\n• Resonance (الرنين): يبرز قمة التردد عند نقطة القطع؛ زيادته المعتدلة تعطي شخصية إلكترونية للأورغ الليد والراي (15–35%)، والإفراط فيه يسبب صفيراً حاداً.\n• Attack / Release: للأوتار والناي اجعل Attack متوسطاً وRelease ممدوداً قليلاً لإحساس طبيعي، وللعود والقانون اجعل Attack صفر (فوري).`
      : `Filters & Envelope (Cutoff / Resonance):\n• Raise Cutoff for brightness (Brass/Leads), lower it for warm Oud/Strings.\n• Resonance accentuates the cutoff peak (great at 15–35% for synth/rai leads).`;
  }

  if (/(?:ماستر|ماسترينغ|7-band|eq|ايكوالايزر|اكولايزر|maxx|نقاء|كلاريتي|صوت\s*نقي)/i.test(norm)) {
    return isAr
      ? `إعدادات الماسترينغ والـ 7-Band EQ الاحترافي (MAXX EQ):\n1. ترددات 60–120 Hz (Bass): ارفع +2 إلى +4 dB لعمق الباز والطبلة، واحذر تضخيمها في القاعات المغلقة.\n2. ترددات 300–500 Hz (Low-Mid): اخفض -2 dB لإزالة "الضبابية أو الكتمة" (Boxiness).\n3. ترددات 2–4 kHz (Presence): ارفع +2 إلى +3 dB لإبراز ريشة العود وبحة الناي والوتريات في المسرح.\n4. ترددات 8–12 kHz (Air): لمسة +2 dB تعطي لمعاناً كريستالياً (Crystal Clarity).\n5. فعّل الـ Limiter واضبط Output Gain على 0 إلى +2 dB لمنع التقطيع (Clipping).`
      : `Mastering & 7-Band EQ (MAXX EQ):\n• +2/+4 dB at 60–120 Hz for Bass punch.\n• -2 dB at 300–500 Hz to remove mud.\n• +2/+3 dB at 2–4 kHz for Oriental solo clarity.\n• +2 dB at 8–12 kHz for air + Limiter enabled.`;
  }

  if (/(?:reverb|delay|ريفيرب|ديلاي|صدي|صدى|مؤثرات|ايفيكت)/i.test(norm)) {
    return isAr
      ? `ضبط الـ Reverb والـ Delay للعزف الشرقي:\n• Reverb (الصدى المكاني): استخدم Hall أو Warm Plate بنسبة 35–45% للعود والقانون، و50–60% للناي والكمان، ولا تكثر منه على الإيقاعات السريعة حتى لا يضيع الوضوح.\n• Delay (التكرار): استخدم Stereo Delay متزامناً مع سرعة الإيقاع (1/8 أو 1/4) بنسبة خفيفة 20–30% للأورغ الليد وأغاني الراي والدبكة.`
      : `Reverb & Delay Guide:\n• Hall/Plate Reverb: 35–45% for Oud/Qanun, 50–60% for Nay/Violin.\n• Tempo-synced Stereo Delay (20–30%) works best for Triton/Rai Leads.`;
  }

  if (/(?:بتش|بيتش|ريبون|pitch|ribbon|velocity|فيلوسيتي|لمس\s*المفاتيح|aftertouch)/i.test(norm)) {
    return isAr
      ? `ضبط البتش ريبون (Pitch Ribbon) وحساسية اللمس (Velocity):\n• Pitch Bend Range: للعزف الشرقي والزخارف (Vibration / Slides) يُنصح بـ ±2 نصف تون للزخارف السريعة أو ±12 نصف تون للسحب الكبير (Glissando).\n• Velocity Curves: اختر Soft/Medium للعازف السريع حتى تظهر النوتات الضعيفة بقوة متوازنة، وHard للعزف الدرامي على البيانو والوتريات.`
      : `Pitch Ribbon & Velocity:\n• Pitch Range ±2 semitones for fast vibrato/ornaments, or ±12 for wide glissando slides.\n• Soft/Medium Velocity suits fast Oriental runs; Hard suits dynamic Piano.`;
  }

  // B. Keyboard Models Differences & Sets/KMP Conversion
  if (/(?:kmp|set|سيت|سيتات|تحويل|دمج\s*سيت|pcg|sty|expansion|ppf|ppi|kst)/i.test(norm)) {
    return isAr
      ? `دليل تحويل ودمج السيتات وملفات KMP / SET:\n• هيكل سيت Korg (.SET): يحتوي مجلدات SOUND و PCM و MULTISAMPLE (بامتداد .KMP) و STYLE و PERFORM/KEYBOARD SET.\n• للدمج بدون فقدان الأصوات: استخدم برنامج Korg Pa Manager أو ادخل في الأورج إلى MEDIA > Load > Open واختر الأصوات أو الإيقاعات المفردة فقط بدل تحميل السيت بالكامل، ولا تنس تحميل الـ Multisamples المرتبطة.\n• للترقية إلى Pa5X: يقرأ Pa5X ملفات .SET القديمة ويحولها تلقائياً إلى صيغة .KST مع إعادة ربط الـ PCM.\n• لياماها (PSR-A5000 / Genos / SX): استخدم Yamaha Expansion Manager لتحزيم ملفات .ppf/.ppi وتجنب امتلاء ذاكرة الـ Expansion.`
      : `Sets & KMP Conversion Guide:\n• Korg .SET packages SOUND, PCM, MULTISAMPLE (.KMP), STYLE, and PERFORM/KBD SET.\n• Load individual items via MEDIA > Load > Open (or Korg Pa Manager) to merge safely without overwriting Global MIDI.\n• Pa5X converts legacy .SET to .KST automatically. Yamaha uses Expansion Manager (.ppf/.ppi).`;
  }

  if (/(?:pa5x|pa4x|pa3x|pa1000|pa700|pa600|kronos|triton|كورج|korg|مقارن|فروقات|موديل)/i.test(norm) &&
      !/(?:yamaha|يماها|ياماها|genos|psr)/i.test(norm)) {
    return isAr
      ? `مقارنة موديلات KORG وطريقة تعامل التطبيق معها:\n• KORG Pa5X: الجيل الأحدث بمشغلين مزدوجين، شاشة كبيرة، وبنوك Keyboard Sets (يتم استدعاؤها عبر Ch 16 · MSB=1) مع تشريق Pa Native فوري.\n• KORG Pa4X / Pa1000 / Pa700: تدعم DNC الأصوات الواقعية وKeyboard Set Library عبر Ch 16.\n• KORG Pa3X / Pa600: تعتمد على بنوك Performance (MSB=1, LSB=Bank) عبر Ch 16 دون المساس بالإيقاع (MSB=0).\n• KORG Kronos / Triton: محطات Workstation احترافية تعمل على القناة Ch 1 Global وتشريق Real-Time MTS SysEx.`
      : `KORG Models Guide:\n• Pa5X / Pa4X / Pa1000 / Pa700: Keyboard Sets via Ch 16 (MSB=1) + Korg Pa Native Scale SysEx.\n• Pa3X / Pa600: Performance Banks via Ch 16 Control.\n• Kronos / Triton: Ch 1 Global Program/Combi + Real-Time MTS Scale SysEx.`;
  }

  if (/(?:yamaha|يماها|ياماها|genos|a5000|a3000|sx900|sx700|or700)/i.test(norm)) {
    return isAr
      ? `مقارنة موديلات Yamaha الشرقية والعالمية:\n• PSR-A5000: ملك الشرقي من ياماها؛ أزرار تشريق فيزيائية + Joystick + أصوات Super Articulation شرقية.\n• Genos / Genos 2: الأعلى فخامة في الـ Drums والـ Reverb السينمائي مع ذاكرة Registration Memory مرنة.\n• PSR-SX900 / SX700: شاشات لمس عملية وأداء مباشر ممتاز.\n• PSR-A3000 / OR700: كلاسيكيات شرقية خفيفة وموثوقة.\n• في Maqam Stage Pro: يتم إرسال تشريق Yamaha Scale Tune SysEx تلقائياً وتبديل Registration / Voices دون تعديل قنوات Ch 1..16.`
      : `Yamaha Models Guide:\n• PSR-A5000: Dedicated Oriental Joystick + Scale buttons + Super Articulation.\n• Genos / Genos 2 & SX900/700: Registration Memory + XG/Scale Tune SysEx.\n• PSR-A3000 / OR700: Classic Oriental XG Voices & Scale Tuning.`;
  }

  // C. Technical Troubleshooting (USB / OTG / BLE / SysEx / Channels / Audio)
  if (/(?:بلوتوث|bluetooth|ble|لاسلكي|wireless)/i.test(norm)) {
    return isAr
      ? `حل مشكلة اتصال البلوتوث (BLE MIDI) خطوة بخطوة:\n1. لا تربط قطعة البلوتوث (مثل Yamaha MD-BT01 / WIDI) من إعدادات بلوتوث الهاتف، بل اتركها غير مقترنة في النظام.\n2. افتح إعدادات MIDI داخل التطبيق واضغط زر Bluetooth MIDI للربط المباشر.\n3. في أندرويد تأكد من تفعيل الموقع (Location) وصلاحية الأجهزة القريبة.\n4. في الآيفون تُفتح نافذة Apple BLE MIDI الرسمية تلقائياً لتختار جهازك بضغطة واحدة.`
      : `Bluetooth BLE MIDI Troubleshooting:\n1. Connect from inside the app's MIDI Settings (not system Bluetooth settings).\n2. Enable Location/Nearby Devices on Android.\n3. On iOS, select your device inside the native Apple BLE MIDI dialog.`;
  }

  if (/(?:كابل|كيبل|usb|otg|اتصال|موصل|متصل|مش\s*شغال|ما\s*يوصل|لا\s*يتصل|اشاره\s*ال?midi|عطل)/i.test(norm)) {
    const smartSpec = getSmartModelSpec(loadSavedSmartModelId());
    return isAr
      ? `فحص وحل مشكلة كابل USB / OTG وإشارة الـ MIDI (الموديل المختار: ${smartSpec.label}):\n1. استخدم كابل OTG أصلي يدعم نقل البيانات (وليس شحن فقط)، وأوصل الطرف الآخر بمنفذ USB TO HOST في الأورج.\n2. على الأورج: ادخل إلى GLOBAL > MIDI وتأكد أن MIDI Over USB مفعّل.\n3. على أندرويد اختر وضع "MIDI" من إشعار USB إن ظهر، ثم اختر اسم الأورج في قائمة Output داخل الإعدادات.\n4. اضغط أي مقام أو صوت وراقب وميض مؤشر MIDI في الأعلى للتأكد من الإرسال الفوري.`
      : `USB / OTG & MIDI Signal Troubleshooting (${smartSpec.label}):\n1. Use a data-capable OTG adapter connected to USB TO HOST.\n2. Enable USB MIDI inside keyboard GLOBAL > MIDI.\n3. On Android pick "MIDI" mode if prompted and select the keyboard Output in Settings.`;
  }

  if (/(?:sysex|سيسكس|لا\s*يشرق|ما\s*يشرق|لا\s*يتغير\s*المقام|تشريق\s*لا\s*يعمل|تغيير\s*الصوت\s*لا)/i.test(norm)) {
    const smartSpec = getSmartModelSpec(loadSavedSmartModelId());
    return isAr
      ? `حل مشكلة عدم استجابة الأورج للتشريق أو تغيير الصوت:\n1. في الأورج ادخل إلى GLOBAL > MIDI > MIDI IN Filters وأزل الحظر عن SysEx و Program Change و Bank Select.\n2. تأكد أن الموديل الذكي المختار في التطبيق يطابق أورجك (${smartSpec.label}).\n3. في Korg Pa تأكد أن القناة Ch 16 مضبوطة على Control في MIDI IN Channels.`
      : `Scale Tuning / Program Change Troubleshooting:\n1. Uncheck SysEx, Bank Select, and Program Change filters under keyboard GLOBAL > MIDI Filters.\n2. Ensure selected Smart Model (${smartSpec.label}) matches your hardware.\n3. On Korg Pa, verify Ch 16 is set to Control.`;
  }

  if (/(?:قناه|قنوات|ch\s*1|ch16|ما\s*يطلع\s*صوت|مفيش\s*صوت|مشكله\s*صوت|تقطيع|سماعات|channels)/i.test(norm)) {
    return isAr
      ? `دليل قنوات الـ MIDI وحل مشاكل الصوت (Ch 1..16):\n• Ch 1 (Upper 1): السولو الرئيسي، وCh 2/3: الطبقات الإضافية، وCh 4: اليد اليسرى (Lower).\n• Ch 5: الباز التلقائي، وCh 10: الدرمز والإيقاع، وCh 16: التحكم في البيرفورمانس والبادات.\n• إذا انقطع الصوت: ارفع Master Volume في الأورج، اضغط PANIC لكتم أي نوتة معلقة، وتأكد أن Local Control مفعّل إذا كنت تعزف من لوحة مفاتيح الأورج نفسها.`
      : `MIDI Channels & Audio Troubleshooting (Ch 1..16):\n• Ch 1–3: Upper 1–3, Ch 4: Lower, Ch 5: Bass, Ch 10: Drums, Ch 16: Control/Perf.\n• If no sound plays: check Master Volume, tap PANIC, and verify Local Control is ON.`;
  }

  if (/(?:تشريق|المقامات|تعلم\s*المقام|ما\s*هو\s*المقام|نظريه\s*الموسيقي|اجناس|ربع\s*تون)/i.test(norm)) {
    return isAr
      ? `أساسيات المقامات الشرقية والتشريق (-50¢):\n• المقامات التي تستخدم ربع تون: البياتي، الراست، الصبا، السيكاه، الهزام، السوزناك، والجهاركاه.\n• المقامات الخالية من ربع تون (0¢): الحجاز، الكرد، النهاوند، العجم، ونوى أثر.\n• لتجربة أي مقام فوراً على أورجك اكتب اسمه والدرجة مثل: "بياتي لا"، "راست صول"، "صبا ري"، أو "حجاز ري".`
      : `Arabic Maqam & Quarter-Tone Guide:\n• Quarter-tone (-50¢) maqamat: Bayati, Rast, Saba, Sikah, Huzam, Suznak, Jiharkah.\n• Equal temperament (0¢) maqamat: Hijaz, Kurd, Nahawand, Ajam, Nawa Athar.\n• Type any maqam & root (e.g. "Bayati A", "Rast G") to apply it live.`;
  }

  return null;
}

export function detectMessageLanguage(text: string): 'ar' | 'en' {
  if (!text || !text.trim()) return 'ar';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (
    /(?:^|\s)(?:kifech|chnowa|chnouwa|3lech|3aleh|nheb|barcha|waqtach|chkoun|winou|mta3|ahla|salam)(?=\s|$|[?!])/i.test(
      text
    )
  ) {
    return 'ar';
  }
  if (/[a-zA-Z]/.test(text)) return 'en';
  return 'ar';
}

export function isQuestionOrLongInquiry(rawInput: string, normInput?: string): boolean {
  const norm = normInput ?? normalizeAr(rawInput);
  if (!norm) return false;
  if (/[?؟]/.test(rawInput)) return true;

  const hasQuestionWord =
    /(?:^|\s)(?:علاش|علاه|كيفاش|شنوة|شنو|شكون|وين|وقتاش|قداش|كيف|لماذا|ماذا|هل|كم|متى|متي|أين|اين|ما\s*هو|ما\s*هي|ما\s*الفرق|ما\s*معني|ما\s*معنى|احكيلي|فسرلي|اشرحلي|اشرح\s*لي|قولي|قل\s*لي|why|how|what|which|when|where|explain|compare|difference|tell\s*me|can\s*you|could\s*you)(?=\s|$|[؟?])/i.test(
      norm
    );
  if (hasQuestionWord) return true;

  const meaningfulWords = norm
    .replace(/(?:من\s*فضلك|لو\s*سمحت|يعطيك\s*الصحه|please)/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return meaningfulWords.length > 5;
}

function detectMixerTrack(norm: string): MixerTrackId | null {
  if (/(?:upper\s*1|ابر\s*1|ابير\s*1|السولو|الصولو|الرئيسي|القناه\s*1|ch\s*1\b)/i.test(norm)) return 'upper1';
  if (/(?:upper\s*2|ابر\s*2|ابير\s*2|المصاحب|الطبقه\s*الثانيه|القناه\s*2|ch\s*2\b)/i.test(norm)) return 'upper2';
  if (/(?:upper\s*3|ابر\s*3|ابير\s*3|الطبقه\s*الثالثه|القناه\s*3|ch\s*3\b)/i.test(norm)) return 'upper3';
  if (/(?:lower|لور|لاور|اليد\s*اليسري|اليسار|الكوردات|القناه\s*4|ch\s*4\b)/i.test(norm)) return 'lower';
  if (/(?:bass|الباص|باص|البيز|بيز|القناه\s*5|ch\s*5\b)/i.test(norm)) return 'bass';
  if (/(?:الايقاع|ايقاع|الدرمز|درمز|الطبله|طبله|rhythm|drums|القناه\s*10|ch\s*10\b)/i.test(norm)) return 'rhythm';
  return null;
}

function getTrackDisplayName(id: MixerTrackId, isAr: boolean): string {
  const names: Record<MixerTrackId, { ar: string; en: string }> = {
    upper1: { ar: 'Upper 1', en: 'Upper 1' },
    upper2: { ar: 'Upper 2', en: 'Upper 2' },
    upper3: { ar: 'Upper 3', en: 'Upper 3' },
    lower: { ar: 'Lower', en: 'Lower' },
    bass: { ar: 'الباص (Bass)', en: 'Bass' },
    rhythm: { ar: 'الإيقاع (Rhythm)', en: 'Rhythm' },
  };
  return isAr ? names[id].ar : names[id].en;
}

export function runBuiltInSmartCopilot(
  rawInput: string,
  actions: LocalCopilotActions
): LocalCopilotResult {
  const effectiveLang = detectMessageLanguage(rawInput);
  const isAr = effectiveLang === 'ar';
  const correctedInput = phoneticCorrectArabic(rawInput);
  const norm = normalizeAr(correctedInput);
  const looseNorm = normalizeLooseAr(correctedInput);

  if (!norm) return { handled: false };

  const questionOrLong = isQuestionOrLongInquiry(correctedInput, norm);

  // If online and user asked a question or long sentence, send directly to Online AI (avoid hijacking questions with MIDI commands/sound patches)
  if (questionOrLong && actions.skipEncyclopediaWhenOnline) {
    return { handled: false };
  }

  // ==================== FULL MIDI CONTROL SUITE (Short Direct Commands Only) ====================
  if (!questionOrLong) {
    // 1. Smart MIDI Diagnostics & Deep Cleaner (Ch 1..16 CC 123 + Filters/Effects Reset WITHOUT changing Tashreeq + SysEx Inquiry)
    if (
      /(?:نظف\s*(?:ال?ميدي|الصوت|الاشاره|الاورج)|تنظيف\s*(?:ال?ميدي|شامل)|افحص\s*(?:الاورج|ال?ميدي|الاتصال)|فحص\s*(?:الاورج|ال?ميدي)|clean\s*midi|deep\s*clean|diagnos|check\s*midi)/i.test(
        norm
      )
    ) {
      const report = runSmartMidiDiagnosticsAndClean();
      const portsSummaryAr = report.hasOutput
        ? `مخرج متصل (${report.outputNames.join(', ')})`
        : 'لا يوجد كابل/منفذ مخرج متصل حالياً';
      const sysexAr = report.sysexEnabled ? 'مفعّل' : 'غير مفعّل';
      const shortTxt = isAr
        ? 'تم تنظيف الميدي وفحص الأورج (Ch 1..16) دون تغيير التشريق ✓'
        : 'MIDI Cleaned & Audited (Ch 1..16) — Tashreeq preserved ✓';
      return {
        handled: true,
        shortStatusText: shortTxt,
        replyText: isAr
          ? `تم تنفيذ التنظيف العميق وفحص الأورج بنجاح:\n• إرسال All Notes Off (CC#123=0) وتصفير الفلاتر والمؤثرات العالقة على جميع القنوات (Ch 1..16) مع الحفاظ على التشريق.\n• إرسال Universal MIDI Device Inquiry SysEx (F0 7E 7F 06 01 F7).\n• حالة المخرجات: ${portsSummaryAr} · SysEx: ${sysexAr}.`
          : `MIDI Deep Clean & Audit complete across Ch 1..16 (Tashreeq untouched) + Universal Device Inquiry SysEx sent. Output: ${report.hasOutput ? report.outputNames.join(', ') : 'None'}.`,
      };
    }

    // 2. MIDI PANIC
    if (/(?:panic|بانيك|كتم\s*الكل|اسكت|ايقاف\s*الصوت|نوته\s*معلقه|صوت\s*معلق|توقف\s*كل)/i.test(norm)) {
      actions.onPanic();
      return {
        handled: true,
        shortStatusText: isAr ? 'MIDI Panic: تم كتم كل النوتات ✓' : 'MIDI Panic: All Notes Off ✓',
        replyText: isAr
          ? 'تم إرسال أمر MIDI Panic (All Notes Off) على جميع القنوات (Ch 1..16) وكتم جميع النوتات العالقة فوراً.'
          : 'MIDI Panic (All Notes Off) sent across all channels (Ch 1..16). All stuck notes silenced.',
      };
    }

    // 3. Reset Tashreeq to Natural (0¢)
    if (
      /(?:طبيعي|صفر\s*(?:التشريق|المقام)|الغاء\s*التشريق|الغي\s*التشريق|ارجع\s*طبيعي|بدون\s*تشريق|reset\s*scale|natural\s*tuning|equal\s*temperament)/i.test(
        norm
      )
    ) {
      actions.onResetTashreeq();
      return {
        handled: true,
        shortStatusText: isAr ? 'تم تصفير التشريق (طبيعي 0¢) ✓' : 'Scale Reset to Natural (0¢) ✓',
        replyText: isAr
          ? 'تمت إعادة جميع العلامات إلى الوضع الطبيعي (0¢ Equal Temperament) وإرسال التحديث للأورج.'
          : 'Scale tuning has been reset to Natural (0¢ Equal Temperament) and sent to the keyboard.',
      };
    }

    // 4. Reset Pitch Bend & Modulation (8192 / CC#1 = 0)
    if (
      /(?:صفر\s*(?:ال?بتش|ال?بيتش|ال?موديليشن|ال?موديوليشن|الاهتزاز)|نحي\s*الاهتزاز|الغي\s*الاهتزاز|reset\s*(?:pitch|mod)|zero\s*(?:pitch|mod))/i.test(
        norm
      )
    ) {
      resetPitchBendAndModulation();
      return {
        handled: true,
        shortStatusText: isAr ? 'تم تصفير Pitch Bend و Modulation ✓' : 'Pitch & Modulation Reset to 0 ✓',
        replyText: isAr
          ? 'تم تصفير عجلة البتش بند (Pitch Bend = 8192) والموديليشن (CC#1 = 0) ومزامنة واجهة المسرح فوراً.'
          : 'Pitch Bend centered (8192) and Modulation reset to 0 (CC#1 = 0) across UI and hardware.',
      };
    }

    // 5. Mastering Presets & Filters / EQ / Effects (Cutoff CC#74, Resonance CC#71, Reverb CC#91, Chorus/Delay CC#93)
    const wantsMastering = /(?:ماستر|ماسترينغ|بريسيت|preset|maxx|ايكوالايزر|eq)/i.test(norm);
    if (
      wantsMastering ||
      /(?:حفلات|لايف|تقاسيم|قاعات|وضوح\s*الصولو|كلاريتي|ستوديو|live\s*stage)/i.test(norm)
    ) {
      let targetPresetId: string | null = null;
      if (/(?:حفلات|لايف|live)/i.test(norm)) targetPresetId = 'pa4x_live_stage';
      else if (/(?:تقاسيم|عود\s*شرقي|warm)/i.test(norm)) targetPresetId = 'oriental_taqasim';
      else if (/(?:راي|باص\s*قوي|club|rai)/i.test(norm)) targetPresetId = 'rai_club_bass';
      else if (/(?:ستوديو|كلاريتي|وضوح|clarity|vocal)/i.test(norm)) targetPresetId = 'vocal_clarity';
      else if (/(?:قاعات|قاعه|hall)/i.test(norm)) targetPresetId = 'hall_compensate';
      else if (/(?:افتراضي|مصنعي|عادي|رجع|صفر|default|flat|reset)/i.test(norm)) targetPresetId = 'default_preset';

      if (targetPresetId) {
        const applied = applyMasteringPresetById(targetPresetId);
        return {
          handled: true,
          shortStatusText: isAr ? `ماسترينغ: ${applied.nameAr} ✓` : `Mastering: ${applied.nameEn} ✓`,
          replyText: isAr
            ? `تم تفعيل بريسيت الماسترينغ "${applied.nameAr}" وإرسال إعدادات MAXX EQ و MAXX AUDIO كاملة للأورج.`
            : `Activated Mastering preset "${applied.nameEn}" and transmitted full MAXX EQ & MAXX AUDIO MIDI.`,
        };
      }
    }

    // Reverb / Delay Clear ("صفّي الصوت" / "نحي الصدى")
    if (/(?:صفي\s*الصوت|نحي\s*الصدي|نحي\s*الصدى|شيل\s*الصدي|شيل\s*الصدى|بدون\s*صدي|بدون\s*صدى|الغاء\s*الصدي|الغي\s*الصدي|dry\s*sound|no\s*reverb|clear\s*effects)/i.test(norm)) {
      setEffectsReverbAndChorus({ dry: true });
      return {
        handled: true,
        shortStatusText: isAr ? 'صوت صافي (Reverb=0, Delay=0) ✓' : 'Dry Sound Applied (CC#91=0, CC#93=0) ✓',
        replyText: isAr
          ? 'تم تصفية الصوت وإلغاء الصدى والديلاي (Reverb CC#91 = 0 · Delay/Chorus CC#93 = 0) على قنوات العزف.'
          : 'Cleared Reverb (CC#91=0) and Delay/Chorus (CC#93=0) across active channels.',
      };
    }

    // Reverb or Delay / Chorus level adjustment
    if (/(?:صدي|صدى|ريفيرب|reverb|ديلاي|كورس|تكرار|delay|chorus)/i.test(norm)) {
      const isReverb = /(?:صدي|صدى|ريفيرب|reverb)/i.test(norm);
      const isChorus = /(?:ديلاي|كورس|تكرار|delay|chorus)/i.test(norm);
      const numMatch = norm.match(/\b(\d{1,3})\b/);
      const isPct = /%|بالميه|في\s*الميه/i.test(norm);
      const isUp = /(?:زيد|زود|ارفع|كثر|علي|اكثر|افتح|شغل|up|more|add|increase)/i.test(norm);
      const isDown = /(?:نقص|اخفض|قلل|خفف|وطي|نزل|down|less|decrease)/i.test(norm);

      let res: { reverbCc: number; chorusCc: number };
      if (numMatch) {
        const rawNum = Number(numMatch[1]);
        const ccVal = isPct || rawNum <= 100 ? Math.round((Math.min(100, rawNum) / 100) * 127) : Math.min(127, rawNum);
        res = setEffectsReverbAndChorus({
          reverb: isReverb ? ccVal : undefined,
          chorus: isChorus && !isReverb ? ccVal : undefined,
        });
      } else {
        const delta = isDown ? -22 : isUp ? 22 : 20;
        res = setEffectsReverbAndChorus({
          deltaReverb: isReverb ? delta : undefined,
          deltaChorus: isChorus ? delta : undefined,
        });
      }
      const effectName = isReverb && isChorus ? 'Reverb & Delay' : isReverb ? 'Reverb (CC#91)' : 'Delay/Chorus (CC#93)';
      const valDisplay = isReverb ? res.reverbCc : res.chorusCc;
      return {
        handled: true,
        shortStatusText: isAr ? `${effectName}: ${valDisplay}/127 ✓` : `${effectName}: ${valDisplay}/127 ✓`,
        replyText: isAr
          ? `تم ضبط ${effectName} على القيمة ${valDisplay}/127 ومزامنته مع واجهة MAXX AUDIO والأورج.`
          : `Updated ${effectName} to ${valDisplay}/127 and synced with MAXX AUDIO & keyboard.`,
      };
    }

    // Filter Brightness (Cutoff CC#74 & Resonance CC#71)
    if (
      /(?:فلتر|كات\s*اوف|ريزونانس|رنين|سطوع|تربل|بريق|مشرق|مفتوح|دافئ|ناعم|كتمه|cutoff|resonance|bright|warmth|mellow)/i.test(
        norm
      )
    ) {
      const isResonance = /(?:ريزونانس|رنين|resonance)/i.test(norm);
      const numMatch = norm.match(/\b(\d{1,3})\b/);
      const isClose = /(?:سكر|اغلق|اقفل|نقص|خفف|دافئ|ناعم|warm|close|soft|mellow|darker)/i.test(norm);
      const isOpen = /(?:افتح|زيد|ارفع|مشرق|مفتوح|بريق|سطوع|open|bright)/i.test(norm);

      const filterRes = numMatch
        ? setFilterCutoffAndResonance({
            cutoff: isResonance ? undefined : Math.min(127, Number(numMatch[1])),
            resonance: isResonance ? Math.min(127, Number(numMatch[1])) : undefined,
          })
        : setFilterCutoffAndResonance({
            deltaCutoff: isResonance ? 0 : isClose ? -18 : isOpen ? 18 : 16,
            deltaResonance: isResonance ? (isClose ? -16 : 16) : 0,
          });

      return {
        handled: true,
        shortStatusText: isAr
          ? `الفلتر Cutoff=${filterRes.cutoff} · Res=${filterRes.resonance} ✓`
          : `Filter Cutoff=${filterRes.cutoff} · Res=${filterRes.resonance} ✓`,
        replyText: isAr
          ? `تم ضبط الفلتر فوراً: Cutoff (CC#74) = ${filterRes.cutoff} · Resonance (CC#71) = ${filterRes.resonance} على قنوات العزف.`
          : `Filter updated: Cutoff (CC#74) = ${filterRes.cutoff}, Resonance (CC#71) = ${filterRes.resonance}.`,
      };
    }

    // 6. Full MIDI Mixer (Volume CC#7, Mute/Unmute, Pan CC#10 across Upper 1..3, Lower, Bass, Rhythm)
    const detectedTrack = detectMixerTrack(norm);
    const hasVolumeVerb =
      /(?:ارفع|علي|علّي|زيد|زود|نقص|وطي|اخفض|نزل|خلي|اجعل|اضبط|اكتم|كتم|ميوت|فك\s*كتم|افتح\s*صوت|reset\s*mixer|تصفير\s*الميكسر|صوت\s*ال|مستوي|بان|يمين|يسار|وسط|volume|mute|unmute|pan|louder|softer|quieter)/i.test(
        norm
      );
    const hasPercentOrNumberForTrack = Boolean(detectedTrack && /(\d{1,3})\s*%?/.test(norm));

    if (
      /(?:reset\s*mixer|اعاده\s*ضبط\s*الميكسر|صفر\s*الميكسر)/i.test(norm)
    ) {
      resetAllMixerTracks();
      return {
        handled: true,
        shortStatusText: isAr ? 'تمت إعادة ضبط الميكسر والبان ✓' : 'All Mixer Tracks & Pan Reset ✓',
        replyText: isAr
          ? 'تمت إعادة ضبط مستويات الصوت (CC#7) والبان (CC#10 = Center) لجميع طبقات الميكسر ومزامنة الواجهة.'
          : 'Reset all MIDI Mixer track volumes (CC#7) and Pan (CC#10 = Center).',
      };
    }

    if (hasVolumeVerb && (detectedTrack || !/(?:ايقاع|سرعه|تمبو|اوكتاف|ترانسبوز|ماستر|صدي|فلتر|تشريق|مقام)/i.test(norm))) {
      const targetTrack: MixerTrackId = detectedTrack || 'upper1';
      const trackLabel = getTrackDisplayName(targetTrack, isAr);

      // Pan L/C/R
      if (/(?:بان|pan|يمين|يسار|وسط|سنتر|center)/i.test(norm)) {
        const panVal = /(?:يسار|left)/i.test(norm) ? 18 : /(?:يمين|right)/i.test(norm) ? 110 : 64;
        setMixerTrackPan(targetTrack, panVal);
        const dirText = panVal < 64 ? (isAr ? 'يسار (L)' : 'Left') : panVal > 64 ? (isAr ? 'يمين (R)' : 'Right') : (isAr ? 'وسط (C)' : 'Center');
        return {
          handled: true,
          shortStatusText: `${trackLabel} Pan: ${dirText} ✓`,
          replyText: isAr
            ? `تم ضبط توزيع الستيريو (Pan CC#10) لمسار ${trackLabel} إلى ${dirText} (${panVal}) مع تحديث الميكسر.`
            : `Set ${trackLabel} Pan (CC#10) to ${dirText} (${panVal}).`,
        };
      }

      // Mute / Unmute
      if (/(?:اكتم|كتم|ميوت|mute)/i.test(norm) && !/(?:فك|الغي|الغ|افتح|unmute)/i.test(norm)) {
        setMixerTrackMute(targetTrack, true);
        return {
          handled: true,
          shortStatusText: isAr ? `تم كتم ${trackLabel} ✓` : `Muted ${trackLabel} ✓`,
          replyText: isAr
            ? `تم كتم مسار ${trackLabel} (CC#7 Volume = 0) وتحديث شريط الميكسر.`
            : `Muted ${trackLabel} (CC#7 = 0) and updated Mixer UI.`,
        };
      }
      if (/(?:فك\s*كتم|الغي\s*كتم|افتح\s*صوت|unmute)/i.test(norm)) {
        const restored = setMixerTrackMute(targetTrack, false);
        return {
          handled: true,
          shortStatusText: isAr ? `تم تشغيل ${trackLabel} (${restored.volume}) ✓` : `Unmuted ${trackLabel} (${restored.volume}) ✓`,
          replyText: isAr
            ? `تم فك كتم ${trackLabel} واستعادة مستواه (${restored.volume}/127).`
            : `Unmuted ${trackLabel} and restored volume (${restored.volume}/127).`,
        };
      }

      // Volume explicit number / percentage or relative delta
      const volMatch = norm.match(/\b(\d{1,3})\s*(%|بالميه|في\s*الميه)?/i);
      const isRelativeUp = /(?:ارفع|علي|علّي|زيد|زود|اقوي|louder|up|more|increase|higher)/i.test(norm);
      const isRelativeDown = /(?:نقص|وطي|اخفض|نزل|اقل|softer|quieter|down|less|decrease|lower)/i.test(norm);

      if (hasPercentOrNumberForTrack || volMatch || isRelativeUp || isRelativeDown) {
        let updated;
        if (volMatch && !/(?:upper\s*[123]|ch\s*\d+|القناه\s*\d+)/i.test(volMatch[0])) {
          const n = Number(volMatch[1]);
          const isPct = Boolean(volMatch[2]) || /%|بالميه|في\s*الميه/i.test(norm) || n <= 100;
          const targetVol = isPct ? Math.round((Math.min(100, n) / 100) * 127) : Math.min(127, n);
          updated = setMixerTrackVolume(targetTrack, targetVol);
        } else {
          // If user wrote "ارفع upper 2" ensure we don't confuse "2" with volume
          updated = adjustMixerTrackVolume(targetTrack, isRelativeDown ? -16 : 16);
        }
        const pct = Math.round((updated.volume / 127) * 100);
        return {
          handled: true,
          shortStatusText: `${trackLabel}: ${pct}% (CC#7=${updated.volume}) ✓`,
          replyText: isAr
            ? `تم ضبط مستوى صوت ${trackLabel} إلى ${pct}% (CC#7 = ${updated.volume}) مع تحريك الميكسر فوراً.`
            : `Set ${trackLabel} volume to ${pct}% (CC#7 = ${updated.volume}) synced to Mixer UI.`,
        };
      }
    }

    // 7. Transpose, Octave & Tempo / BPM
    if (/(?:ترانسبوز|نقل\s*الطبقه|transpose)/i.test(norm)) {
      const signedMatch = norm.match(/([+-]?\s*\d{1,2})/);
      const isZero = /(?:صفر|رجع|عادي|الغ|reset|zero|0)/i.test(norm);
      const isDown = /(?:نزل|ناقص|اخفض|وطي|تحت|down|-)/i.test(norm);
      const nextVal = isZero
        ? setGlobalTransposeValue(0)
        : signedMatch
          ? setGlobalTransposeValue(Number(signedMatch[1].replace(/\s+/g, '')) * (isDown && !signedMatch[1].includes('-') ? -1 : 1))
          : adjustGlobalTransposeValue(isDown ? -1 : 1);
      const formatted = nextVal > 0 ? `+${nextVal}` : String(nextVal);
      return {
        handled: true,
        shortStatusText: `Transpose: ${formatted} ✓`,
        replyText: isAr
          ? `تم ضبط الترانسبوز العام (Master Transpose) إلى ${formatted} نصف تون وإرساله للأورج.`
          : `Master Transpose set to ${formatted} semitone(s) and sent to the keyboard.`,
      };
    }

    if (/(?:اوكتاف|اكتاف|octave)/i.test(norm)) {
      const signedMatch = norm.match(/([+-]?\s*\d{1})/);
      const isZero = /(?:صفر|رجع|عادي|reset|zero|0)/i.test(norm);
      const isDown = /(?:نزل|ناقص|تحت|اغلظ|down|-)/i.test(norm);
      const nextOct = isZero
        ? setGlobalOctaveValue(0)
        : signedMatch
          ? setGlobalOctaveValue(Number(signedMatch[1].replace(/\s+/g, '')) * (isDown && !signedMatch[1].includes('-') ? -1 : 1))
          : adjustGlobalOctaveValue(isDown ? -1 : 1);
      const formatted = nextOct > 0 ? `+${nextOct}` : String(nextOct);
      return {
        handled: true,
        shortStatusText: `Octave: ${formatted} ✓`,
        replyText: isAr
          ? `تم ضبط الأوكتاف إلى ${formatted} عبر MIDI RPN وإرساله للأورج.`
          : `Octave shifted to ${formatted} via MIDI RPN.`,
      };
    }

    if (/(?:السرعه|سرعه|تمبو|tempo|bpm|سرع\s*الايقاع|بطئ\s*الايقاع|اسرع|ابطا)/i.test(norm)) {
      const bpmMatch = norm.match(/\b(\d{2,3})\b/);
      const isSlower = /(?:بطئ|بطا|ابطا|نقص|اخفض|قلل|slower|down)/i.test(norm);
      const nextBpm = bpmMatch
        ? setTempoBpmValue(Number(bpmMatch[1]), actions.activeBrand)
        : adjustTempoBpmValue(isSlower ? -6 : 6, actions.activeBrand);
      return {
        handled: true,
        shortStatusText: `Tempo: ${nextBpm} BPM ✓`,
        replyText: isAr
          ? `تم ضبط سرعة الإيقاع إلى ${nextBpm} BPM ومزامنتها مع الأورج.`
          : `Tempo set to ${nextBpm} BPM and synced with hardware.`,
      };
    }

    // 8. Arranger Transport & Style Elements (Start/Stop/Break/Fill/Variation 1-4/Intro/Ending)
    if (/(?:بريك|كسره|سكته|break)/i.test(norm)) {
      if (actions.activeBrand === 'yamaha') sendYamahaStyleControl('break', 1);
      else midiEngine.sendStyleElement('break', 1);
      return {
        handled: true,
        shortStatusText: isAr ? 'تم إرسال كسرة Break ✓' : 'Sent Style Break ✓',
        replyText: isAr ? 'تم إرسال أمر Break للأورج فوراً.' : 'Sent Style Break command to keyboard.',
      };
    }

    if (/(?:فيل\s*ان|فيل|قفله|fill)/i.test(norm)) {
      const numMatch = norm.match(/[1-4]/);
      const idx = numMatch ? Number(numMatch[0]) : 1;
      if (actions.activeBrand === 'yamaha') sendYamahaStyleControl('fill', idx);
      else midiEngine.sendStyleElement('fill', idx);
      return {
        handled: true,
        shortStatusText: `Fill-In ${idx} ✓`,
        replyText: isAr ? `تم إرسال قفلة إيقاعية Fill-In ${idx} للأورج.` : `Sent Fill-In ${idx} to keyboard.`,
      };
    }

    if (/(?:فاريشن|تنوع|تنويع|variation|main\s*[a-d1-4])/i.test(norm)) {
      let varIdx: 1 | 2 | 3 | 4 = 1;
      if (/(?:4|رابعه|رابع|d\b)/i.test(norm)) varIdx = 4;
      else if (/(?:3|ثالثه|ثالث|c\b)/i.test(norm)) varIdx = 3;
      else if (/(?:2|ثانيه|ثاني|b\b)/i.test(norm)) varIdx = 2;
      if (actions.activeBrand === 'yamaha') sendYamahaStyleControl('variation', varIdx);
      else midiEngine.sendStyleElement('variation', varIdx);
      try {
        window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { variation: varIdx } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: `Variation ${varIdx} ✓`,
        replyText: isAr ? `تم التحويل إلى Variation ${varIdx} وإرساله للأورج.` : `Switched to Variation ${varIdx}.`,
      };
    }

    if (/(?:انترو|مقدمه\s*الايقاع|intro)/i.test(norm)) {
      const numMatch = norm.match(/[1-3]/);
      const idx = numMatch ? Number(numMatch[0]) : 1;
      if (actions.activeBrand === 'yamaha') sendYamahaStyleControl('intro', idx);
      else midiEngine.sendStyleElement('intro', idx);
      return {
        handled: true,
        shortStatusText: `Intro ${idx} ✓`,
        replyText: isAr ? `تم تفعيل مقدمة الإيقاع Intro ${idx}.` : `Triggered Intro ${idx}.`,
      };
    }

    if (/(?:اندينغ|نهايه\s*الايقاع|خاتمه|ending)/i.test(norm)) {
      const numMatch = norm.match(/[1-3]/);
      const idx = numMatch ? Number(numMatch[0]) : 1;
      if (actions.activeBrand === 'yamaha') sendYamahaStyleControl('ending', idx);
      else midiEngine.sendStyleElement('ending', idx);
      return {
        handled: true,
        shortStatusText: `Ending ${idx} ✓`,
        replyText: isAr ? `تم تفعيل خاتمة الإيقاع Ending ${idx}.` : `Triggered Ending ${idx}.`,
      };
    }

    if (/(?:وقف\s*(?:ال?ايقاع|ال?رتم)|ايقاف\s*(?:ال?ايقاع|ال?رتم)|اوقف\s*(?:ال?ايقاع|ال?رتم)|اطفي\s*(?:ال?ايقاع|ال?رتم)|stop\s*(?:style|rhythm))/i.test(norm)) {
      if (actions.activeBrand === 'yamaha') sendYamahaStyleStartStop('stop');
      else midiEngine.sendArrangerCommand('stop');
      try {
        window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { isPlaying: false } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم إيقاف الإيقاع (Stop) ✓' : 'Rhythm Stopped ✓',
        replyText: isAr ? 'تم إيقاف الإيقاع (Arranger Stop).' : 'Arranger Rhythm Stopped.',
      };
    }

    if (/(?:شغل|ابدا|ابدأ|عطيني|هات|جيب|نبي|ابغي|عايز|نحب|بدي|play|start)\s*(?:ال?ايقاع|ال?رتم|style|rhythm)$/i.test(norm)) {
      if (actions.activeBrand === 'yamaha') sendYamahaStyleStartStop('start');
      else midiEngine.sendArrangerCommand('start');
      try {
        window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { isPlaying: true } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم تشغيل الإيقاع (Start) ✓' : 'Rhythm Started ✓',
        replyText: isAr ? 'تم تشغيل الإيقاع الحالي (Arranger Start).' : 'Arranger Rhythm Started.',
      };
    }

    // 9. App Pages / Stage Banks Switching (Supports Pan-Arabic navigation verbs)
    const pageNumMatch = norm.match(/(?:صفحه|بنك|بانك|page|bank)\s*([1-8])/i);
    if (pageNumMatch && /(?:ال?اصوات|ال?ايقاعات|صفحه|بنك|sounds|styles)/i.test(norm) && !/(?:يوزر|برفورمانس|رقم|slot|user|perf)/i.test(norm)) {
      const bankNum = Math.max(1, Math.min(8, Number(pageNumMatch[1])));
      const target: 'sounds' | 'styles' = /(?:ايقاع|ايقاعات|style|styles)/i.test(norm) ? 'styles' : 'sounds';
      try {
        window.dispatchEvent(new CustomEvent('korg-app-navigate-tab', { detail: { tab: 'stage' } }));
        window.dispatchEvent(new CustomEvent('korg-stage-select-bank', { detail: { target, bank: bankNum } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr
          ? `صفحة ${target === 'styles' ? 'الإيقاعات' : 'الأصوات'} ${bankNum} ✓`
          : `${target === 'styles' ? 'Styles' : 'Sounds'} Bank ${bankNum} ✓`,
        replyText: isAr
          ? `تم الانتقال إلى صفحة ${target === 'styles' ? 'الإيقاعات' : 'الأصوات'} رقم ${bankNum}.`
          : `Switched to ${target === 'styles' ? 'Styles' : 'Sounds'} Page ${bankNum}.`,
      };
    }

    if (/(?:افتح|اذهب|انتقل|وريني|شغل|وديني|روح\s*ل|اقلب|حول|هات|عطيني|نبي|ابغي|عايز|نحب|بدي)\s*(?:ال?ميكسر|ال?ماسترينغ|ال?ماستر|ال?تشريق|ال?مقامات|ال?اعدادات|ال?بيتش|ال?مسرح|ال?صفحه\s*ال?رئيسيه)|(?:ارجع|روح)\s*ل?(?:ل?مسرح|ل?تشريق|ل?ميكسر|ل?اعدادات)/i.test(norm)) {
      let targetTab: string | null = null;
      let mixerSubTab: 'maxx_eq' | 'maxx_audio' | 'midi_mixer' | null = null;
      if (/(?:ميكسر|mixer)/i.test(norm)) {
        targetTab = 'effects';
        mixerSubTab = 'midi_mixer';
      } else if (/(?:ماستر|ماسترينغ|eq|mastering)/i.test(norm)) {
        targetTab = 'effects';
        mixerSubTab = 'maxx_eq';
      } else if (/(?:تشريق|المقامات)/i.test(norm)) {
        targetTab = 'tashreeq';
      } else if (/(?:اعدادات|الميدي|midi)/i.test(norm)) {
        targetTab = 'settings';
      } else if (/(?:بيتش|pitch)/i.test(norm)) {
        targetTab = 'pitch';
      } else if (/(?:مسرح|رئيسيه|stage)/i.test(norm)) {
        targetTab = 'stage';
      }
      if (targetTab) {
        try {
          window.dispatchEvent(new CustomEvent('korg-app-navigate-tab', { detail: { tab: targetTab } }));
          if (mixerSubTab) {
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent('korg-open-mixer-subtab', { detail: { subTab: mixerSubTab } }));
            }, 60);
          }
        } catch {}
        return {
          handled: true,
          shortStatusText: isAr ? `تم فتح ${targetTab === 'effects' ? (mixerSubTab === 'midi_mixer' ? 'الميكسر' : 'الماسترينغ') : targetTab} ✓` : `Opened ${targetTab} ✓`,
          replyText: isAr ? 'تم الانتقال إلى الصفحة المطلوبة بنجاح.' : `Navigated to requested view (${targetTab}).`,
        };
      }
    }

    // 9B. Next / Previous Sound Switcher (Never repeats currently active sound)
    const hasSpecificInstrumentOrScale =
      SOUND_KEYWORD_MAP.some((entry) => entry.regex.test(norm)) ||
      MAQAM_DEFS.some((m) => m.keywords.test(norm)) ||
      STYLE_ALIAS_MAP.some((s) => s.regex.test(norm)) ||
      /(?:بنك|بانك|يوزر|برفورمانس|bank|user|slot|perf|\d)/i.test(norm);

    const wantsPrevSound = /(?:ال?صوت\s*(?:ال?سابق|ال?قديم)|اللي\s*قبله|رجع\s*ال?صوت|previous\s*(?:sound)?|prev\s*(?:sound)?)/i.test(norm);
    const wantsNextSound = /(?:(?:بدل|غير|اقلب|حول)\s*(?:لي\s*)?ال?صوت|صوت\s*(?:تاني|ثاني|اخر|جديد|غيره)|اعطيني\s*صوت\s*غيره|هات\s*صوت\s*(?:تاني|غيره)|جيب\s*صوت\s*(?:تاني|غيره)|ال?صوت\s*(?:ال?جاي|ال?تالي)|اللي\s*بعده|التالي|next\s*(?:sound)?)/i.test(norm);

    if (!hasSpecificInstrumentOrScale && (wantsPrevSound || wantsNextSound)) {
      const nextPad = getNextOrPrevSoundPad(wantsPrevSound ? 'prev' : 'next');
      if (nextPad) {
        const info = triggerSavedPad(nextPad, actions.activeBrand, actions.keyboardMode);
        return {
          handled: true,
          shortStatusText: isAr ? `صوت: ${nextPad.name} ✓` : `Sound: ${nextPad.name} ✓`,
          replyText: isAr
            ? `تم التبديل إلى الصوت ${wantsPrevSound ? 'السابق' : 'التالي'}: "${nextPad.name}" (بنك ${info.bankNumber} · رقم ${info.performanceNumber}).`
            : `Switched to ${wantsPrevSound ? 'previous' : 'next'} sound "${nextPad.name}" (Bank ${info.bankNumber} · #${info.performanceNumber}).`,
        };
      }
    }
  }

  // 10. Arabic Songs -> Auto-apply Maqam + Full Playing Guide
  for (const song of ARABIC_SONGS_ENCYCLOPEDIA) {
    if (song.regex.test(norm)) {
      if (song.quarterNotes.length > 0) {
        actions.onApplyMaqam(song.quarterNotes, `${song.titleAr} (${song.maqamAr})`);
      } else {
        actions.onResetTashreeq();
      }
      const scaleDescAr =
        song.quarterNotes.length > 0
          ? `النوتات المشرّقة (-50¢): ${formatNotesAr(song.quarterNotes)}`
          : 'بدون ربع تون (الوضع الطبيعي 0¢)';
      return {
        handled: true,
        shortStatusText: isAr ? `تشريق ${song.titleAr} (${song.maqamAr}) ✓` : `${song.titleAr} Scale ✓`,
        replyText: isAr
          ? `أغنية "${song.titleAr}" — ${song.artistAr}:\n• المقام: ${song.maqamAr} (الارتكاز على ${NOTE_ARABIC_NAMES[song.rootNote]?.ar || song.rootNote} ${song.rootNote})\n• التشريق المُطبّق الآن: ${scaleDescAr}\n• الإيقاع المناسب: ${song.rhythmAr}\n• الصوت المقترح: ${song.soundAr}\n• طريقة العزف: ${song.howToPlayAr}`
          : `"${song.titleAr}" (${song.artistAr}): Maqam ${song.maqamAr} on ${song.rootNote}. Rhythm: ${song.rhythmAr}. Recommended sound: ${song.soundAr}.`,
      };
    }
  }

  // 11. Explicit Maqam Request (e.g., "بياتي لا", "بياتي عاللا", "راست فا", "صبا صول")
  for (const maqam of MAQAM_DEFS) {
    if (maqam.keywords.test(norm)) {
      const stripped = norm.replace(maqam.keywords, ' ');
      const extractedRoots = extractNoteTokens(stripped);
      const tonic: NoteName = extractedRoots[0] || maqam.defaultRoot;
      const quarterNotes = maqam.computeQuarterNotes(tonic);
      const tonicLabelAr = `${NOTE_ARABIC_NAMES[tonic]?.ar || tonic} (${tonic})`;

      if (quarterNotes.length === 0) {
        actions.onResetTashreeq();
        return {
          handled: true,
          shortStatusText: isAr ? `مقام ${maqam.nameAr} ${NOTE_ARABIC_NAMES[tonic]?.ar || tonic} (0¢) ✓` : `${maqam.nameEn} ${tonic} (0¢) ✓`,
          replyText: isAr
            ? `تم ضبط مقام ${maqam.nameAr} على درجة ${tonicLabelAr}.\n• ${maqam.describeNoQuarterAr || ''}\n• معلومة العزف: ${maqam.theoryTipsAr}`
            : `Activated ${maqam.nameEn} on ${tonic}. ${maqam.describeNoQuarterEn || ''}`,
        };
      }

      actions.onApplyMaqam(quarterNotes, `${maqam.nameAr} ${NOTE_ARABIC_NAMES[tonic]?.ar || tonic}`);
      return {
        handled: true,
        shortStatusText: isAr
          ? `${maqam.nameAr} ${NOTE_ARABIC_NAMES[tonic]?.ar || tonic} (-50¢: ${quarterNotes.join('+')}) ✓`
          : `${maqam.nameEn} ${tonic} (-50¢: ${quarterNotes.join('+')}) ✓`,
        replyText: isAr
          ? `تم تفعيل مقام ${maqam.nameAr} على درجة ${tonicLabelAr} وإرسال أوامر التشريق للأورج:\n• النوتات المشرّقة (-50¢): ${formatNotesAr(quarterNotes)}\n• معلومة العزف: ${maqam.theoryTipsAr}\nتفضل بالعزف!`
          : `Applied ${maqam.nameEn} (${tonic}) tuning to the keyboard:\n• Quarter-toned (-50¢): ${formatNotesEn(quarterNotes)}. Enjoy playing!`,
      };
    }
  }

  // 12. Individual Quarter-Tone Tuning Request ("شرق المي والسي", "ربع تون عاللا")
  if (/(?:شرق|تشريق|ربع\s*تون|نصف\s*بيمول|quarter\s*tone|-50)/i.test(norm)) {
    const requestedNotes = extractNoteTokens(norm);
    if (requestedNotes.length > 0) {
      const isRemove = /(?:شيل|احذف|الغ|الغي|فك|رجع|بدون)/i.test(norm);
      const isAdd = /(?:اضف|أضف|زيد|مع|كمان)/i.test(norm);

      let nextNotes: NoteName[];
      if (isRemove) {
        nextNotes = actions.activeQuarterNotes.filter((n) => !requestedNotes.includes(n));
      } else if (isAdd) {
        nextNotes = Array.from(new Set([...actions.activeQuarterNotes, ...requestedNotes]));
      } else {
        nextNotes = requestedNotes;
      }

      if (nextNotes.length === 0) {
        actions.onResetTashreeq();
        return {
          handled: true,
          shortStatusText: isAr ? 'تم إلغاء التشريق (0¢) ✓' : 'Removed Quarter-Tones (0¢) ✓',
          replyText: isAr
            ? 'تم إلغاء التشريق وإعادة الميزان للوضع الطبيعي (0¢).'
            : 'Removed quarter-tone tuning; keyboard reset to Natural (0¢).',
        };
      }

      actions.onApplyMaqam(nextNotes, nextNotes.join(' + '));
      return {
        handled: true,
        shortStatusText: isAr ? `تشريق ${nextNotes.join(' + ')} (-50¢) ✓` : `Tuned ${nextNotes.join('+')} (-50¢) ✓`,
        replyText: isAr
          ? `تم ضبط التشريق الفوري وإرساله للأورج:\n• النوتات المشرّقة (-50¢): ${formatNotesAr(nextNotes)}\nتفضل بالعزف!`
          : `Applied quarter-tone (-50¢) to: ${formatNotesEn(nextNotes)}.`,
      };
    }
  }

  // 13. Flexible Fuzzy Style Pad Matching (Pan-Arabic Dialect + Levenshtein + Definite Article Removal)
  if (!questionOrLong) {
    const savedStyles = loadSavedStageStylePads();
    const hasStyleHint = /(?:ايقاع|رتم|شغل|افتح|حط|هات|عطيني|اعطيني|جيب|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|style|rhythm|play|open|load)/i.test(norm);
    let matchedStylePad: CustomPadButton | undefined;

    const cleanedStyleTokens = norm
      .replace(/(?:شغل\s*لي|شغل|افتح|هات|عطيني|اعطيني|جيب|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|ايقاع|رتم|من|فضلك|لو|سمحت|style|rhythm|play|open|load|please)/gi, ' ')
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    if (cleanedStyleTokens.length > 0 && (hasStyleHint || cleanedStyleTokens.length <= 3)) {
      const fuzzyHit = fuzzyFindBestPad(cleanedStyleTokens, 'style', 0.62);
      if (fuzzyHit) {
        matchedStylePad = fuzzyHit.pad;
      }
    }

    if (!matchedStylePad) {
      for (const alias of STYLE_ALIAS_MAP) {
        if (alias.regex.test(norm)) {
          for (const token of alias.tokens) {
            matchedStylePad = savedStyles.find((p) => normalizeLooseAr(p.name).includes(token));
            if (matchedStylePad) break;
          }
          if (matchedStylePad) break;
        }
      }
    }

    if (matchedStylePad && (hasStyleHint || looseNorm.length <= 14)) {
      triggerSavedStylePad(matchedStylePad, true);
      return {
        handled: true,
        shortStatusText: isAr ? `إيقاع: ${matchedStylePad.name} ✓` : `Style: ${matchedStylePad.name} ✓`,
        replyText: isAr
          ? `تم تشغيل إيقاع "${matchedStylePad.name}" (صفحة ${matchedStylePad.page ?? 1}) وإرساله للأورج فوراً!`
          : `Selected and started Style "${matchedStylePad.name}" (Page ${matchedStylePad.page ?? 1}).`,
      };
    }
  }

  // 14. Single Best-Matching Sound / Bank / User Selection (Pan-Arabic Dialects + Fuzzy Pre-Index)
  // Strictly short direct commands only — NEVER trigger on questions (?, علاش، كيفاش، شنوة، كيف، لماذا) or long sentences
  const hasSoundVerb =
    !questionOrLong &&
    /(?:افتح|هات|عطيني|اعطيني|جيب|شغل|اختر|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|صوت|بنك|بانك|يوزر|برفورمانس|sound|bank|user|perf|open|load|select)/i.test(
      norm
    );
  const bankMatch = !questionOrLong ? norm.match(/(?:بنك|بانك|bank)\s*(\d{1,2})/i) : null;
  const slotMatch = !questionOrLong ? norm.match(/(?:يوزر|رقم|برفورمانس|زر|user|slot|perf|#)\s*(\d{1,2})/i) : null;
  const savedPads = !questionOrLong ? loadSavedStageSoundPads() : [];

  if (bankMatch || slotMatch) {
    const requestedBank = bankMatch ? Math.max(0, Math.min(7, Number(bankMatch[1]))) : 0;
    const requestedSlot = slotMatch ? Math.max(1, Math.min(8, Number(slotMatch[1]))) : 1;

    const matchedPad = savedPads.find(
      (p) =>
        (p.bankNumber ?? (p.page ? p.page - 1 : 0)) === requestedBank &&
        (p.performanceNumber ?? p.slotIndex + 1) === requestedSlot
    );

    if (matchedPad) {
      const info = triggerSavedPad(matchedPad, actions.activeBrand, actions.keyboardMode);
      return {
        handled: true,
        shortStatusText: isAr ? `صوت: ${matchedPad.name} ✓` : `Sound: ${matchedPad.name} ✓`,
        replyText: isAr
          ? `تم فتح صوت "${matchedPad.name}" (بنك ${info.bankNumber} · رقم ${info.performanceNumber}) وإرساله إلى ${info.modelLabel} عبر قنواته المعتمدة. تفضل بالعزف!`
          : `Loaded "${matchedPad.name}" (Bank ${info.bankNumber} · #${info.performanceNumber}) on ${info.modelLabel}. Ready to play!`,
      };
    }
  }

  let matchedByKeyword: CustomPadButton | undefined;
  const rawTokens = norm
    .replace(/(?:افتح|هات|عطيني|اعطيني|جيب|شغل\s*لي|شغل|اختر|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|صوت|من|فضلك|لو|سمحت|على|في|الاورج|open|load|select|sound|please)/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const isBareShortCommand = !questionOrLong && rawTokens.length >= 1 && rawTokens.length <= 3;

  if (rawTokens.length > 0 && (hasSoundVerb || isBareShortCommand)) {
    const fuzzyHit = fuzzyFindBestPad(rawTokens, 'sound', 0.62);
    if (fuzzyHit) {
      matchedByKeyword = fuzzyHit.pad;
    }
  }

  if (!matchedByKeyword && (hasSoundVerb || isBareShortCommand)) {
    for (const entry of SOUND_KEYWORD_MAP) {
      if (entry.regex.test(norm)) {
        matchedByKeyword = savedPads.find((p) => {
          const pName = normalizeAr(p.name);
          return entry.tokens.some((t) => pName.includes(t));
        });
        if (matchedByKeyword) break;
      }
    }
  }

  if (matchedByKeyword) {
    const info = triggerSavedPad(matchedByKeyword, actions.activeBrand, actions.keyboardMode);
    return {
      handled: true,
      shortStatusText: isAr ? `صوت: ${matchedByKeyword.name} ✓` : `Sound: ${matchedByKeyword.name} ✓`,
      replyText: isAr
        ? `تم فتح صوت "${matchedByKeyword.name}" (بنك ${info.bankNumber} · رقم ${info.performanceNumber}) وإرسال أمر التحويل إلى ${info.modelLabel} فوراً. تفضل بالعزف!`
        : `Opened "${matchedByKeyword.name}" (Bank ${info.bankNumber} · #${info.performanceNumber}) and sent it to ${info.modelLabel}.`,
    };
  }

  if (hasSoundVerb || isBareShortCommand) {
    for (const entry of SOUND_KEYWORD_MAP) {
      if (entry.regex.test(norm)) {
        const libMatch = KORG_SOUND_LIBRARY.find((s) => {
          const sEn = normalizeAr(s.nameEn);
          const sAr = normalizeAr(s.nameAr);
          return entry.tokens.some((t) => sEn.includes(t)) || entry.regex.test(sAr);
        });
        if (libMatch) {
          const routing = resolveUnifiedSoundRouting(
            loadSavedSmartModelId(),
            actions.activeBrand,
            actions.keyboardMode
          );
          const safeBank = libMatch.lsb & 0x0f;
          const safePerf = (libMatch.pc % 8) + 1;
          midiEngine.sendUnifiedSoundBurst({
            mode: routing.mode,
            modelLabel: routing.modelLabel,
            bankNumber: safeBank,
            performanceNumber: safePerf,
            soundName: libMatch.nameEn,
          });
          return {
            handled: true,
            shortStatusText: isAr ? `صوت: ${libMatch.nameAr} ✓` : `Sound: ${libMatch.nameEn} ✓`,
            replyText: isAr
              ? `تم إرسال صوت "${libMatch.nameAr}" (${libMatch.nameEn} · Bank ${safeBank} #${safePerf}) إلى الأورج بنجاح!`
              : `Sent "${libMatch.nameEn}" (Bank ${safeBank} #${safePerf}) to the keyboard!`,
          };
        }
      }
    }
  }

  // 15. Comprehensive Offline Music & Arranger Encyclopedia (Design, Models, Sets, Maintenance, Theory)
  // If user is online and asking a complex analytical/coaching/dialect question, let Online Brain handle it first (and fall back to Encyclopedia on failure)
  const isAnalyticalQuery =
    /(?:حلل|تحليل|خطة\s*تدريب|برنامج\s*تدريب|جدول\s*تمارين|قارن\s*بالتفصيل|بالتفصيل|كيفاش|علاش|شنوة|شنو|نحب\s*نعرف|اشرح\s*لي\s*اكثر|ما\s*الفرق\s*العملي|why\s|analyze|training\s*plan|practice\s*routine|step\s*by\s*step\s*plan)/i.test(
      norm
    ) || norm.split(/\s+/).length >= 9;

  if (!(actions.skipEncyclopediaWhenOnline && isAnalyticalQuery)) {
    const encyclopediaAnswer = matchEncyclopediaKnowledge(norm, isAr);
    if (encyclopediaAnswer) {
      return {
        handled: true,
        shortStatusText: isAr ? 'تمت الإجابة في الموسوعة ✓' : 'Answered from Encyclopedia ✓',
        replyText: encyclopediaAnswer,
      };
    }
  }

  return { handled: false };
}

export function matchOfflineEncyclopediaOnly(rawInput: string, lang: 'ar' | 'en'): string | null {
  const norm = normalizeAr(rawInput);
  if (!norm) return null;
  const effectiveLang = detectMessageLanguage(rawInput) || lang;
  return matchEncyclopediaKnowledge(norm, effectiveLang === 'ar');
}

/**
 * Online-Only Free Public General AI Query (Pollinations OpenAI Chat Completions + GET + Wikipedia Fallback, Zero API Key)
 */
export async function queryFreePublicGeneralAi(
  userQuestion: string,
  _lang: 'ar' | 'en',
  recentHistory: CopilotHistoryItem[] = []
): Promise<string | null> {
  const replyLang = detectMessageLanguage(userQuestion);
  const isAr = replyLang === 'ar';
  const systemPrompt = isAr
    ? 'أنت المساعد الذكي الخبير لتطبيق Maqam Stage Pro. يجب أن يكون ردك باللغة العربية الواضحة فقط (مع فهمك الكامل للهجة التونسية والدارجة المغاربية والمشرقية والفصحى). لا ترد بالإنجليزية أبداً ما دام المستخدم يسأل بالعربية (يمكن فقط كتابة مصطلح تقني قصير مثل MIDI أو SysEx عند الحاجة). قدّم إجابات دقيقة وعملية ومنظمة وبدون حشو في الموسيقى والأورج (Korg Pa / Yamaha PSR / المقامات / تصميم الصوت) وفي الأسئلة العامة.'
    : 'The user wrote in English. Reply clearly, accurately, and concisely in English only. You are an expert inside Maqam Stage Pro covering Oriental Maqam/arranger keyboards (Korg Pa, Yamaha PSR/Genos, MIDI, Sound Design) as well as general knowledge questions.';

  const historyMessages = recentHistory
    .slice(-6)
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .map((m) => ({
      role: m.sender === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.text.trim().slice(0, 900),
    }));

  // 1. Primary: Pollinations OpenAI Chat Completions POST endpoint (supports system + 6-turn memory, zero API key)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 14000);
    const chatRes = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai',
        messages: [
          { role: 'system', content: systemPrompt },
          ...historyMessages,
          { role: 'user', content: userQuestion },
        ],
        temperature: 0.65,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (chatRes.ok) {
      const contentType = chatRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await chatRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content && content.length >= 2) {
          return content;
        }
      } else {
        const rawText = (await chatRes.text()).trim();
        if (rawText && rawText.length >= 4 && !rawText.startsWith('<!DOCTYPE') && !rawText.startsWith('<html')) {
          return rawText;
        }
      }
    }
  } catch {}

  // 2. Secondary: Pollinations simple GET fallback
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    const url = `https://text.pollinations.ai/${encodeURIComponent(`${systemPrompt}\n${userQuestion}`)}?model=openai`;
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    window.clearTimeout(timer);

    if (res.ok) {
      const text = (await res.text()).trim();
      if (text && text.length >= 4 && !text.startsWith('<!DOCTYPE') && !text.startsWith('<html')) {
        return text;
      }
    }
  } catch {}

  // 3. Tertiary: Wikipedia public CORS API (ar.wikipedia.org / en.wikipedia.org)
  try {
    const wikiLang = isAr && /[\u0600-\u06FF]/.test(userQuestion) ? 'ar' : 'en';
    const searchUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      userQuestion
    )}&srlimit=1&utf8=1&format=json&origin=*`;

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const searchRes = await fetch(searchUrl, { signal: controller.signal });
    window.clearTimeout(timer);

    if (searchRes.ok) {
      const searchData = (await searchRes.json()) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const topTitle = searchData.query?.search?.[0]?.title;
      if (topTitle) {
        const summaryUrl = `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle)}`;
        const sumRes = await fetch(summaryUrl);
        if (sumRes.ok) {
          const sumData = (await sumRes.json()) as { title?: string; extract?: string };
          if (sumData.extract && sumData.extract.trim()) {
            return isAr
              ? `حسب موسوعة ويكيبيديا (${sumData.title || topTitle}):\n${sumData.extract.trim()}`
              : `Wikipedia (${sumData.title || topTitle}):\n${sumData.extract.trim()}`;
          }
        }
      }
    }
  } catch {}

  return null;
}

export function buildOfflineNonMusicMessage(lang: 'ar' | 'en'): string {
  if (lang === 'ar') {
    return 'هذا السؤال خارج مجال الموسيقى والأورج ويتطلب اتصالاً بالإنترنت للإجابة عليه. شغّل الإنترنت وسأجيبك على أي سؤال في العالم!';
  }
  return 'This question is outside music & keyboards and requires an internet connection. Connect to the internet and I can answer any question in the world!';
}

export function buildLocalFallbackHelpReply(lang: 'ar' | 'en'): string {
  if (lang === 'ar') {
    return `يمكنني مساعدتك فوراً في كل ما يخص الموسيقى والأورج:\n• تطبيق المقامات والأغاني: "بياتي لا"، "راست دو"، "سيرة الحب"، "دارت الأيام".\n• برمجة الأصوات والمؤثرات: "دمج Upper 1 2 3"، "Cutoff و Resonance"، "ماسترينغ 7-Band EQ".\n• مقارنة الموديلات والسيتات: "مقارنة Pa5X و Pa4X"، "موديلات Yamaha"، "تحويل KMP و SET".\n• صيانة الـ MIDI: "كابل OTG"، "البلوتوث BLE"، "SysEx"، أو "القنوات Ch 1..16".`;
  }
  return `I can help immediately with music & keyboards:\n• Maqamat & Songs: "Bayati A", "Rast C", "Darit El Ayam".\n• Sound Design: "Upper 1 2 3 layering", "Cutoff & Resonance", "7-Band EQ".\n• Models & Sets: "Pa5X vs Pa4X", "Yamaha PSR-A5000", "KMP/SET conversion".\n• Troubleshooting: "USB OTG", "Bluetooth BLE", "SysEx", "Ch 1..16".`;
}
