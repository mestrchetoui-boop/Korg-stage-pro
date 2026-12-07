import { CustomPadButton, NoteName } from '../types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES, KORG_SOUND_LIBRARY } from '../data/korgPresets';
import { midiEngine } from './midiEngine';
import {
  loadSavedSmartModelId,
  resolveUnifiedSoundRouting,
  getSmartModelSpec,
} from './protocolRouter';
import { KeyboardEngineMode } from './korgExtraMidi';

export interface LocalCopilotResult {
  handled: boolean;
  replyText?: string;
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

function normalizeAr(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .trim();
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

  const singleRules: Array<{ regex: RegExp; note: NoteName }> = [
    { regex: /(?:^|[\s,،.+])(?:ال?دو|c)(?=$|[\s,،.+])/i, note: 'C' },
    { regex: /(?:^|[\s,،.+])(?:ال?ري|دوكاه|d)(?=$|[\s,،.+])/i, note: 'D' },
    { regex: /(?:^|[\s,،.+])(?:ال?مي|e)(?=$|[\s,،.+])/i, note: 'E' },
    { regex: /(?:^|[\s,،.+])(?:ال?فا|جهاركاه|f)(?=$|[\s,،.+])/i, note: 'F' },
    { regex: /(?:^|[\s,،.+])(?:ال?صول|ال?سول|نوي|g)(?=$|[\s,،.+])/i, note: 'G' },
    { regex: /(?:^|[\s,،.+])(?:ال?لا|حسيني|a)(?=$|[\s,،.+])/i, note: 'A' },
    { regex: /(?:^|[\s,،.+])(?:ال?سي|عراق|b)(?=$|[\s,،.+])/i, note: 'B' },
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
  { regex: /(?:كوالا|الكوالا|kawala)/i, tokens: ['kawala', 'nay'] },
  { regex: /(?:قانون|القانون|kanun|qanun)/i, tokens: ['kanun', 'qanun'] },
  { regex: /(?:سترينغ|سترينج|وتريات|كمان|كمنجه|string|violin)/i, tokens: ['string', 'violin'] },
  { regex: /(?:اكورديون|الاكورديون|accord)/i, tokens: ['accord'] },
  { regex: /(?:بزق|البزق|bouzouk)/i, tokens: ['bouzouk'] },
  { regex: /(?:مزمار|مجوز|زورنه|mizmar|mijwiz|mejwez|zourna)/i, tokens: ['zourna', 'mejwez', 'mizmar'] },
  { regex: /(?:بيانو|البيانو|piano)/i, tokens: ['piano'] },
  { regex: /(?:ساكس|sax)/i, tokens: ['sax'] },
  { regex: /(?:ترامبت|نحاس|trumpet|brass)/i, tokens: ['trumpet', 'brass'] },
  { regex: /(?:جيتار|غيتار|guitar)/i, tokens: ['guitar'] },
  { regex: /(?:ليد|lead|triton)/i, tokens: ['lead', 'triton'] },
  { regex: /(?:اورجان|organ)/i, tokens: ['organ'] },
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

export function runBuiltInSmartCopilot(
  rawInput: string,
  actions: LocalCopilotActions
): LocalCopilotResult {
  const effectiveLang = detectMessageLanguage(rawInput);
  const isAr = effectiveLang === 'ar';
  const norm = normalizeAr(rawInput);

  if (!norm) return { handled: false };

  const questionOrLong = isQuestionOrLongInquiry(rawInput, norm);

  // If online and user asked a question or long sentence, send directly to Online AI (avoid hijacking questions with MIDI commands/sound patches)
  if (questionOrLong && actions.skipEncyclopediaWhenOnline) {
    return { handled: false };
  }

  // 1. MIDI PANIC
  if (!questionOrLong && /(?:panic|بانيك|كتم|اسكت|ايقاف\s*الصوت|نوته\s*معلقه|صوت\s*معلق|توقف\s*كل)/i.test(norm)) {
    actions.onPanic();
    return {
      handled: true,
      replyText: isAr
        ? 'تم إرسال أمر MIDI Panic (All Notes Off) على جميع القنوات (Ch 1..16) وكتم جميع النوتات العالقة فوراً.'
        : 'MIDI Panic (All Notes Off) sent across all channels (Ch 1..16). All stuck notes silenced.',
    };
  }

  // 2. Reset Tashreeq to Natural (0¢)
  if (
    /(?:طبيعي|صفر\s*(?:التشريق|المقام)|الغاء\s*التشريق|الغي\s*التشريق|ارجع\s*طبيعي|بدون\s*تشريق|reset\s*scale|natural\s*tuning|equal\s*temperament)/i.test(
      norm
    )
  ) {
    actions.onResetTashreeq();
    return {
      handled: true,
      replyText: isAr
        ? 'تمت إعادة جميع العلامات إلى الوضع الطبيعي (0¢ Equal Temperament) وإرسال التحديث للأورج.'
        : 'Scale tuning has been reset to Natural (0¢ Equal Temperament) and sent to the keyboard.',
    };
  }

  // 3. Arabic Songs -> Auto-apply Maqam + Full Playing Guide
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
        replyText: isAr
          ? `أغنية "${song.titleAr}" — ${song.artistAr}:\n• المقام: ${song.maqamAr} (الارتكاز على ${NOTE_ARABIC_NAMES[song.rootNote]?.ar || song.rootNote} ${song.rootNote})\n• التشريق المُطبّق الآن: ${scaleDescAr}\n• الإيقاع المناسب: ${song.rhythmAr}\n• الصوت المقترح: ${song.soundAr}\n• طريقة العزف: ${song.howToPlayAr}`
          : `"${song.titleAr}" (${song.artistAr}): Maqam ${song.maqamAr} on ${song.rootNote}. Rhythm: ${song.rhythmAr}. Recommended sound: ${song.soundAr}.`,
      };
    }
  }

  // 4. Explicit Maqam Request (e.g., "بياتي لا", "راست فا", "صبا صول")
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
          replyText: isAr
            ? `تم ضبط مقام ${maqam.nameAr} على درجة ${tonicLabelAr}.\n• ${maqam.describeNoQuarterAr || ''}\n• معلومة العزف: ${maqam.theoryTipsAr}`
            : `Activated ${maqam.nameEn} on ${tonic}. ${maqam.describeNoQuarterEn || ''}`,
        };
      }

      actions.onApplyMaqam(quarterNotes, `${maqam.nameAr} ${NOTE_ARABIC_NAMES[tonic]?.ar || tonic}`);
      return {
        handled: true,
        replyText: isAr
          ? `تم تفعيل مقام ${maqam.nameAr} على درجة ${tonicLabelAr} وإرسال أوامر التشريق للأورج:\n• النوتات المشرّقة (-50¢): ${formatNotesAr(quarterNotes)}\n• معلومة العزف: ${maqam.theoryTipsAr}\nتفضل بالعزف!`
          : `Applied ${maqam.nameEn} (${tonic}) tuning to the keyboard:\n• Quarter-toned (-50¢): ${formatNotesEn(quarterNotes)}. Enjoy playing!`,
      };
    }
  }

  // 5. Individual Quarter-Tone Tuning Request ("شرق المي والسي", "ربع تون على اللا")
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
          replyText: isAr
            ? 'تم إلغاء التشريق وإعادة الميزان للوضع الطبيعي (0¢).'
            : 'Removed quarter-tone tuning; keyboard reset to Natural (0¢).',
        };
      }

      actions.onApplyMaqam(nextNotes, nextNotes.join(' + '));
      return {
        handled: true,
        replyText: isAr
          ? `تم ضبط التشريق الفوري وإرساله للأورج:\n• النوتات المشرّقة (-50¢): ${formatNotesAr(nextNotes)}\nتفضل بالعزف!`
          : `Applied quarter-tone (-50¢) to: ${formatNotesEn(nextNotes)}.`,
      };
    }
  }

  // 6. Sound / Bank / User Selection ("افتح صوت ناي", "بنك 1 يوزر 3", "STRING 1")
  // Strictly short direct commands only — NEVER trigger on questions (?, علاش، كيفاش، شنوة، كيف، لماذا) or long sentences
  const hasSoundVerb =
    !questionOrLong &&
    /(?:افتح|هات|شغل|اختر|حط|بدل|غير|صوت|بنك|بانك|يوزر|برفورمانس|sound|bank|user|perf|open|load|select)/i.test(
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
        replyText: isAr
          ? `تم فتح صوت "${matchedPad.name}" (بنك ${info.bankNumber} · رقم ${info.performanceNumber}) وإرساله إلى ${info.modelLabel} عبر قنواته المعتمدة. تفضل بالعزف!`
          : `Loaded "${matchedPad.name}" (Bank ${info.bankNumber} · #${info.performanceNumber}) on ${info.modelLabel}. Ready to play!`,
      };
    }
  }

  let matchedByKeyword: CustomPadButton | undefined;
  const rawTokens = norm
    .replace(/(?:افتح|هات|شغل|اختر|حط|بدل|غير|صوت|من|فضلك|لو|سمحت|على|في|الاورج|open|load|select|sound|please)/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (rawTokens.length > 0 && hasSoundVerb) {
    matchedByKeyword = savedPads.find((p) => {
      const pName = normalizeAr(p.name);
      return rawTokens.some((tok) => pName.includes(tok));
    });
  }

  if (!matchedByKeyword && hasSoundVerb) {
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
      replyText: isAr
        ? `تم فتح صوت "${matchedByKeyword.name}" (بنك ${info.bankNumber} · رقم ${info.performanceNumber}) وإرسال أمر التحويل إلى ${info.modelLabel} فوراً. تفضل بالعزف!`
        : `Opened "${matchedByKeyword.name}" (Bank ${info.bankNumber} · #${info.performanceNumber}) and sent it to ${info.modelLabel}.`,
    };
  }

  if (hasSoundVerb) {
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
            replyText: isAr
              ? `تم إرسال صوت "${libMatch.nameAr}" (${libMatch.nameEn} · Bank ${safeBank} #${safePerf}) إلى الأورج بنجاح!`
              : `Sent "${libMatch.nameEn}" (Bank ${safeBank} #${safePerf}) to the keyboard!`,
          };
        }
      }
    }
  }

  // 7. Comprehensive Offline Music & Arranger Encyclopedia (Design, Models, Sets, Maintenance, Theory)
  // If user is online and asking a complex analytical/coaching/dialect question, let Online Brain handle it first (and fall back to Encyclopedia on failure)
  const isAnalyticalQuery =
    /(?:حلل|تحليل|خطة\s*تدريب|برنامج\s*تدريب|جدول\s*تمارين|قارن\s*بالتفصيل|بالتفصيل|كيفاش|علاش|شنوة|شنو|نحب\s*نعرف|اشرح\s*لي\s*اكثر|ما\s*الفرق\s*العملي|why\s|analyze|training\s*plan|practice\s*routine|step\s*by\s*step\s*plan)/i.test(
      norm
    ) || norm.split(/\s+/).length >= 9;

  if (!(actions.skipEncyclopediaWhenOnline && isAnalyticalQuery)) {
    const encyclopediaAnswer = matchEncyclopediaKnowledge(norm, isAr);
    if (encyclopediaAnswer) {
      return { handled: true, replyText: encyclopediaAnswer };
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
