import { CustomPadButton, NoteName } from '../types';
import { queryGeminiDirectClient } from './geminiDirectClient';
import {
  NOTE_NAMES,
  NOTE_ARABIC_NAMES,
  buildAll16x40SoundBankDefaults,
  getSoundBankDisplayName,
} from '../data/korgPresets';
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
  restoreDefaultFxAndAudio,
  getMidiControlSuiteState,
} from './midiControlSuite';
import {
  MASTERING_STORAGE_KEYS,
  MasteringState,
  createDefaultMasteringState,
} from './masteringMidi';
import { bleMidiService } from './bleMidiService';
import { autoBassEngine } from './autoBassEngine';

import {
  normalizeAr,
  normalizeLooseAr,
  phoneticCorrectArabic,
  getNextOrPrevSoundPad,
  getActiveOpenBankPage,
  parseExplicitTargetBankFromText,
  searchPadsWithBankLock,
  findBestSoundPadGlobally,
  IndexedStageEntry,
} from './smartVoiceIndex';
import { midiSentinelService, DISMISS_SENTINEL_EVENT } from './midiSentinelService';
import {
  getActiveLoadedKorgSet,
  indexLoadedKorgSetCatalog,
  exportCopilotSetItemAsZip,
  formatFileSize,
  IndexedCopilotSetItem,
  IndexedSetCatalog,
  CopilotSetExportResult,
} from './korgSetEngine';

export type CopilotDownloadPackPayload = CopilotSetExportResult;

export interface CopilotChoiceOption {
  id: string;
  label: string; // "[الاسم — اسم البنك]"
  kind: 'sound' | 'style' | 'set_item';
  pad?: CustomPadButton;
  setItem?: IndexedCopilotSetItem;
}

export interface ApplyMaqamActionPayload {
  nameAr: string;
  quarterNotes: NoteName[];
  isNatural?: boolean;
}

export interface LocalCopilotResult {
  handled: boolean;
  replyText?: string;
  shortStatusText?: string;
  choiceOptions?: CopilotChoiceOption[];
  applyMaqamAction?: ApplyMaqamActionPayload;
  downloadPack?: CopilotDownloadPackPayload;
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
  activeTab?: string;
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
  | 'nawa_athar'
  | 'dhil'
  | 'mazmoum'
  | 'isbaein'
  | 'fezzani';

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
      if (root === 'D') return ['E'];
      return [second];
    },
    theoryTipsAr:
      'نوتات بياتي الري (Re): ري - مي نصف بيمول (Mi -50¢) - فا - صول - لا - سي بيمول (Bb، طبيعية بدون ربع تون) - دو - ري. أشهر إيقاعاته: المقسوم، البلدي، والصعيدي.',
  },
  {
    family: 'dhil',
    keywords: /(?:ذيل|الذيل|الرصد\s*التونسي|رصد\s*تونسي|رصد\s*الذيل|dhil|rasd\s*tounsi|rased\s*tounsi)/i,
    defaultRoot: 'C',
    nameAr: 'الذيل (الرصد التونسي)',
    nameEn: 'Dhil (Tunisian Rast)',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 4), noteAtSemitone(rIdx + 11)];
    },
    theoryTipsAr:
      'طبع تونسي أصيل يرتكز على الدو وتشريقه الدقيق: Mi (-50¢) و Si (-50¢) (دو - ري - مي -50¢ - فا - صول - لا - سي -50¢ - دو)، ويُبرز في المالوف والتقاسيم التونسية.',
  },
  {
    family: 'mazmoum',
    keywords: /(?:مزموم|المزموم|mazmoum|mazmum)/i,
    defaultRoot: 'F',
    nameAr: 'المزموم التونسي',
    nameEn: 'Mazmoum',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'طبع المزموم التونسي خالٍ من الربع تون: كل العلامات طبيعية (0¢).',
    describeNoQuarterEn: 'Tunisian Mazmoum uses natural notes only (0¢, no quarter-tones).',
    theoryTipsAr:
      'طبع تونسي مبهج ومشرق يشبه العجم على الفا أو الدو، وجميع علاماته طبيعية (0¢ بدون أي تشريق).',
  },
  {
    family: 'isbaein',
    keywords: /(?:اصبعين|الاصبعين|اسبعين|الاسبعين|صبعين|isbaein|isbaain|isbain|asbaein)/i,
    defaultRoot: 'D',
    nameAr: 'الأصبعين التونسي',
    nameEn: 'Isbaein',
    computeQuarterNotes: () => [],
    describeNoQuarterAr: 'طبع الأصبعين التونسي بدون ربع تون (0¢): يرتكز على الري مع Mi بيمول و Fa# و Si بيمول.',
    describeNoQuarterEn: 'Tunisian Isbaein uses 0¢ (no quarter-tones): D - Eb - F# - G - A - Bb - C - D.',
    theoryTipsAr:
      'طبع تونسي أصيل يرتكز على الدوكاه (ري) بنوتات: ري - مي بيمول (Eb) - فا دييز (F#) - صول - لا - سي بيمول (Bb) - دو - ري، بدون ربع تون (0¢).',
  },
  {
    family: 'fezzani',
    keywords: /(?:فزاني|الفزاني|fezzani|fazzani)/i,
    defaultRoot: 'D',
    nameAr: 'الفزاني التونسي',
    nameEn: 'Fezzani',
    computeQuarterNotes: (root) => {
      const rIdx = NOTE_SEMITONE_INDEX[root];
      return [noteAtSemitone(rIdx + 2)];
    },
    theoryTipsAr:
      'طبع شعبي وصحراوي تونسي أصيل يعتمد أساساً على تشريق المي (-50¢) مع نكهة بياتية شجية وقوية.',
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
      'راست الدو (Do): دو - ري - مي نصف بيمول (Mi -50¢) - فا - صول - لا - سي نصف بيمول (Si -50¢) - دو.',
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
      'سيكاه (على Mi نصف بيمول): Mi -50¢ و Si -50¢؛ يجمع بين الرقة والطرب الأصيل على العود والكمان والناي.',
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
      'فرع طربي من عائلة السيكاه يجمع جنس سيكاه على القرار (Mi -50¢) وجنس حجاز على الدرجة الثالثة.',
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
      'نوتات صبا الري (Re): ري - مي نصف بيمول (Mi -50¢) - فا طبيعية (F) - صول بيمول (Gb) - لا - سي بيمول (Bb) - دو - ري.',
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
      'يمزج جنس راست على القرار (Mi -50¢) مع جنس حجاز على الدرجة الخامسة (صول - لا بيمول - سي - دو).',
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
      'نوتات حجاز الري (Re): ري - مي بيمول (Eb) - فا دييز (F#) - صول - لا - سي بيمول (Bb) - دو - ري — بدون أي ربع تون (0¢).',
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
      'نوتات كرد الري (Re): ري - مي بيمول (Eb) - فا - صول - لا - سي بيمول (Bb) - دو - ري — بدون أي ربع تون (0¢).',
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
      'نوتات نهاوند الدو (Do): دو - ري - مي بيمول (Eb) - فا - صول - لا بيمول (Ab) - سي/سي بيمول - دو — بدون ربع تون (0¢).',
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
      'نوتات العجم (على السي بيمول أو الدو): كل العلامات طبيعية بدون ربع تون (0¢).',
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
      'يمتاز ببعدين زائدين في أوكتاف واحد (دو - ري - مي بيمول - فا دييز - صول - لا بيمول - سي - دو) بدون ربع تون (0¢).',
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
      if (Array.isArray(parsed) && parsed.length >= 640) {
        return parsed.filter((p): p is CustomPadButton => Boolean(p && typeof p === 'object' && p.name));
      }
      if (Array.isArray(parsed) && parsed.length > 0) {
        const defaults = buildAll16x40SoundBankDefaults();
        const savedMap = new Map<string, CustomPadButton>();
        parsed.forEach((p: CustomPadButton, idx: number) => {
          if (p && typeof p === 'object' && p.name) {
            const page = typeof p.page === 'number' && p.page >= 1 && p.page <= 16 ? p.page : 1;
            const slot = typeof p.slotIndex === 'number' && p.slotIndex >= 0 && p.slotIndex < 40 ? p.slotIndex : idx % 40;
            savedMap.set(`${page}:${slot}`, p);
          }
        });
        return defaults.map((def) => savedMap.get(`${def.page}:${def.slotIndex}`) || def);
      }
    }
  } catch {}
  return buildAll16x40SoundBankDefaults();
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
): { bankNumber: number; performanceNumber: number; modelLabel: string; bankPage: number; bankLabelAr: string } {
  const smartId = loadSavedSmartModelId();
  const routing = resolveUnifiedSoundRouting(smartId, activeBrand, keyboardMode);
  const bankPage = Math.max(1, Math.min(16, Number(pad.page) || (pad.bankNumber ?? 0) + 1));
  const bankNumber = pad.bankNumber ?? bankPage - 1;
  const performanceNumber = pad.performanceNumber ?? (pad.slotIndex ?? 0) + 1;
  const slotIndex = Math.max(0, Math.min(39, pad.slotIndex ?? performanceNumber - 1));
  const subPage = Math.floor(slotIndex / 8) + 1;
  const bankLabelAr = pad.bankName || getSoundBankDisplayName(bankPage, true);

  midiEngine.sendUnifiedSoundBurst({
    mode: routing.mode,
    modelLabel: routing.modelLabel,
    bankNumber,
    performanceNumber,
    soundId: pad.id,
    soundName: pad.name,
    octaveShift: pad.octave,
    smartModelId: smartId,
  });

  try {
    localStorage.setItem('korg_stage_active_sound_id', pad.id);
    localStorage.setItem('korg_stage_active_sound_bank', String(bankPage));
    localStorage.setItem('korg_stage_active_sound_subpage', String(subPage));
    window.dispatchEvent(
      new CustomEvent('korg-stage-select-pad', {
        detail: { padId: pad.id, page: bankPage, slotIndex, performanceNumber },
      })
    );
  } catch {}

  return { bankNumber, performanceNumber, modelLabel: routing.modelLabel, bankPage, bankLabelAr };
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

export interface LiveAppStateSnapshot {
  activeTab: string;
  activeTabLabelAr: string;
  activeTabLabelEn: string;
  midiConnected: boolean;
  midiTransport: string;
  connectedDeviceName: string;
  sysexEnabled: boolean;
  rxMessages: number;
  channels: {
    upper1: number;
    upper2: number;
    upper3: number;
    lower: number;
    arranger: number;
  };
  activeSoundName: string;
  activeSoundBank: string;
  activeStyleName: string;
  activeStylePage: string;
  transpose: number;
  octave: number;
  tempoBpm: number;
  cutoff: number;
  resonance: number;
  mixerTracks: Array<{
    id: string;
    label: string;
    volumePct: number;
    muted: boolean;
    pan: number;
  }>;
  mastering: {
    activePresetId: string;
    masterEqEnabled: boolean;
    maxxEnabled: boolean;
    maxxBass: number;
    maxxTreble: number;
    maxxStereo: number;
    maxxReverb: number;
    maxxVolume: number;
    outputDb: number;
    limiterEnabled: boolean;
    bands: Array<{ freqHz: number; gainDb: number; q: number; enabled: boolean }>;
  };
}

const TAB_LABELS: Record<string, { ar: string; en: string }> = {
  stage: { ar: 'شاشة المسرح الرئيسية (Stage)', en: 'Main Stage Screen' },
  tashreeq: { ar: 'صفحة التشريق والمقامات (Tashreeq)', en: 'Quarter-Tone Scale Page' },
  pitch: { ar: 'شاشة البتش والموديليشن (Pitch Ribbon)', en: 'Pitch & Modulation Page' },
  karaoke: { ar: 'شاشة الكاريوكي وعزل الصوت (Karaoke)', en: 'Karaoke & Vocal Remover' },
  bass: { ar: 'الباص التلقائي واستوديو الصولو (Solo & Bass)', en: 'Auto-Bass & Solo Studio' },
  breath: { ar: 'حساس الدوم والنفخ (Doum & Breath Sensor)', en: 'Doum & Breath Sensor' },
  effects: { ar: 'شاشة الماسترينغ الاحترافية (MAXX AUDIO / 7-Band EQ)', en: 'GLOBAL Mastering Suite (MAXX AUDIO / 7-Band EQ)' },
  pa_manager: { ar: 'مدير السيتات والأصوات (Pa Manager)', en: 'Pa Manager (.SET/.KMP)' },
  settings: { ar: 'إعدادات الـ MIDI والتحديثات (Settings)', en: 'MIDI & System Settings' },
};

function readMasteringSnapshot(): MasteringState & { activePresetId: string } {
  const def = createDefaultMasteringState();
  let activePresetId = 'default_preset';
  try {
    activePresetId = localStorage.getItem(MASTERING_STORAGE_KEYS.ACTIVE_PRESET) || 'default_preset';
    const raw = localStorage.getItem(MASTERING_STORAGE_KEYS.STATE);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MasteringState>;
      if (Array.isArray(parsed.bands) && parsed.bands.length === 7 && parsed.maxxAudio) {
        return {
          activePresetId,
          masterEqEnabled: parsed.masterEqEnabled ?? true,
          bands: parsed.bands.map((b, i) => ({
            ...def.bands[i],
            ...b,
            defaultFreqHz: def.bands[i].defaultFreqHz,
          })),
          maxxAudio: { ...def.maxxAudio, ...parsed.maxxAudio },
        };
      }
    }
  } catch {}
  return { ...def, activePresetId };
}

export function collectLiveAppStateSnapshot(activeTabOverride?: string): LiveAppStateSnapshot {
  let resolvedTab = activeTabOverride || 'stage';
  if (!activeTabOverride && typeof window !== 'undefined') {
    try {
      resolvedTab =
        sessionStorage.getItem('korg_active_tab') ||
        localStorage.getItem('korg_active_tab') ||
        'stage';
    } catch {}
  }
  const tabMeta = TAB_LABELS[resolvedTab] || { ar: resolvedTab, en: resolvedTab };

  const usbConnected = midiEngine.hasConnectedOutput();
  const bleConnected = bleMidiService.isConnected();
  const midiConnected = usbConnected || bleConnected;
  const connectedDeviceName =
    midiEngine.getSelectedOutputName() || bleMidiService.getDeviceName() || 'None';
  const midiTransport = usbConnected
    ? 'USB / OTG / CoreMIDI'
    : bleConnected
      ? 'Bluetooth BLE MIDI'
      : 'Disconnected (Internal Audio / Simulation)';

  const savedSounds = loadSavedStageSoundPads();
  const savedStyles = loadSavedStageStylePads();
  let activeSoundId = '';
  let activeSoundBank = '';
  let activeStyleId = '';
  let activeStylePage = '';
  try {
    activeSoundId = localStorage.getItem('korg_stage_active_sound_id') || '';
    activeSoundBank = localStorage.getItem('korg_stage_active_sound_bank') || '';
    activeStyleId = localStorage.getItem('korg_stage_active_style_id') || '';
    activeStylePage = localStorage.getItem('korg_stage_active_style_bank') || '';
  } catch {}

  const activeSoundPad = savedSounds.find((p) => p.id === activeSoundId);
  const activeStylePad = savedStyles.find((p) => p.id === activeStyleId);

  const suite = getMidiControlSuiteState();
  const mastering = readMasteringSnapshot();

  return {
    activeTab: resolvedTab,
    activeTabLabelAr: tabMeta.ar,
    activeTabLabelEn: tabMeta.en,
    midiConnected,
    midiTransport,
    connectedDeviceName,
    sysexEnabled: midiEngine.isSysExEnabled(),
    rxMessages: midiEngine.getRxStats().rxMessages,
    channels: midiEngine.getChannels(),
    activeSoundName: activeSoundPad?.name || (activeSoundId ? activeSoundId : 'None'),
    activeSoundBank: activeSoundPad
      ? `Bank ${activeSoundPad.bankNumber ?? (activeSoundPad.page ? activeSoundPad.page - 1 : 0)} #${activeSoundPad.performanceNumber ?? (activeSoundPad.slotIndex ?? 0) + 1}`
      : activeSoundBank
        ? `Page ${activeSoundBank}`
        : 'None',
    activeStyleName: activeStylePad?.name || (activeStyleId ? activeStyleId : 'None'),
    activeStylePage: activeStylePad
      ? `Page ${activeStylePad.page ?? 1} #${(activeStylePad.slotIndex ?? 0) + 1}`
      : activeStylePage
        ? `Page ${activeStylePage}`
        : 'None',
    transpose: suite.transpose,
    octave: suite.octave,
    tempoBpm: suite.tempoBpm,
    cutoff: suite.cutoff,
    resonance: suite.resonance,
    mixerTracks: (Object.keys(suite.tracks) as MixerTrackId[]).map((id) => {
      const tr = suite.tracks[id];
      return {
        id,
        label: tr.labelEn,
        volumePct: Math.round((tr.volume / 127) * 100),
        muted: tr.muted,
        pan: tr.pan,
      };
    }),
    mastering: {
      activePresetId: mastering.activePresetId,
      masterEqEnabled: mastering.masterEqEnabled,
      maxxEnabled: mastering.maxxAudio.enabled,
      maxxBass: mastering.maxxAudio.maxxBass,
      maxxTreble: mastering.maxxAudio.maxxTreble,
      maxxStereo: mastering.maxxAudio.maxxStereo,
      maxxReverb: mastering.maxxAudio.maxxReverb,
      maxxVolume: mastering.maxxAudio.maxxVolume,
      outputDb: mastering.maxxAudio.outputDb,
      limiterEnabled: mastering.maxxAudio.limiterEnabled,
      bands: mastering.bands.map((b) => ({
        freqHz: b.freqHz,
        gainDb: b.gainDb,
        q: b.q,
        enabled: b.enabled,
      })),
    },
  };
}

function buildFullAppBlueprintReply(isAr: boolean): string {
  if (isAr) {
    return [
      'أهلاً بك في Maqam Stage Pro — المنصة الموسيقية العالمية الاحترافية للعزف الحي على المسرح للموسيقيين والعازفين حول العالم، والداعمة لموديلات Korg (Pa3X, Pa4X, Pa5X, Pa600, Pa700, Pa1000, Kronos) وYamaha (PSR-A5000, Genos, SX).',
      '',
      'إليك النظرة الشاملة على جميع أقسام ومحركات المنصة:',
      '1. محرك الاتصال المزدوج والطبيب الاستباقي للـ MIDI: يدعم USB OTG و Bluetooth BLE MIDI وجسر iOS CoreMIDI مع توزيع آمن على القنوات (Ch 1..16)، ويراقب الكابل واستجابة الأورج تلقائياً لتقديم الإرشاد الفوري دون المساس بالإعدادات.',
      '2. شاشة المسرح والتشريق والبتش (Stage & Scale Engine): تشريق شرقي وتونسي وعالمي دقيق بالسنت (-50¢) للمقامات والطبوع (البياتي، الرست، السيكاه، الحجاز، الصبا، النهاوند، الكرد، العجم، الذيل، المزموم، الأصبعين، الفزاني)، مع شريط Pitch Ribbon وأزرار الأصوات والإيقاعات وزر Restore FX (رجعلي ليفي).',
      '3. شاشة الماسترينغ الاحترافية (GLOBAL: MAXX AUDIO / MAXX EQ): معادل صوتي 7 نطاقات (43Hz, 76Hz, 215Hz, 575Hz, 2734Hz, 6502Hz, 15464Hz) بتحكم Gain (-12dB..+12dB) و Q مع MAXX Bass/Treble/Stereo/Reverb/Limiter وإرسال مباشر للأورج عبر SysEx / NRPN.',
      '4. استوديو الصولو، حساس الدوم، الكاريوكي، Setlist والتحديث السحابي (OTA): تسجيل MIDI و WAV مع مزامنة الإيقاع، كاريوكي بنافذة عائمة (PiP)، مدير السيتات (.SET/.KMP)، والحارس الصامت.',
    ].join('\n');
  }
  return [
    'Welcome to Maqam Stage Pro — the global professional live stage platform built for musicians and keyboardists worldwide, supporting Korg (Pa3X–Pa5X, Pa600–Pa1000, Kronos) and Yamaha (PSR-A5000, Genos, SX).',
    '1. Dual MIDI Engine + Proactive Sentinel: USB OTG, BLE MIDI & iOS CoreMIDI across protected Ch 1..16 with automatic cable/response monitoring.',
    '2. Stage, Scale & Pitch: Cent-accurate Arabic, Tunisian & world Maqamat/Tubu (-50¢), Pitch Ribbon, programmable Sound/Style banks, and Restore FX.',
    '3. GLOBAL Mastering Suite (MAXX AUDIO / 7-Band EQ): Parametric bands at 43Hz, 76Hz, 215Hz, 575Hz, 2734Hz, 6502Hz, 15464Hz (-12dB..+12dB, Q) + SysEx/NRPN transmission.',
    '4. Solo Studio, Doum Sensor, Karaoke PiP, Pa Manager (.SET/.KMP), Setlist & Cloud OTA updates.',
  ].join('\n');
}

function matchEncyclopediaKnowledge(
  norm: string,
  isAr: boolean,
  activeTab?: string,
  activeQuarterNotes?: NoteName[]
): string | null {
  // 0. Omniscient Live App State Inspector & Full System Blueprint (Read-Only)
  if (
    /(?:ما\s*تعرف\s*(?:علي|عن)\s*(?:ال)?تطبيق|ماء\s*تعرف\s*(?:علي|عن)\s*(?:ال)?تطبيق|ماذا\s*تعرف\s*(?:علي|عن)\s*(?:ال)?تطبيق|شنو(?:ه)?\s*تعرف\s*(?:علي|عن)\s*(?:ال)?تطبيق|عرفني\s*(?:ب|علي)\s*(?:ال)?تطبيق|اشرح(?:لي)?\s*(?:كل\s*)?(?:ال)?ميزات|اشرح(?:لي)?\s*(?:ال)?مميزات|كل\s*ميزات|ميزات\s*(?:ال)?تطبيق|مميزات\s*(?:ال)?تطبيق|معماريه\s*التطبيق|اقسام\s*التطبيق|ما\s*(?:هو|هي)\s*(?:هذا\s*)?(?:ال)?تطبيق|تعرف\s*(?:علي|عن)\s*(?:ال)?تطبيق|app\s*features|explain\s*(?:the\s*)?features|what\s*do\s*you\s*know\s*about\s*(?:the\s*)?app|system\s*blueprint|maqam\s*stage\s*pro)/i.test(
      norm
    )
  ) {
    return buildFullAppBlueprintReply(isAr);
  }

  if (
    /(?:الاصوات\s*(?:المسجله|المبرمجه|المحفوظه|عندي)|شنوه\s*الاصوات|ما\s*هي\s*الاصوات|قائمه\s*الاصوات|my\s*sounds|saved\s*sounds|programmed\s*sounds)/i.test(
      norm
    )
  ) {
    const pads = loadSavedStageSoundPads();
    if (pads.length === 0) {
      return isAr
        ? 'لا توجد أصوات مخصصة محفوظة في أزرار المسرح حالياً (قائمة المستخدم فارغة، ويمكنك برمجة أي زر من شاشة المسرح).'
        : 'You currently have no custom Sound Pads programmed on the Stage screen.';
    }
    const snap = collectLiveAppStateSnapshot(activeTab);
    const listText = pads
      .slice(0, 32)
      .map((p) => `• ${p.name} (Bank ${p.bankNumber ?? (p.page ? p.page - 1 : 0)} · #${p.performanceNumber ?? (p.slotIndex ?? 0) + 1})`)
      .join('\n');
    return isAr
      ? `الأصوات المبرمجة حالياً في أزرار المسرح (${pads.length} صوت) — الصوت النشط الآن: "${snap.activeSoundName}":\n${listText}`
      : `Your programmed Stage Sound Pads (${pads.length}) — Active: "${snap.activeSoundName}":\n${listText}`;
  }

  if (
    /(?:الايقاعات\s*(?:المسجله|المبرمجه|المحفوظه|عندي)|شنوه\s*الايقاعات|ما\s*هي\s*الايقاعات|my\s*styles|saved\s*styles)/i.test(
      norm
    )
  ) {
    const styles = loadSavedStageStylePads();
    if (styles.length === 0) {
      return isAr
        ? 'لا توجد إيقاعات مبرمجة في أزرار الإيقاعات حالياً.'
        : 'No custom Style/Rhythm Pads are currently programmed.';
    }
    const snap = collectLiveAppStateSnapshot(activeTab);
    const listText = styles
      .slice(0, 32)
      .map((p) => `• ${p.name} (صفحة ${p.page ?? 1} · #${(p.slotIndex ?? 0) + 1})`)
      .join('\n');
    return isAr
      ? `الإيقاعات المبرمجة حالياً (${styles.length}) — الإيقاع النشط: "${snap.activeStyleName}":\n${listText}`
      : `Your programmed Style Pads (${styles.length}) — Active: "${snap.activeStyleName}":\n${listText}`;
  }

  if (
    /(?:علاش\s*الصوت\s*ناقص|لماذا\s*الصوت\s*(?:ناقص|منخفض|ضعيف)|الصوت\s*(?:ناقص|ضعيف|منخفض)|why\s*(?:is\s*)?(?:sound|volume)\s*low|حاله\s*التطبيق|الوضع\s*الحالي|شنوه\s*الصفحه\s*المفتوحه|حاله\s*الماسترينغ|تقرير\s*الحاله)/i.test(
      norm
    )
  ) {
    const snap = collectLiveAppStateSnapshot(activeTab);
    const issuesAr: string[] = [];
    const mutedTracks = snap.mixerTracks.filter((t) => t.muted || t.volumePct < 25);
    if (!snap.midiConnected) {
      issuesAr.push('• كابل الـ MIDI / البلوتوث غير متصل حالياً (التطبيق يعمل على الصوت الداخلي).');
    }
    if (mutedTracks.length > 0) {
      issuesAr.push(
        `• مستويات منخفضة أو مكتومة في الميكسر: ${mutedTracks
          .map((t) => `${t.label} (${t.muted ? 'مكتوم' : `${t.volumePct}%`})`)
          .join('، ')}.`
      );
    }
    if (snap.mastering.maxxVolume < 35 || snap.mastering.outputDb < -2) {
      issuesAr.push(
        `• إعدادات الماسترينغ منخفضة: Maxx Volume = ${snap.mastering.maxxVolume}% و Output = ${snap.mastering.outputDb}dB.`
      );
    }
    if (snap.cutoff < 40) {
      issuesAr.push(`• فلتر Cutoff منخفض (${snap.cutoff}/127)، مما يكتم حدة ووضوح الصوت.`);
    }
    const upper1Track = snap.mixerTracks.find((t) => t.id === 'upper1');
    const qDescAr =
      activeQuarterNotes && activeQuarterNotes.length > 0
        ? activeQuarterNotes.map((n) => `${n} (-50¢)`).join('، ')
        : 'طبيعي 0¢';

    if (isAr) {
      return [
        `فحص الحالة الحية للتطبيق (قراءة فقط دون تغيير أي إعداد):`,
        `• الصفحة المفتوحة: ${snap.activeTabLabelAr}`,
        `• اتصال الـ MIDI: ${snap.midiConnected ? `متصل (${snap.midiTransport} -> ${snap.connectedDeviceName})` : 'غير متصل'} · SysEx: ${snap.sysexEnabled ? 'مفعّل' : 'غير مفعّل'}`,
        `• الصوت النشط: ${snap.activeSoundName} (${snap.activeSoundBank}) · التشريق النشط: ${qDescAr}`,
        `• الميكسر والماسترينغ: Upper 1 = ${upper1Track?.muted ? 'مكتوم' : `${upper1Track?.volumePct ?? 85}%`} · Preset = ${snap.mastering.activePresetId} · MaxxVol = ${snap.mastering.maxxVolume}% · Cutoff = ${snap.cutoff}/127`,
        issuesAr.length > 0
          ? `أسباب محتملة لنقص/ضعف الصوت:\n${issuesAr.join('\n')}`
          : '• جميع مستويات الميكسر والماسترينغ والفلتر في نطاق سليم ولا يوجد كتم، راجع مستوى Master Volume في الأورج أو السماعات.',
      ].join('\n');
    }
    return [
      `Live Read-Only App Inspection:`,
      `• Active Tab: ${snap.activeTabLabelEn}`,
      `• MIDI: ${snap.midiConnected ? `Connected (${snap.connectedDeviceName})` : 'Disconnected'} · SysEx: ${snap.sysexEnabled ? 'ON' : 'OFF'}`,
      `• Active Sound: ${snap.activeSoundName} · Upper 1: ${upper1Track?.muted ? 'MUTED' : `${upper1Track?.volumePct ?? 85}%`} · MaxxVol: ${snap.mastering.maxxVolume}% · Cutoff: ${snap.cutoff}/127`,
    ].join('\n');
  }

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

  if (/(?:طبع|طبوع|تونس|الذيل|الرصد\s*التونسي|المزموم|الاصبعين|الاسبعين|الفزاني)/i.test(norm) && !/(?:افتح|شغل|حط|طبق|شرق)\s*(?:ال)?(?:ذيل|مزموم|اصبعين|فزاني|رصد)/i.test(norm)) {
    return isAr
      ? `الطبوع التونسية الدقيقة (بدون هلوسة موسيقية):\n• الذيل / الرصد التونسي: Mi (-50¢) و Si (-50¢).\n• المزموم: كل العلامات طبيعية (0¢ بدون ربع تون).\n• الأصبعين: Mi بيمول (Eb) و Fa# و Si بيمول (Bb) بدون ربع تون (0¢).\n• الفزاني: Mi (-50¢).`
      : `Exact Tunisian Tubu:\n• Dhil / Rast Tounsi: Mi (-50¢) & Si (-50¢).\n• Mazmoum: all natural (0¢).\n• Isbaein: Eb, F#, Bb (0¢).\n• Fezzani: Mi (-50¢).`;
  }

  if (/(?:نوتات|علامات|سلم|مكونات|شرح|ما\s*هو)\s*(?:مقام|طبع)?/i.test(norm)) {
    const matchedMaqam = MAQAM_DEFS.find((m) => m.keywords.test(norm));
    if (matchedMaqam) {
      return isAr
        ? `${matchedMaqam.nameAr}: ${matchedMaqam.theoryTipsAr}`
        : `${matchedMaqam.nameEn}: ${matchedMaqam.describeNoQuarterEn || `Quarter-tone notes (-50¢): ${matchedMaqam.computeQuarterNotes(matchedMaqam.defaultRoot).join(', ')}`}`;
    }
  }

  if (/(?:تشريق|المقامات|تعلم\s*المقام|ما\s*هو\s*المقام|نظريه\s*الموسيقي|اجناس|ربع\s*تون)/i.test(norm)) {
    return isAr
      ? `المرجع العلمي الدقيق للمقامات والطبوع التونسية:\n• البياتي (Re): Mi -50¢ و Si بيمول.\n• الرست (Do) والسيكاه (Mi -50¢) والذيل/الرصد التونسي: Mi -50¢ و Si -50¢.\n• الصبا (Re): Mi -50¢، Fa طبيعية، Sol بيمول (Gb)، Si بيمول.\n• الفزاني: Mi -50¢.\n• الحجاز (Re: Eb, F#, Bb) والكرد (Re: Eb, Bb) والنهاوند (Do: Eb, Ab) والعجم والمزموم والأصبعين (Eb, F#, Bb): كلها خالية من الربع تون (0¢).`
      : `Exact Arabic Maqamat & Tunisian Tubu:\n• Quarter-tone (-50¢): Bayati (Mi -50, Bb), Rast/Sikah/Dhil (Mi -50, Si -50), Saba (Mi -50, F, Gb, Bb), Fezzani (Mi -50).\n• Equal temperament (0¢): Hijaz (Eb, F#, Bb), Kurd (Eb, Bb), Nahawand (Eb, Ab), Ajam, Mazmoum, Isbaein (Eb, F#, Bb).`;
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

export function isInquiryOrQuestionIntent(rawInput: string, normInput?: string): boolean {
  const norm = normInput ?? normalizeAr(phoneticCorrectArabic(rawInput));
  if (!norm) return false;
  if (/[?؟]/.test(rawInput)) return true;

  return /(?:^|\s)(?:ما\s*تعرف|ماء\s*تعرف|ماذا\s*تعرف|وش\s*تعرف|ايش\s*تعرف|شنو(?:ه)?\s*تعرف|تعرف\s*(?:علي|عن)|تحدث\s*عن|عرفني|علاش|علاه|كيفاش|شنوة|شنو|شكون|وين|وقتاش|قداش|كيف|لماذا|ماذا|هل|كم|متى|متي|أين|اين|ما\s*هو|ما\s*هي|ما\s*الفرق|ما\s*معن[يى]|احكي(?:لي)?|فسر(?:لي)?|اشرح(?:لي)?|شرح(?:لي)?|قولي|قل\s*لي|ميزات|مميزات|why|how|what|which|when|where|explain|describe|compare|difference|tell\s*me|can\s*you|could\s*you|features)(?=\s|$|[؟?])/i.test(
    norm
  );
}

export function isQuestionOrLongInquiry(rawInput: string, normInput?: string): boolean {
  const norm = normInput ?? normalizeAr(phoneticCorrectArabic(rawInput));
  if (!norm) return false;
  if (isInquiryOrQuestionIntent(rawInput, norm)) return true;

  const meaningfulWords = norm
    .replace(/(?:من\s*فضلك|لو\s*سمحت|يعطيك\s*الصحه|please)/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return meaningfulWords.length > 5;
}

/**
 * Strict Command Filter:
 * Blocks ANY sound, mixer, maqam, or button execution unless the message contains
 * a direct explicit imperative verb and is NOT an inquiry/question.
 */
export function hasExplicitExecutionCommand(rawInput: string, normInput?: string): boolean {
  const norm = normInput ?? normalizeAr(phoneticCorrectArabic(rawInput));
  if (!norm) return false;

  // Never execute hardware/UI commands on questions, explanations, or app-info inquiries
  if (isInquiryOrQuestionIntent(rawInput, norm)) {
    return false;
  }

  const hasArabicImperative =
    /(?:^|\s)(?:ارفع|علي|علّي|زيد|زود|اخفض|انقص|نقص|وطي|نزل|خفف|قلل|افتح|شغل|شغّل|ابدا|ابدأ|اوقف|وقف|ايقاف|اطفي|اطفئ|اضبط|ضع|حط|خلي|اجعل|رجع|رجعلي|رجّع|رجعي|استعد|استعادة|استرجع|طبق|طبّق|فعل|فعّل|شرق|شرّق|اكتم|كتم|فك\s*كتم|الغي|الغ|صفر|صفّر|نظف|نظّف|بدل|بدّل|غير|غيّر|اقلب|حول|حوّل|اختر|اختار|هات|اعطيني|عطيني|جيب|سجل|سجّل|احفظ|انهي|انتقل|اذهب|وديني|روح|ادخل|دخول|تغيير|تبديل|تحويل|تفعيل|تشغيل|اغلق|اقفل|اخفي|امسح|شيل|نحي|صفي|تجاهل|بانيك|اسكت|سرع|بطئ)(?:ها|ه|ني|لي)?(?=\s|$)/i.test(
      norm
    );

  const hasRestoreOrPanicToken =
    /(?:restore\s*fx|رجعلي\s*ليفي|^\s*(?:panic|ليفي)\s*$)/i.test(norm);

  const hasEnglishImperative =
    /(?:^|\s)(?:set|change|switch|load|open|start|stop|play|mute|unmute|raise|lower|increase|decrease|adjust|apply|enable|activate|reset|restore|clear|clean|panic|record|transpose|shift|go\s*to|navigate|tune|dismiss|close|hide)(?=\s|$)/i.test(
      norm
    );

  // Also allow short direct stage voice commands (e.g., "بياتي", "المسرح", "التشريق", "صفحة الكاريوكي", "صفحة الإعدادات", "عود")
  const wordsCount = norm.split(/\s+/).filter(Boolean).length;
  const isShortDirectStageVoice =
    wordsCount >= 1 &&
    wordsCount <= 4 &&
    !isQuestionOrLongInquiry(rawInput, norm) &&
    (/(?:^|\s)(?:صفحه|مسرح|رئيسيه|تشريق|مقامات|كاريوكي|كاراوكي|اعدادات|بيتش|ميكسر|ماسترينغ|ماستر|باس|مدير\s*ال?سيت|صوت|ايقاع|رتم|stage|tashreeq|karaoke|settings|pitch|mixer|mastering|bass|effects)(?=\s|$)/i.test(
      norm
    ) ||
      MAQAM_DEFS.some((m) => m.keywords.test(norm)) ||
      SOUND_KEYWORD_MAP.some((s) => s.regex.test(norm)) ||
      STYLE_ALIAS_MAP.some((s) => s.regex.test(norm)));

  return hasArabicImperative || hasRestoreOrPanicToken || hasEnglishImperative || isShortDirectStageVoice;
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

function buildChoiceOptionsFromEntries(entries: IndexedStageEntry[], kind: 'sound' | 'style'): CopilotChoiceOption[] {
  return entries.map((e) => ({
    id: `${kind}_${e.pad.id}`,
    label: `[${e.exactName} — ${e.bankLabelAr}]`,
    kind,
    pad: e.pad,
  }));
}

export function executeChoiceOption(
  option: CopilotChoiceOption,
  actions: LocalCopilotActions
): LocalCopilotResult {
  const isAr = actions.lang === 'ar';
  if (!option.pad) {
    return { handled: false };
  }
  if (option.kind === 'style') {
    triggerSavedStylePad(option.pad, true);
    const pageNum = option.pad.page ?? 1;
    return {
      handled: true,
      shortStatusText: isAr ? `إيقاع: ${option.pad.name} ✓` : `Style: ${option.pad.name} ✓`,
      replyText: isAr
        ? `تم تشغيل إيقاع "${option.pad.name}" (بنك الإيقاعات ${pageNum}) وإرساله للأورج.`
        : `Selected and started Style "${option.pad.name}" (Bank ${pageNum}).`,
    };
  }
  const info = triggerSavedPad(option.pad, actions.activeBrand, actions.keyboardMode);
  return {
    handled: true,
    shortStatusText: isAr ? `صوت: ${option.pad.name} (${info.bankLabelAr}) ✓` : `Sound: ${option.pad.name} ✓`,
    replyText: isAr
      ? `تم فتح صوت "${option.pad.name}" من (${info.bankLabelAr} · رقم ${info.performanceNumber}) وإرساله إلى ${info.modelLabel}.`
      : `Opened "${option.pad.name}" (${info.bankLabelAr} · #${info.performanceNumber}) on ${info.modelLabel}.`,
  };
}

// ==================== SET MANAGER & COMBI ENGINE DIRECT INTEGRATION ====================

const CONVERSATIONAL_ACK_REGEX =
  /^(?:باهي|تمام|ايه|اي|أي|نعم|لا|مريقل|مريكل|مريكله|يعطيك\s*الصحه|بارك\s*الله\s*فيك|عسلامه|اهلا|مرحبا|السلام\s*عليكم|وعليكم\s*السلام|صباح\s*الخير|مساء\s*الخير|شكرا|شكراً|مرسي|ميرسي|يسلمو|تسلم|عاش|واضح|ممتاز|هايل|روعه|جميل|حلو|فهمت|ماشي|حاضر|طيب|زين|كويس|اوكي|اوك|برافو|صحيت|يعيشك|ok|okay|k|thx|thanks|thank\s*you|merci|d'accord|dac|oui|non|yes|no|cool|good|great|nice|awesome|hi|hello|hey|salam|salem|bravo)(?:\s+(?:باهي|تمام|ايه|نعم|مريقل|شكرا|شكراً|جزيلا|خويا|صديقي|حبيبي|يا\s*غالي|يعطيك\s*الصحه|ok|thanks|merci|friend|bro))*[!.\s؟?]*$/i;

function matchShortConversationalMessage(rawInput: string): LocalCopilotResult | null {
  const cleaned = rawInput
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
  if (!cleaned) return null;

  if (!CONVERSATIONAL_ACK_REGEX.test(cleaned)) {
    return null;
  }

  const effectiveLang = detectMessageLanguage(rawInput);
  const loadedSet = getActiveLoadedKorgSet();
  const catalog = loadedSet ? indexLoadedKorgSetCatalog(loadedSet) : null;

  if (effectiveLang === 'en') {
    if (catalog) {
      return {
        handled: true,
        shortStatusText: `SET Ready: ${catalog.setName}`,
        replyText: `You're welcome! Your SET "${catalog.setName}" is loaded right now (${catalog.sounds.length} sounds & ${catalog.combis.length} combis). Ask me to list them or extract any sound/combi as a ready .SET.zip anytime.`,
      };
    }
    return {
      handled: true,
      shortStatusText: 'Ready to help',
      replyText:
        "You're welcome! Ask me anytime about Arabic/Tunisian Maqams, live pitch listening, or upload a .SET.zip file to browse and export single Sounds or Combis.",
    };
  }

  if (catalog) {
    return {
      handled: true,
      shortStatusText: `السيت جاهز: ${catalog.setName}`,
      replyText: `على الرحب والسعة! السيت "${catalog.setName}" مفتوح حالياً في مدير السيت (${catalog.sounds.length} صوت مفرد و ${catalog.combis.length} كومبي/أداء). قولي فقط اسم أي صوت أو كومبي نخرجهولك بصيغة .SET.zip أو اسألني عن أي مقام وتشريق.`,
    };
  }

  return {
    handled: true,
    shortStatusText: 'جاهز للمساعدة',
    replyText:
      'على الرحب والسعة! أنا هنا في خدمتك لأي شيء موسيقي — تحليل العزف الحي، ضبط المقامات والتشريق على الأورج، أو قراءة ملفات .SET.zip واستخراج أي صوت أو كومبي جاهز للأورج.',
  };
}

function normalizeLatinSearchFold(str: string): string {
  return str
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .toLocaleLowerCase('en')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function buildSearchTermsForSetQuery(rawQuery: string): string[] {
  const norm = normalizeAr(phoneticCorrectArabic(rawQuery));
  const terms = new Set<string>();

  for (const kw of SOUND_KEYWORD_MAP) {
    if (kw.regex.test(norm)) {
      kw.tokens.forEach((t) => terms.add(normalizeLatinSearchFold(t)));
    }
  }

  const extraKeywords: Array<{ regex: RegExp; tokens: string[] }> = [
    { regex: /(?:كلارينيت|كلارنيت|clarinet)/i, tokens: ['clari', 'clarinet'] },
    { regex: /(?:شعبي|مزود|ربوخ|mezoued|chaabi)/i, tokens: ['mezoued', 'zourna', 'zurna', 'gasba', 'mijwez', 'chaabi'] },
    { regex: /(?:زورنا|زرنا|زورنه|zurna|zourna)/i, tokens: ['zurna', 'zourna', 'sorna'] },
    { regex: /(?:بغلاما|باغلاما|ساز|طنبور|baglama|saz)/i, tokens: ['baglama', 'saz', 'tanbur', 'tembur'] },
    { regex: /(?:كردي|كردش|كرد|kurd|kurdi|kurdich)/i, tokens: ['kurd', 'kurdi', 'kurdich'] },
    { regex: /(?:ماي|مي|mey)/i, tokens: ['mey', 'duduk', 'balaban'] },
    { regex: /(?:قصبه|قصبة|gasba)/i, tokens: ['gasba', 'qasba', 'nay'] },
    { regex: /(?:راي|rai|ray)/i, tokens: ['rai', 'ray', 'lead', 'brass'] },
    { regex: /(?:كمان|كمنجه|فيولين|كمنجا|violin|string|kemence)/i, tokens: ['violin', 'kaman', 'kemence', 'string', 'str'] },
    { regex: /(?:اكورديون|الاكورديون|اكورديان|musette|accord)/i, tokens: ['accord', 'acc', 'musette', 'fisa'] },
    { regex: /(?:برس|براس|brass)/i, tokens: ['brass', 'brs'] },
    { regex: /(?:درامز|درمز|drum|perc|طبله|دربوكه|دهول|davul|dahol)/i, tokens: ['drum', 'dk', 'perc', 'darbuka', 'tabla', 'davul', 'dahol'] },
  ];
  for (const ek of extraKeywords) {
    if (ek.regex.test(norm)) {
      ek.tokens.forEach((t) => terms.add(t));
    }
  }

  const stopWords = new Set([
    'خرجلي', 'استخرجلي', 'استخرج', 'اخرج', 'صدرلي', 'صدّرلي', 'تصدير', 'استخراج',
    'اعطيني', 'عطيني', 'هات', 'جيب', 'نزل', 'حمل', 'تحميل', 'جهزلي', 'جهز', 'ابعتلي',
    'صوت', 'اصوات', 'الأصوات', 'الاصوات', 'صوتا', 'برنامج', 'بروجرام', 'برامج',
    'كومبي', 'الكومبي', 'كومبيات', 'برفورمانس', 'بيرفورمانس', 'اداء', 'الأداء',
    'عينه', 'عينة', 'عينات', 'العينات', 'سامبل', 'سامبلز', 'ملتي',
    'بصيغه', 'بصيغة', 'صيغه', 'صيغة', 'ملف', 'سيت', 'السيت', 'من', 'في', 'الى', 'على',
    'عن', 'اللي', 'موجود', 'موجوده', 'موجودة', 'قائمه', 'قائمة', 'محتوي', 'محتوى',
    'هذا', 'هذه', 'هدا', 'اي', 'أي', 'واحد', 'نجربه', 'تجربه', 'للتجربه', 'للاورج', 'الاورج',
    'كرونوس', 'kronos', 'zip', 'set', 'pcg', 'prf', 'kst', 'ksc', 'kmp', 'ksf', 'sng',
    'combi', 'sound', 'sounds', 'program', 'programs', 'sample', 'samples',
    'export', 'extract', 'give', 'me', 'please', 'file', 'any', 'test', 'list', 'show', 'what',
    'فما', 'شنوه', 'شنو', 'وش', 'ايش', 'ماهي', 'ما', 'هي', 'كم', 'عندك', 'كامل',
    'الفلاني', 'معين', 'جاهز', 'اريد', 'بغيت', 'نحب',
  ]);

  const rawWords = normalizeLatinSearchFold(rawQuery)
    .replace(/[؟?!.,،"'()[\]{}:/\\]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);

  for (const w of rawWords) {
    const wNorm = normalizeAr(w);
    if (stopWords.has(w) || stopWords.has(wNorm)) continue;
    const strippedAl = wNorm.startsWith('ال') && wNorm.length > 3 ? wNorm.slice(2) : wNorm;
    if (!stopWords.has(strippedAl)) {
      if (/[a-z0-9]{2,}/i.test(w)) {
        terms.add(w);
      }
      if (strippedAl !== w && /[a-z0-9]{2,}/i.test(strippedAl)) {
        terms.add(strippedAl);
      }
    }
  }

  return Array.from(terms).filter((t) => t.length >= 2);
}

function scoreSetItemMatch(item: IndexedCopilotSetItem, terms: string[]): number {
  if (terms.length === 0) return 0;
  const nameLower = normalizeLatinSearchFold(item.name);
  const bankLower = normalizeLatinSearchFold(item.bankLabel);
  const fileLower = normalizeLatinSearchFold(item.sourceFileName);
  let best = 0;

  for (const term of terms) {
    const t = normalizeLatinSearchFold(term);
    if (nameLower === t) {
      best = Math.max(best, 100);
    } else if (nameLower.startsWith(t)) {
      best = Math.max(best, 85);
    } else if (nameLower.includes(t)) {
      best = Math.max(best, 72);
    } else if (fileLower.includes(t) || bankLower.includes(t)) {
      best = Math.max(best, 40);
    } else {
      const nameWords = nameLower.split(/[^a-z0-9]+/).filter(Boolean);
      if (nameWords.some((nw) => nw.startsWith(t) || t.startsWith(nw))) {
        best = Math.max(best, 64);
      }
    }
  }

  if (best > 0 && (item.linkedKmpPaths.length > 0 || item.linkedPcmPaths.length > 0)) {
    best += 4;
  }
  return best;
}

function formatSetExportSuccessResult(
  exp: CopilotSetExportResult,
  lang: 'ar' | 'en',
  alternatives?: CopilotChoiceOption[]
): LocalCopilotResult {
  const isAr = lang === 'ar';
  const typeLabelAr = exp.itemType === 'combi' ? 'كومبي / أداء / مجموعة (Combi / Perform / KSC)' : 'صوت / عينة (Program / Multisample)';
  const typeLabelEn = exp.itemType === 'combi' ? 'Combi / Performance / Collection' : 'Program / Multisample';
  const sizeStr = formatFileSize(exp.sizeBytes);

  const detailsLineAr = [
    exp.soundFilesCount > 0 ? `${exp.soundFilesCount} SOUND (.PCG)` : '',
    exp.performFilesCount > 0 ? `${exp.performFilesCount} PERFORM (.PRF/.KST/.KSC/.SNG)` : '',
    `${exp.kmpFilesCount} MULTISMP (.KMP/.KSF)`,
    `${exp.pcmFilesCount} PCM/WAV`,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    handled: true,
    shortStatusText: isAr ? `جاهز للتحميل: ${exp.filename} ✓` : `Ready: ${exp.filename} ✓`,
    replyText: isAr
      ? `تم استخراج وتجميع ${typeLabelAr} "${exp.itemName}" بنجاح عبر محرك Set Manager بصيغة .SET.zip الرسمية للأورج:\n• الملف: ${exp.filename} (${sizeStr})\n• المسار الأصلي: ${exp.locationLabel}\n• المحتويات المرتبطة: ${detailsLineAr}\n\nاضغط زر التحميل بالأسفل لتنزيل الحزمة وجاهزيتها للاستيراد على الأورج.${
          alternatives && alternatives.length > 0
            ? '\n\n(إذا أردت إصداراً آخر مطابقاً، اختر من الخيارات بالأسفل):'
            : ''
        }`
      : `Extracted ${typeLabelEn} "${exp.itemName}" via Set Manager as a valid .SET.zip:\n• File: ${exp.filename} (${sizeStr})\n• Source: ${exp.locationLabel}\n• Included Dependencies: ${detailsLineAr}`,
    downloadPack: exp,
    choiceOptions: alternatives && alternatives.length > 0 ? alternatives : undefined,
  };
}

export async function executeSetChoiceOption(
  option: CopilotChoiceOption,
  lang: 'ar' | 'en' = 'ar'
): Promise<LocalCopilotResult> {
  if (option.kind !== 'set_item' || !option.setItem) {
    return { handled: false };
  }
  const exp = await exportCopilotSetItemAsZip(option.setItem);
  return formatSetExportSuccessResult(exp, lang);
}

export async function tryHandleSetManagerCopilotIntent(
  rawInput: string,
  lang: 'ar' | 'en' = 'ar'
): Promise<LocalCopilotResult | null> {
  const effectiveLang = detectMessageLanguage(rawInput) || lang;
  const isAr = effectiveLang === 'ar';
  const norm = normalizeAr(phoneticCorrectArabic(rawInput));
  if (!norm) return null;

  const hasExportVerb =
    /(?:خرجلي|استخرجلي|استخرج|اخرج|صدرلي|صدّرلي|تصدير|استخراج|جهزلي|ابعتلي|ارسل\s*لي|نزل\s*لي|حمل\s*لي|حول\s*لي|export|extract|download|build\s*zip)/i.test(
      norm
    ) ||
    (/(?:اعطيني|عطيني|هات|جيب|اريد|بغيت|give\s*me)/i.test(norm) &&
      /(?:zip|صيغه|صيغة|سيت|set|صوت|كومبي|برفورمانس|combi|نجربه)/i.test(norm));

  const loadedSet = getActiveLoadedKorgSet();

  const mentionsZipOrSetDomain =
    /(?:سيت|السيت|كرونوس|كومبي|الكومبي|كانبي|كمبي|برفورمانس|بيرفورمانس|بروجرام|البروجرام|عينات|العينات|سامبل|\bzip\b|\.set\b|set\s*manager|مدير\s*السيت|kronos|\bsts\b|\bcombi\b|\bpcg\b|\bksc\b|\bkmp\b|\bksf\b|\bsng\b)/i.test(
      norm
    );

  const hasListOrExistencePhrase =
    /(?:شنو(?:ه)?|ما\s*هي|ماهي|وش|ايش|اعطيني|عرض|اعرض|اظهر|وريني|قائمه|قائمة|فما|موجود|يوجد|توجد|هل\s*يوجد|كم|محتوي|محتوى|اسماء|أسماء|افحص|اقرا|حلل|شوف|list|show|what(?:'s|\s+is|\s+are)|inside|contents?|is\s+there|are\s+there)/i.test(
      norm
    );

  const mentionsSetItemsWhenLoaded =
    Boolean(loadedSet) &&
    /(?:صوت|اصوات|الاصوات|كومبي|كانبي|كمبي|برفورمانس|عينه|عينة|عينات|العينات|زورنا|بغلاما|ساز|اكورديون|عود|ناي|كمان|قصبه|مزود|ربابه|قانون|كلارينيت|ساكس|براس|بيانو|اورج|sound|sounds|combi|sample|samples|accord|oud|nay|violin|brass|piano|zurna|baglama|kurd)/i.test(
      norm
    ) &&
    !/(?:مقام|تشريق|ربع\s*تون|شغل|افتح\s*على\s*الاورج|اعزف)/i.test(norm);

  const wantsSetList =
    hasListOrExistencePhrase && (mentionsZipOrSetDomain || mentionsSetItemsWhenLoaded);

  if (!hasExportVerb && !wantsSetList) {
    return null;
  }

  if (!mentionsZipOrSetDomain && !mentionsSetItemsWhenLoaded && !/(?:صوت|كومبي|عينات|combi|sound|program|sample|نجربه)/i.test(norm)) {
    return null;
  }

  if (!loadedSet) {
    return {
      handled: true,
      shortStatusText: isAr ? 'لا يوجد سيت محمّل حالياً' : 'No SET loaded',
      replyText: isAr
        ? 'لم يتم فتح أي ملف .SET.zip بعد. اضغط على زر "ملف (SET / MIDI / صوت / مستند)" بالأسفل لرفع ملف .SET.zip أو سيت Korg Kronos، أو افتح السيت من تبويب "مدير السيت"، وسأستخرج لك فوراً أي صوت أو كومبي بصيغة .SET.zip جاهزة للاستيراد.'
        : 'No .SET.zip is currently loaded. Attach a .SET.zip or Korg Kronos SET archive below or load one in Set Manager, and I will list and extract any Sound or Combi as a ready .SET.zip.',
    };
  }

  const catalog: IndexedSetCatalog = indexLoadedKorgSetCatalog(loadedSet);
  const wantsCombiOnly =
    /(?:كومبي|الكومبي|كانبي|كمبي|برفورمانس|بيرفورمانس|combi|perform|\bsts\b|\bksc\b|\bsng\b|kbd\s*set)/i.test(norm) &&
    !/(?:صوت|اصوات|الاصوات|sound|program|\bkmp\b)/i.test(norm);
  const wantsSoundOnly =
    /(?:صوت|اصوات|الاصوات|بروجرام|البروجرام|sound|program|\bkmp\b)/i.test(norm) &&
    !/(?:كومبي|الكومبي|كانبي|كمبي|برفورمانس|بيرفورمانس|combi|perform|\bsts\b|\bksc\b|\bsng\b)/i.test(norm);

  const pool: IndexedCopilotSetItem[] = wantsCombiOnly
    ? catalog.combis.length > 0
      ? catalog.combis
      : catalog.sounds
    : wantsSoundOnly
      ? catalog.sounds.length > 0
        ? catalog.sounds
        : catalog.combis
      : [...catalog.sounds, ...catalog.combis];

  const terms = buildSearchTermsForSetQuery(rawInput);
  const wantsAnyOrSample =
    /(?:اي\s*(?:صوت|كومبي|واحد)|أي\s*(?:صوت|كومبي|واحد)|نجربه|تجربه|للتجربه|عشوائي|any\s*(?:sound|combi|one)|sample\s*sound|random)/i.test(
      norm
    );

  if (hasExportVerb) {
    if (pool.length === 0) {
      return {
        handled: true,
        shortStatusText: isAr ? 'لا توجد أصوات أو كومبي مقروءة' : 'No readable sounds/combis',
        replyText: isAr
          ? `السيت "${catalog.setName}" مفتوح (${catalog.totalFiles} ملف)، لكن لم يتم العثور بداخله على ملفات .PCG أو .PRF/.KST أو .KSC/.KMP/.KSF/.SNG غير مشفرة قابلة للاستخراج.`
          : `SET "${catalog.setName}" is loaded (${catalog.totalFiles} files), but no extractable unencrypted .PCG, .PRF/.KST, .KSC, .KMP, .KSF, or .SNG files were detected.`,
      };
    }

    if (wantsAnyOrSample || terms.length === 0) {
      const preferred =
        pool.find((i) => i.linkedKmpPaths.length > 0 || i.linkedPcmPaths.length > 0) || pool[0];
      const exp = await exportCopilotSetItemAsZip(preferred, loadedSet);
      const otherChoices: CopilotChoiceOption[] = pool
        .filter((i) => i.id !== preferred.id)
        .slice(0, 4)
        .map((i) => ({
          id: `exp_${i.id}`,
          label: `📦 ${i.name} (${i.itemType === 'combi' ? 'Combi' : 'Sound'} · ${i.bankLabel})`,
          kind: 'set_item',
          setItem: i,
        }));
      return formatSetExportSuccessResult(exp, effectiveLang, otherChoices);
    }

    const scored = pool
      .map((item) => ({ item, score: scoreSetItemMatch(item, terms) }))
      .filter((r) => r.score >= 38)
      .sort((a, b) => b.score - a.score);

    let finalMatches = scored;
    if (finalMatches.length === 0 && (wantsCombiOnly || wantsSoundOnly)) {
      const allPool = [...catalog.sounds, ...catalog.combis];
      finalMatches = allPool
        .map((item) => ({ item, score: scoreSetItemMatch(item, terms) }))
        .filter((r) => r.score >= 38)
        .sort((a, b) => b.score - a.score);
    }

    if (finalMatches.length === 0) {
      const quickOptions: CopilotChoiceOption[] = pool.slice(0, 6).map((i) => ({
        id: `exp_${i.id}`,
        label: `📦 ${i.name} (${i.itemType === 'combi' ? 'Combi' : 'Sound'})`,
        kind: 'set_item',
        setItem: i,
      }));
      return {
        handled: true,
        shortStatusText: isAr ? 'لم يتم العثور على مطابقة تامة' : 'No exact match in SET',
        replyText: isAr
          ? `لم أجد اسماً مطابقاً لـ "${terms.join(' ')}" داخل السيت "${catalog.setName}" (يضم ${catalog.sounds.length} صوت و ${catalog.combis.length} كومبي).\nيمكنك الضغط على أي صوت أو كومبي من القائمة بالأسفل لاستخراجه فوراً بصيغة .SET.zip:`
          : `No exact match for "${terms.join(' ')}" inside "${catalog.setName}". Tap any item below to export it immediately as .SET.zip:`,
        choiceOptions: quickOptions,
      };
    }

    const winner = finalMatches[0].item;
    const exp = await exportCopilotSetItemAsZip(winner, loadedSet);
    const alternativeChoices: CopilotChoiceOption[] = finalMatches
      .slice(1, 5)
      .map((r) => ({
        id: `exp_${r.item.id}`,
        label: `📦 ${r.item.name} (${r.item.bankLabel})`,
        kind: 'set_item',
        setItem: r.item,
      }));

    return formatSetExportSuccessResult(exp, effectiveLang, alternativeChoices);
  }

  if (terms.length > 0 && !wantsAnyOrSample) {
    const filtered = pool
      .map((item) => ({ item, score: scoreSetItemMatch(item, terms) }))
      .filter((r) => r.score >= 38)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.item);

    if (filtered.length > 0) {
      const topList = filtered.slice(0, 12);
      const choiceOptions: CopilotChoiceOption[] = topList.slice(0, 6).map((i) => ({
        id: `exp_${i.id}`,
        label: `⬇️ استخراج ${i.name} (${i.itemType === 'combi' ? 'Combi' : 'Sound'})`,
        kind: 'set_item',
        setItem: i,
      }));
      return {
        handled: true,
        shortStatusText: isAr ? `تم العثور على ${filtered.length} نتيجة في السيت` : `Found ${filtered.length} in SET`,
        replyText: isAr
          ? `تم العثور على ${filtered.length} نتيجة مطابقة داخل السيت "${catalog.setName}":\n${topList
              .map((i, idx) => `${idx + 1}. ${i.name} — [${i.bankLabel} · ${i.linkedKmpPaths.length} KMP/KSF · ${i.linkedPcmPaths.length} PCM/WAV]`)
              .join('\n')}\n\nاضغط على أي خيار بالأسفل لتجهيز واستخراج حزمة الاستيراد فوراً بصيغة .SET.zip:`
          : `Found ${filtered.length} matches in "${catalog.setName}":\n${topList
              .map((i, idx) => `${idx + 1}. ${i.name} (${i.bankLabel})`)
              .join('\n')}`,
        choiceOptions,
      };
    }
  }

  const soundsPreview = catalog.sounds.slice(0, 16);
  const combisPreview = catalog.combis.slice(0, 14);
  const samplesPreview = catalog.sampleNamesPreview.slice(0, 14);
  const featuredChoices: CopilotChoiceOption[] = [
    ...soundsPreview.slice(0, 3),
    ...combisPreview.slice(0, 3),
  ].map((i) => ({
    id: `exp_${i.id}`,
    label: `⬇️ ${i.name} (${i.itemType === 'combi' ? 'Combi' : 'Sound'})`,
    kind: 'set_item',
    setItem: i,
  }));

  const kronosBreakdownLineAr = [
    catalog.kscCount > 0 ? `${catalog.kscCount} .KSC` : '',
    catalog.kmpOnlyCount > 0 ? `${catalog.kmpOnlyCount} .KMP` : '',
    catalog.ksfCount > 0 ? `${catalog.ksfCount} .KSF` : '',
    catalog.sngCount > 0 ? `${catalog.sngCount} .SNG` : '',
    catalog.wavCount > 0 ? `${catalog.wavCount} .WAV` : '',
    catalog.pcmCount > 0 ? `${catalog.pcmCount} .PCM` : '',
    catalog.stylesCount > 0 ? `${catalog.stylesCount} .STY` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    handled: true,
    shortStatusText: isAr
      ? `${catalog.setName}: ${catalog.sounds.length} صوت · ${catalog.combis.length} كومبي`
      : `${catalog.setName}: ${catalog.sounds.length} sounds · ${catalog.combis.length} combis`,
    replyText: isAr
      ? `تم فحص السيت "${catalog.setName}"${catalog.isKronosStructure ? ' (بنية Korg Kronos)' : ''} بالكامل (${catalog.totalFiles} ملف · ${formatFileSize(catalog.totalBytes)}):\n• البرامج والأصوات (Programs / Sounds): ${catalog.sounds.length} صوت (${catalog.soundBankFiles.join(', ') || `${catalog.kmpOnlyCount} .KMP`})\n• الكومبي والمجموعات (Combi / Perform / KSC / SNG): ${catalog.combis.length} عنصر (${catalog.performFiles.join(', ') || 'مضمنة'})\n• ملفات العينات والتركيب: ${kronosBreakdownLineAr || `${catalog.kmpCount} KMP / ${catalog.pcmCount} PCM`}\n\n${
          soundsPreview.length > 0
            ? `🎹 قائمة البرامج والأصوات المستخرجة:\n${soundsPreview.map((s, idx) => `${idx + 1}. ${s.name} (${s.bankLabel})`).join('\n')}\n\n`
            : ''
        }${
          combisPreview.length > 0
            ? `🎛️ قائمة الكومبي والمجموعات (Combi / KSC / SNG):\n${combisPreview.map((c, idx) => `${idx + 1}. ${c.name} (${c.bankLabel})`).join('\n')}\n\n`
            : ''
        }${
          samplesPreview.length > 0
            ? `🔊 أسماء العينات المستخرجة (.KMP / .KSF / .WAV):\n${samplesPreview.map((n, idx) => `${idx + 1}. ${n}`).join('\n')}\n\n`
            : ''
        }الحزمة جاهزة للاستيراد! قل لي مثلاً: "خرجلي صوت ${soundsPreview[0]?.name || 'أكورديون'} بصيغة zip" أو اضغط على أي زر بالأسفل لتنزيل حزمة الاستيراد:`
      : `Loaded SET "${catalog.setName}"${catalog.isKronosStructure ? ' (Korg Kronos)' : ''} (${catalog.totalFiles} files · ${formatFileSize(catalog.totalBytes)}):\n• Programs/Sounds: ${catalog.sounds.length}\n• Combis/Collections: ${catalog.combis.length}\n• Files: ${kronosBreakdownLineAr || `${catalog.kmpCount} KMP / ${catalog.pcmCount} PCM`}\n\nTap any item below to export it as .SET.zip:`,
    choiceOptions: featuredChoices.length > 0 ? featuredChoices : undefined,
  };
}

function matchDeterministicMaqamQuery(norm: string): {
  maqam: MaqamDef;
  tonic: NoteName;
  quarterNotes: NoteName[];
} | null {
  for (const maqam of MAQAM_DEFS) {
    if (maqam.keywords.test(norm)) {
      const stripped = norm.replace(maqam.keywords, ' ');
      const extractedRoots = extractNoteTokens(stripped);
      const tonic: NoteName = extractedRoots[0] || maqam.defaultRoot;
      const quarterNotes = maqam.computeQuarterNotes(tonic);
      return { maqam, tonic, quarterNotes };
    }
  }
  return null;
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

  // Handle short conversational greetings/affirmations contextually (never hit Wikipedia fallback)
  const conversationalReply = matchShortConversationalMessage(rawInput);
  if (conversationalReply) {
    return conversationalReply;
  }

  const questionOrLong = isQuestionOrLongInquiry(correctedInput, norm);
  const allowMutation = hasExplicitExecutionCommand(correctedInput, norm);

  // Deterministic Maqam Inquiry (Read-Only + 1-Tap Apply Button — never lets AI guess quarter-tones)
  if (
    questionOrLong &&
    /(?:تشريق|نوتات|علامات|ربع\s*تون|مقام|طبع|scale|quarter|notes|tune)/i.test(norm)
  ) {
    const det = matchDeterministicMaqamQuery(norm);
    if (det) {
      const { maqam, tonic, quarterNotes } = det;
      const tonicAr = NOTE_ARABIC_NAMES[tonic]?.ar || tonic;
      const maqamFullName = `${maqam.nameAr} ${tonicAr}`;
      const isNatural = quarterNotes.length === 0;
      const qDescAr = isNatural
        ? maqam.describeNoQuarterAr || 'بدون ربع تون (جميع العلامات طبيعية 0¢).'
        : `النوتات المشرّقة (-50¢): ${formatNotesAr(quarterNotes)}`;
      const qDescEn = isNatural
        ? maqam.describeNoQuarterEn || 'Equal temperament (0¢, no quarter-tones).'
        : `Quarter-toned (-50¢): ${formatNotesEn(quarterNotes)}`;

      return {
        handled: true,
        shortStatusText: isAr ? `حساب المقام: ${maqamFullName}` : `${maqam.nameEn} ${tonic}`,
        replyText: isAr
          ? `${maqam.nameAr} على درجة ${tonicAr} (${tonic}):\n• ${qDescAr}\n• ملاحظة: ${maqam.theoryTipsAr}`
          : `${maqam.nameEn} on ${tonic}:\n• ${qDescEn}`,
        applyMaqamAction: {
          nameAr: maqamFullName,
          quarterNotes,
          isNatural,
        },
      };
    }
  }

  // If online and user asked a question or long sentence, send directly to Online AI (avoid hijacking questions with MIDI commands/sound patches)
  if (questionOrLong && actions.skipEncyclopediaWhenOnline) {
    return { handled: false };
  }

  // ==================== FULL MIDI CONTROL SUITE (Explicit Imperative Commands Only) ====================
  if (!questionOrLong && allowMutation) {
    // 0. Proactive Sentinel Voice/Text Dismissal
    if (
      /(?:اغلق|اخفي|اخفاء|اقفل|امسح|شيل|ازل|تجاهل|خلاص)\s*(?:ال)?(?:تنبيه|اشعار|رساله|تحذير|بانر)|(?:dismiss|close|hide)\s*(?:alert|banner|sentinel|warning)/i.test(
        norm
      )
    ) {
      midiSentinelService.dismissCurrentAlert();
      try {
        window.dispatchEvent(new CustomEvent(DISMISS_SENTINEL_EVENT));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم إغلاق التنبيه الذكي ✓' : 'Smart Alert Dismissed ✓',
        replyText: isAr ? 'تم إخفاء تنبيه الكابل والـ MIDI الذكي بنجاح.' : 'Smart MIDI & Cable Sentinel alert dismissed.',
      };
    }

    // 0b. Proactive Cable / OTG / Hardware Sentinel Check (Non-mutating)
    if (
      /(?:افحص|فحص|شيك|تحقق\s*من)\s*(?:ال)?(?:كابل|كيبل|توصيل|سلك|otg|usb)|(?:check\s*(?:cable|otg|usb))/i.test(
        norm
      )
    ) {
      const sentinelAlert = midiSentinelService.evaluateImmediateOrStartProbe();
      if (sentinelAlert) {
        return {
          handled: true,
          shortStatusText: isAr ? 'فحص الكابل: يحتاج مراجعة ✓' : 'Cable Audit: Action Needed ✓',
          replyText: isAr ? sentinelAlert.copilotGuideAr : sentinelAlert.copilotGuideEn,
        };
      }
      const outName = midiEngine.getSelectedOutputName() || 'MIDI Device';
      return {
        handled: true,
        shortStatusText: isAr ? `الكابل جاهز (${outName}) ✓` : `Cable Ready (${outName}) ✓`,
        replyText: isAr
          ? `فحص الطبيب الاستباقي: الكابل والأورج (${outName}) متصلان ويستجيبان بشكل سليم دون تعديل أي قناة أو صوت.`
          : `Proactive Sentinel check: Cable and keyboard (${outName}) are connected and responsive. No channels or presets were modified.`,
      };
    }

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

    // Restore FX / Factory Effects Reset
    if (/(?:restore\s*fx|استعاده\s*(?:ال)?مؤثرات|استرجاع\s*(?:ال)?مؤثرات|ارجاع\s*(?:ال)?مؤثرات|تصفير\s*(?:ال)?مؤثرات|تصفير\s*fx)/i.test(norm)) {
      const restored = restoreDefaultFxAndAudio();
      return {
        handled: true,
        shortStatusText: isAr ? 'تمت استعادة المؤثرات (Restore FX) ✓' : 'FX Restored to Default ✓',
        replyText: isAr
          ? `تم تنفيذ Restore FX وإعادة الفلاتر والصدى والماسترينغ إلى الضبط المصنعي (${restored.nameAr}) مع الحفاظ على التشريق.`
          : `Restored FX & Mastering to factory default (${restored.nameEn}) while preserving Tashreeq.`,
      };
    }

    // Recorder Start / Stop (Bass / Karaoke / Solo)
    if (/(?:ابدا\s*(?:ال)?تسجيل|ابدأ\s*(?:ال)?تسجيل|شغل\s*(?:ال)?تسجيل|سجل\s*(?:الان|صوت|ميدي|لووب)|start\s*rec(?:ord(?:ing)?)?)/i.test(norm)) {
      try {
        window.dispatchEvent(new CustomEvent('korg-ai-recorder-command', { detail: { action: 'start_rec' } }));
        if (!autoBassEngine.getState().isRecording) {
          void autoBassEngine.startRecordingFresh();
        }
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'بدأ التسجيل (REC ON) ✓' : 'Recording Started ✓',
        replyText: isAr ? 'تم بدء التسجيل الفوري بنجاح.' : 'Recording started successfully.',
      };
    }

    if (/(?:وقف\s*(?:ال)?تسجيل|اوقف\s*(?:ال)?تسجيل|ايقاف\s*(?:ال)?تسجيل|احفظ\s*(?:ال)?تسجيل|انهي\s*(?:ال)?تسجيل|stop\s*rec(?:ord(?:ing)?)?)/i.test(norm)) {
      try {
        window.dispatchEvent(new CustomEvent('korg-ai-recorder-command', { detail: { action: 'stop_rec' } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم إيقاف وحفظ التسجيل ✓' : 'Recording Stopped ✓',
        replyText: isAr ? 'تم إيقاف التسجيل وحفظه.' : 'Recording stopped and saved.',
      };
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

    // 9. App Pages / Stage Banks Switching (Supports Banks 1..16 + User 1..3 & Styles 1..8)
    const navTargetBank = parseExplicitTargetBankFromText(norm);
    const isStyleTarget = /(?:ايقاع|ايقاعات|style|styles)/i.test(norm);
    if (
      typeof navTargetBank.bankPage === 'number' &&
      /(?:ال?اصوات|ال?ايقاعات|صفحه|بنك|بانك|يوزر|sounds|styles|bank|user)/i.test(norm) &&
      !/(?:رقم|برفورمانس|slot|perf|#)/i.test(norm) &&
      !SOUND_KEYWORD_MAP.some((s) => s.regex.test(norm)) &&
      !STYLE_ALIAS_MAP.some((s) => s.regex.test(norm))
    ) {
      const target: 'sounds' | 'styles' = isStyleTarget ? 'styles' : 'sounds';
      const maxBank = target === 'styles' ? 8 : 16;
      const bankNum = Math.max(1, Math.min(maxBank, navTargetBank.bankPage));
      try {
        window.dispatchEvent(new CustomEvent('korg-app-navigate-tab', { detail: { tab: 'stage' } }));
        window.dispatchEvent(new CustomEvent('korg-stage-select-bank', { detail: { target, bank: bankNum } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr
          ? `${target === 'styles' ? `إيقاعات بنك ${bankNum}` : getSoundBankDisplayName(bankNum, true)} ✓`
          : `${target === 'styles' ? 'Styles' : 'Sounds'} Bank ${bankNum} ✓`,
        replyText: isAr
          ? `تم الانتقال إلى ${target === 'styles' ? `صفحة الإيقاعات رقم ${bankNum}` : getSoundBankDisplayName(bankNum, true)}.`
          : `Switched to ${target === 'styles' ? 'Styles' : 'Sounds'} Bank ${bankNum}.`,
      };
    }

    const hasTabNavVerb =
      /(?:افتح|اذهب|انتقل|وريني|شغل|وديني|روح|ادخل|اقلب|حول|غير|بدل|تغيير|تبديل|تحويل|ارجع|هات|عطيني|نبي|ابغي|عايز|نحب|بدي|صفحه|open|go\s*to|switch|navigate|show)/i.test(
        norm
      ) || norm.split(/\s+/).filter(Boolean).length <= 3;

    const mentionsAppTab =
      /(?:ميكسر|mixer|ماسترينغ|ماستر|mastering|كاريوكي|كاراوكي|karaoke|اعدادات|settings|بيتش|pitch|مسرح|صفحه\s*رئيسيه|stage|تشريق|tashreeq|مقامات|اوتو\s*باس|باس|bass|نفس|نفخ|breath|مدير\s*ال?سيت|pa.?manager)/i.test(
        norm
      );

    if (
      hasTabNavVerb &&
      mentionsAppTab &&
      !/(?:اعزف|نغم|سلم|مقام\s+(?:بياتي|راست|صبا|حجاز|كرد|نهاوند|عجم|سيكاه|ذيل|مزموم|اصبعين|فزاني))/i.test(norm)
    ) {
      let targetTab: string | null = null;
      let mixerSubTab: 'maxx_eq' | 'maxx_audio' | 'midi_mixer' | null = null;
      if (/(?:ميكسر|mixer)/i.test(norm)) {
        targetTab = 'effects';
        mixerSubTab = 'midi_mixer';
      } else if (/(?:ماستر|ماسترينغ|eq|mastering)/i.test(norm)) {
        targetTab = 'effects';
        mixerSubTab = 'maxx_eq';
      } else if (/(?:كاريوكي|كاراوكي|karaoke)/i.test(norm)) {
        targetTab = 'karaoke';
      } else if (/(?:اعدادات|settings)/i.test(norm)) {
        targetTab = 'settings';
      } else if (/(?:بيتش|pitch)/i.test(norm)) {
        targetTab = 'pitch';
      } else if (/(?:تشريق|tashreeq|مقامات)/i.test(norm)) {
        targetTab = 'tashreeq';
      } else if (/(?:باس|bass)/i.test(norm)) {
        targetTab = 'bass';
      } else if (/(?:نفس|نفخ|breath)/i.test(norm)) {
        targetTab = 'breath';
      } else if (/(?:مدير\s*ال?سيت|pa.?manager)/i.test(norm)) {
        targetTab = 'pa_manager';
      } else if (/(?:مسرح|رئيسيه|stage)/i.test(norm)) {
        targetTab = 'stage';
      }
      if (targetTab) {
        const tabLabelsAr: Record<string, string> = {
          stage: 'المسرح',
          tashreeq: 'التشريق والمقامات',
          pitch: 'البيتش والانحناء',
          karaoke: 'الكاريوكي',
          bass: 'الأوتو باص',
          breath: 'التحكم بالنفس',
          effects: mixerSubTab === 'midi_mixer' ? 'الميكسر' : 'الماسترينغ',
          pa_manager: 'مدير السيت',
          settings: 'الإعدادات',
        };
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
          shortStatusText: isAr ? `تم فتح ${tabLabelsAr[targetTab] || targetTab} ✓` : `Opened ${targetTab} ✓`,
          replyText: isAr
            ? `تم الانتقال إلى صفحة ${tabLabelsAr[targetTab] || targetTab} بنجاح.`
            : `Navigated to requested view (${targetTab}).`,
        };
      }
    }

    // Full App Settings Control (Transpose, Tempo, Brand, Octave, Panic)
    const transposeMatch = norm.match(/(?:ترانسبوز|نقل|transpose)\s*([+-]?\d+)/i);
    if (transposeMatch) {
      const semitones = Math.max(-12, Math.min(12, Number(transposeMatch[1])));
      midiEngine.sendTranspose(semitones);
      return {
        handled: true,
        shortStatusText: isAr ? `ترانسبوز: ${semitones >= 0 ? `+${semitones}` : semitones} ✓` : `Transpose: ${semitones} ✓`,
        replyText: isAr ? `تم ضبط الترانسبوز على ${semitones >= 0 ? `+${semitones}` : semitones} نصف تون.` : `Set Transpose to ${semitones} semitones.`,
      };
    }

    const tempoMatch = norm.match(/(?:سرعه|سرعة|tempo|bpm)\s*(\d{2,3})/i);
    if (tempoMatch) {
      const bpm = Math.max(40, Math.min(280, Number(tempoMatch[1])));
      try {
        window.dispatchEvent(new CustomEvent('korg-stage-tempo', { detail: { bpm } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? `السرعة: ${bpm} BPM ✓` : `Tempo: ${bpm} BPM ✓`,
        replyText: isAr ? `تم ضبط سرعة الإيقاع على ${bpm} BPM.` : `Set Tempo to ${bpm} BPM.`,
      };
    }

    if (/(?:اورج\s*ياماها|موديل\s*ياماها|yamaha)/i.test(norm)) {
      try {
        window.dispatchEvent(new CustomEvent('korg-app-brand', { detail: { brand: 'yamaha' } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم التحويل إلى ياماها (Yamaha) ✓' : 'Switched to Yamaha ✓',
        replyText: isAr ? 'تم تحويل النظام إلى موديلات Yamaha Pro.' : 'Switched engine to Yamaha Pro.',
      };
    }

    if (/(?:اورج\s*كورج|موديل\s*كورج|korg)/i.test(norm)) {
      try {
        window.dispatchEvent(new CustomEvent('korg-app-brand', { detail: { brand: 'korg' } }));
      } catch {}
      return {
        handled: true,
        shortStatusText: isAr ? 'تم التحويل إلى كورج (Korg) ✓' : 'Switched to Korg ✓',
        replyText: isAr ? 'تم تحويل النظام إلى موديلات Korg Pa.' : 'Switched engine to Korg Pa.',
      };
    }

    // 9B. Next / Previous Sound Switcher (Never repeats currently active sound)
    const hasSpecificInstrumentOrScale =
      SOUND_KEYWORD_MAP.some((entry) => entry.regex.test(norm)) ||
      MAQAM_DEFS.some((m) => m.keywords.test(norm)) ||
      STYLE_ALIAS_MAP.some((s) => s.regex.test(norm)) ||
      /(?:بنك|بانك|يوزر|برفورمانس|bank|user|slot|perf|\d)/i.test(norm);

    const wantsPrevSound = /(?:ال?صوت\s*(?:ال?سابق|ال?قديم)|اللي\s*قبله|رجع\s*ال?صوت|previous\s*(?:sound)?|prev\s*(?:sound)?)/i.test(norm);
    const wantsNextSound = /(?:(?:بدل|غير|اقلب|حول)\s*(?:لي\s*)?ال?صوت|(?:بدلها|غيرها|اقلبها|حولها)|(?:تغيير|تبديل)\s*ال?صوت|صوت\s*(?:تاني|ثاني|اخر|جديد|غيره)|اعطيني\s*صوت\s*غيره|هات\s*صوت\s*(?:تاني|غيره)|جيب\s*صوت\s*(?:تاني|غيره)|ال?صوت\s*(?:ال?جاي|ال?تالي)|اللي\s*بعده|التالي|next\s*(?:sound)?)/i.test(norm);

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

  // 10. Arabic Songs -> Auto-apply Maqam + Full Playing Guide (Explicit Imperative Only)
  if (allowMutation) {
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

  // 13. Strict Bank-Locked Style Pad Matching
  if (!questionOrLong && allowMutation) {
    const savedStyles = loadSavedStageStylePads();
    const hasStyleHint = /(?:ايقاع|رتم|شغل|افتح|حط|هات|عطيني|اعطيني|جيب|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|style|rhythm|play|open|load)/i.test(norm);
    const activeStyleBank = getActiveOpenBankPage('style');
    const explicitBankInfo = parseExplicitTargetBankFromText(norm);
    const explicitStyleBank =
      typeof explicitBankInfo.bankPage === 'number' && explicitBankInfo.bankPage >= 1 && explicitBankInfo.bankPage <= 8
        ? explicitBankInfo.bankPage
        : undefined;

    const cleanedStyleTokens = norm
      .replace(/(?:شغل\s*لي|شغل|افتح|هات|عطيني|اعطيني|جيب|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|ايقاع|رتم|من|في|بنك\s*\d+|بانك\s*\d+|bank\s*\d+|فضلك|لو|سمحت|style|rhythm|play|open|load|please)/gi, ' ')
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    if (cleanedStyleTokens.length > 0 && (hasStyleHint || cleanedStyleTokens.length <= 3)) {
      const styleLockRes = searchPadsWithBankLock(cleanedStyleTokens, 'style', {
        explicitBankPage: explicitStyleBank,
        activeBankPage: activeStyleBank,
        minThreshold: 0.62,
      });

      if (styleLockRes.status === 'matched' && styleLockRes.winner) {
        triggerSavedStylePad(styleLockRes.winner.pad, true);
        return {
          handled: true,
          shortStatusText: isAr ? `إيقاع: ${styleLockRes.winner.exactName} ✓` : `Style: ${styleLockRes.winner.exactName} ✓`,
          replyText: isAr
            ? `تم تشغيل إيقاع "${styleLockRes.winner.exactName}" (صفحة ${styleLockRes.winner.bankPage} · #${styleLockRes.winner.slotNumber}) وإرساله للأورج فوراً!`
            : `Selected and started Style "${styleLockRes.winner.exactName}" (Page ${styleLockRes.winner.bankPage}).`,
        };
      }

      if ((styleLockRes.status === 'not_in_active_bank' || styleLockRes.status === 'ambiguous') && styleLockRes.choices.length > 0 && hasStyleHint) {
        const choices = buildChoiceOptionsFromEntries(styleLockRes.choices, 'style');
        return {
          handled: true,
          shortStatusText: isAr ? `قفل البنك: أختر الإيقاع من القائمة` : `Bank Lock: Pick Style`,
          replyText: isAr
            ? (styleLockRes.status === 'not_in_active_bank'
              ? `الإيقاع المطلوب غير موجود في بنك الإيقاعات المفتوح حالياً (صفحة ${activeStyleBank})، ولم يتم تغيير الإيقاع تلقائياً. اختر الإيقاع المطلوب:`
              : `تم العثور على أكثر من خيار للإيقاع عبر البنوك، اختر الإيقاع الدقيق:`)
            : `Requested style is either outside active Style Bank ${activeStyleBank} or matches multiple banks. Choose one:`,
          choiceOptions: choices,
        };
      }
    }
  }

  // 14. Strict Bank-Locked Sound / Bank / User Selection (16 Banks × 40 Sounds + User Banks)
  const hasSoundVerb =
    allowMutation &&
    !questionOrLong &&
    /(?:افتح|هات|عطيني|اعطيني|جيب|شغل|اختر|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|صوت|بنك|بانك|يوزر|برفورمانس|sound|bank|user|perf|open|load|select)/i.test(
      norm
    );
  const explicitSoundBankInfo = allowMutation && !questionOrLong ? parseExplicitTargetBankFromText(norm) : {};
  const slotMatch = allowMutation && !questionOrLong ? norm.match(/(?:رقم|برفورمانس|زر|slot|perf|#)\s*(\d{1,2})/i) : null;
  const savedPads = allowMutation && !questionOrLong ? loadSavedStageSoundPads() : [];
  const activeSoundBank = getActiveOpenBankPage('sound');

  if (typeof explicitSoundBankInfo.bankPage === 'number' && slotMatch) {
    const requestedBankPage = Math.max(1, Math.min(16, explicitSoundBankInfo.bankPage));
    const requestedSlot = Math.max(1, Math.min(40, Number(slotMatch[1])));

    const matchedPad = savedPads.find(
      (p) =>
        Math.max(1, Math.min(16, Number(p.page) || (p.bankNumber ?? 0) + 1)) === requestedBankPage &&
        (p.performanceNumber ?? (p.slotIndex ?? 0) + 1) === requestedSlot
    );

    if (matchedPad) {
      const info = triggerSavedPad(matchedPad, actions.activeBrand, actions.keyboardMode);
      return {
        handled: true,
        shortStatusText: isAr ? `صوت: ${matchedPad.name} ✓` : `Sound: ${matchedPad.name} ✓`,
        replyText: isAr
          ? `تم فتح صوت "${matchedPad.name}" (${info.bankLabelAr} · رقم ${info.performanceNumber}) وإرساله إلى ${info.modelLabel}.`
          : `Loaded "${matchedPad.name}" (${info.bankLabelAr} · #${info.performanceNumber}) on ${info.modelLabel}.`,
      };
    }
  }

  const rawTokens = norm
    .replace(/(?:افتح|هات|عطيني|اعطيني|جيب|شغل\s*لي|شغل|اختر|حط|بدل|غير|اقلب|حول|نبي|ابغي|عايز|نحب|بدي|صوت|من|في|بنك\s*\d+|بانك\s*\d+|يوزر\s*[1-3]?|bank\s*\d+|user\s*[1-3]?|فضلك|لو|سمحت|على|الاورج|open|load|select|sound|please)/gi, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const isBareShortCommand = !questionOrLong && rawTokens.length >= 1 && rawTokens.length <= 3;

  if (rawTokens.length > 0 && (hasSoundVerb || isBareShortCommand)) {
    const globalMatchedPad = findBestSoundPadGlobally(
      rawTokens,
      explicitSoundBankInfo.bankPage ?? activeSoundBank,
      0.45
    );

    if (globalMatchedPad) {
      const info = triggerSavedPad(globalMatchedPad, actions.activeBrand, actions.keyboardMode);
      const bankNameAr = globalMatchedPad.bankName || getSoundBankDisplayName(info.bankPage, true);
      return {
        handled: true,
        shortStatusText: isAr ? `صوت: ${globalMatchedPad.name} ✓` : `Sound: ${globalMatchedPad.name} ✓`,
        replyText: isAr
          ? `تم التبديل الفوري إلى صوت "${globalMatchedPad.name}" (${bankNameAr} · رقم ${info.performanceNumber}) وإرساله إلى ${info.modelLabel}.`
          : `Switched immediately to sound "${globalMatchedPad.name}" (${bankNameAr} · #${info.performanceNumber}) on ${info.modelLabel}.`,
      };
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
    const encyclopediaAnswer = matchEncyclopediaKnowledge(
      norm,
      isAr,
      actions.activeTab,
      actions.activeQuarterNotes
    );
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

export function matchOfflineEncyclopediaOnly(
  rawInput: string,
  lang: 'ar' | 'en',
  activeTab?: string,
  activeQuarterNotes?: NoteName[]
): string | null {
  const norm = normalizeAr(rawInput);
  if (!norm) return null;
  const effectiveLang = detectMessageLanguage(rawInput) || lang;
  return matchEncyclopediaKnowledge(norm, effectiveLang === 'ar', activeTab, activeQuarterNotes);
}

export interface HybridFunctionCall {
  name: string;
  args: Record<string, unknown>;
}

export interface HybridBrainResponse {
  source: 'gemini' | 'public_ai';
  text: string;
  functionCalls: HybridFunctionCall[];
}

export function buildHybridAiContextPayload(
  lang: 'ar' | 'en',
  activeBrand: 'korg' | 'yamaha',
  activeQuarterNotes: NoteName[],
  activeTab?: string
) {
  const savedSounds = loadSavedStageSoundPads();
  const savedStyles = loadSavedStageStylePads();
  const smartSpec = getSmartModelSpec(loadSavedSmartModelId());
  const liveSnapshot = collectLiveAppStateSnapshot(activeTab);
  const loadedSet = getActiveLoadedKorgSet();
  const setCatalog = loadedSet ? indexLoadedKorgSetCatalog(loadedSet) : null;

  return {
    soundsCatalog: savedSounds.map((p) => ({
      id: p.id,
      name: p.name,
      bankNumber: p.bankNumber ?? (p.page ? p.page - 1 : 0),
      performanceNumber: p.performanceNumber ?? (p.slotIndex ?? 0) + 1,
    })),
    stylesCatalog: savedStyles.map((p) => ({
      id: p.id,
      name: p.name,
      bankNumber: p.bankNumber ?? (p.page ? p.page - 1 : 0),
      performanceNumber: p.performanceNumber ?? (p.slotIndex ?? 0) + 1,
    })),
    activeContext: {
      lang,
      smartModelLabel: smartSpec.label,
      activeBrand,
      activeQuarterNotes,
      liveSnapshot,
      activeSetSummary: setCatalog
        ? {
            setName: setCatalog.setName,
            isKronosStructure: setCatalog.isKronosStructure,
            totalFiles: setCatalog.totalFiles,
            soundsCount: setCatalog.sounds.length,
            combisCount: setCatalog.combis.length,
            stylesCount: setCatalog.stylesCount,
            kscCount: setCatalog.kscCount,
            kmpCount: setCatalog.kmpOnlyCount,
            ksfCount: setCatalog.ksfCount,
            wavCount: setCatalog.wavCount,
            sngCount: setCatalog.sngCount,
            sampleSounds: setCatalog.sounds.slice(0, 35).map((s) => `${s.name} (${s.bankLabel})`),
            sampleCombis: setCatalog.combis.slice(0, 25).map((c) => `${c.name} (${c.bankLabel})`),
            sampleNamesPreview: setCatalog.sampleNamesPreview.slice(0, 25),
          }
        : null,
    },
  };
}

function resolveNoteArg(raw: unknown): NoteName | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (NOTE_NAMES.includes(upper as NoteName)) return upper as NoteName;
  const extracted = extractNoteTokens(normalizeAr(raw));
  return extracted[0] || null;
}

/**
 * Executes a Function Call from Google Gemini ("executeAppCommand") OR legacy tools safely across UI & Hardware MIDI.
 */
export function executeUnifiedAppCommand(
  call: HybridFunctionCall,
  actions: LocalCopilotActions,
  sourceUserMessage?: string
): { handled: boolean; summaryText: string; shortStatusText: string } {
  if (typeof sourceUserMessage === 'string' && !hasExplicitExecutionCommand(sourceUserMessage)) {
    return { handled: false, summaryText: '', shortStatusText: '' };
  }
  const isAr = actions.lang === 'ar';
  const args = (call.args || {}) as Record<string, unknown>;

  // Map legacy tool names if any
  let category = String(args.category || '').toLowerCase();
  if (!category) {
    if (call.name === 'selectSound') category = 'sound';
    else if (call.name === 'setMaqamScale') category = 'maqam';
    else if (call.name === 'tuneQuarterNotes') category = 'quarter_tones';
    else if (call.name === 'resetMaqamScale') category = 'reset_tashreeq';
    else if (call.name === 'sendMidiPanic') category = 'panic';
  }

  const query = typeof args.query === 'string' ? args.query.trim() : typeof args.soundQuery === 'string' ? args.soundQuery.trim() : typeof args.maqamName === 'string' ? args.maqamName.trim() : '';
  const action = typeof args.action === 'string' ? args.action.toLowerCase().trim() : '';
  const bankNum = typeof args.bankNumber === 'number' && Number.isFinite(args.bankNumber) ? args.bankNumber : undefined;
  const perfNum = typeof args.performanceNumber === 'number' && Number.isFinite(args.performanceNumber) ? args.performanceNumber : undefined;
  const valNum = typeof args.value === 'number' && Number.isFinite(args.value) ? args.value : undefined;
  const secValNum = typeof args.secondaryValue === 'number' && Number.isFinite(args.secondaryValue) ? args.secondaryValue : undefined;

  if (category === 'panic') {
    actions.onPanic();
    return {
      handled: true,
      shortStatusText: isAr ? 'MIDI Panic: تم كتم كل النوتات ✓' : 'MIDI Panic: All Notes Off ✓',
      summaryText: isAr ? 'تم إرسال MIDI Panic وكتم جميع النوتات العالقة فوراً.' : 'Sent MIDI Panic (All Notes Off).',
    };
  }

  if (category === 'clean_midi') {
    const report = runSmartMidiDiagnosticsAndClean();
    return {
      handled: true,
      shortStatusText: isAr ? 'تم تنظيف وفحص الميدي ✓' : 'MIDI Cleaned & Audited ✓',
      summaryText: isAr
        ? `تم تنظيف جميع قنوات الميدي (Ch 1..16) دون المساس بالتشريق (${report.hasOutput ? report.outputNames.join(', ') : 'بدون كابل'}).`
        : 'Cleaned MIDI across Ch 1..16 without changing Tashreeq.',
    };
  }

  if (category === 'reset_tashreeq') {
    actions.onResetTashreeq();
    return {
      handled: true,
      shortStatusText: isAr ? 'تم تصفير التشريق (0¢) ✓' : 'Tashreeq Reset (0¢) ✓',
      summaryText: isAr ? 'تمت إعادة التشريق إلى الوضع الطبيعي (0¢).' : 'Scale tuning reset to Natural (0¢).',
    };
  }

  if (category === 'restore_fx') {
    const restored = restoreDefaultFxAndAudio();
    return {
      handled: true,
      shortStatusText: isAr ? 'تمت استعادة المؤثرات (Restore FX) ✓' : 'FX Restored ✓',
      summaryText: isAr
        ? `تم تنفيذ Restore FX وإرجاع المؤثرات والماسترينغ للوضع المصنعي (${restored.nameAr}).`
        : `Restored FX & Mastering to factory default (${restored.nameEn}).`,
    };
  }

  if (category === 'recorder') {
    const recAction = action === 'stop_rec' ? 'stop_rec' : 'start_rec';
    try {
      window.dispatchEvent(new CustomEvent('korg-ai-recorder-command', { detail: { action: recAction } }));
      if (recAction === 'start_rec' && !autoBassEngine.getState().isRecording) {
        void autoBassEngine.startRecordingFresh();
      }
    } catch {}
    return {
      handled: true,
      shortStatusText: recAction === 'start_rec' ? (isAr ? 'بدأ التسجيل ✓' : 'Recording Started ✓') : (isAr ? 'تم إيقاف التسجيل ✓' : 'Recording Stopped ✓'),
      summaryText: recAction === 'start_rec' ? (isAr ? 'تم بدء التسجيل.' : 'Recording started.') : (isAr ? 'تم إيقاف وحفظ التسجيل.' : 'Recording stopped.'),
    };
  }

  if (category === 'maqam') {
    const normQ = normalizeAr(phoneticCorrectArabic(query));
    const maqamDef = MAQAM_DEFS.find((m) => m.keywords.test(normQ));
    const root = resolveNoteArg(args.rootNote) || extractNoteTokens(normQ)[0] || maqamDef?.defaultRoot || 'D';
    if (maqamDef) {
      const qNotes = maqamDef.computeQuarterNotes(root);
      if (qNotes.length === 0) {
        actions.onResetTashreeq();
        return {
          handled: true,
          shortStatusText: isAr ? `${maqamDef.nameAr} ${root} (0¢) ✓` : `${maqamDef.nameEn} ${root} (0¢) ✓`,
          summaryText: isAr
            ? `تم ضبط ${maqamDef.nameAr} على ${NOTE_ARABIC_NAMES[root]?.ar || root} (بدون ربع تون 0¢).`
            : `Applied ${maqamDef.nameEn} on ${root} (0¢).`,
        };
      }
      actions.onApplyMaqam(qNotes, `${maqamDef.nameAr} ${NOTE_ARABIC_NAMES[root]?.ar || root}`);
      return {
        handled: true,
        shortStatusText: isAr ? `${maqamDef.nameAr} (-50¢: ${qNotes.join('+')}) ✓` : `${maqamDef.nameEn} (-50¢: ${qNotes.join('+')}) ✓`,
        summaryText: isAr
          ? `تم تفعيل ${maqamDef.nameAr} على ${NOTE_ARABIC_NAMES[root]?.ar || root} وتشريق: ${formatNotesAr(qNotes)}.`
          : `Applied ${maqamDef.nameEn} (${root}): ${formatNotesEn(qNotes)}.`,
      };
    }
  }

  if (category === 'quarter_tones') {
    const rawList = Array.isArray(args.notes) ? args.notes : [];
    const parsed = rawList.map(resolveNoteArg).filter((n): n is NoteName => n !== null);
    const mode = String(args.quarterMode || args.mode || 'replace').toLowerCase();
    const nextNotes =
      mode === 'add'
        ? Array.from(new Set([...actions.activeQuarterNotes, ...parsed]))
        : mode === 'remove'
          ? actions.activeQuarterNotes.filter((n) => !parsed.includes(n))
          : Array.from(new Set(parsed));

    if (nextNotes.length === 0) {
      actions.onResetTashreeq();
      return {
        handled: true,
        shortStatusText: isAr ? 'تم إلغاء التشريق (0¢) ✓' : 'Quarter-tones cleared (0¢) ✓',
        summaryText: isAr ? 'تمت إعادة التشريق للوضع الطبيعي (0¢).' : 'Quarter-tones cleared (0¢).',
      };
    }
    actions.onApplyMaqam(nextNotes, nextNotes.join(' + '));
    return {
      handled: true,
      shortStatusText: isAr ? `تشريق ${nextNotes.join('+')} (-50¢) ✓` : `Tuned ${nextNotes.join('+')} (-50¢) ✓`,
      summaryText: isAr ? `تم تشريق (-50¢): ${formatNotesAr(nextNotes)}.` : `Quarter-tuned (-50¢): ${formatNotesEn(nextNotes)}.`,
    };
  }

  if (category === 'sound') {
    if (action === 'next_sound' || action === 'prev_sound') {
      const nextPad = getNextOrPrevSoundPad(action === 'prev_sound' ? 'prev' : 'next');
      if (nextPad) {
        const info = triggerSavedPad(nextPad, actions.activeBrand, actions.keyboardMode);
        return {
          handled: true,
          shortStatusText: isAr ? `صوت: ${nextPad.name} ✓` : `Sound: ${nextPad.name} ✓`,
          summaryText: isAr
            ? `تم فتح الصوت "${nextPad.name}" (${info.bankLabelAr} · #${info.performanceNumber}).`
            : `Loaded sound "${nextPad.name}" (${info.bankLabelAr} · #${info.performanceNumber}).`,
        };
      }
    }
    const savedPads = loadSavedStageSoundPads();
    const normSrc = sourceUserMessage ? normalizeAr(phoneticCorrectArabic(sourceUserMessage)) : '';
    const explicitBankInfo = normSrc ? parseExplicitTargetBankFromText(normSrc) : {};
    const explicitFromArgs =
      typeof bankNum === 'number'
        ? Math.max(1, Math.min(16, bankNum === 0 ? 1 : bankNum <= 16 ? bankNum : 1))
        : undefined;
    const explicitTargetBank = explicitBankInfo.bankPage ?? explicitFromArgs;
    const activeSoundBank = getActiveOpenBankPage('sound');

    if (typeof explicitTargetBank === 'number' && typeof perfNum === 'number') {
      const safeP = Math.max(1, Math.min(40, Math.round(perfNum)));
      const matched = savedPads.find(
        (p) =>
          Math.max(1, Math.min(16, Number(p.page) || (p.bankNumber ?? 0) + 1)) === explicitTargetBank &&
          (p.performanceNumber ?? (p.slotIndex ?? 0) + 1) === safeP
      );
      if (matched) {
        const info = triggerSavedPad(matched, actions.activeBrand, actions.keyboardMode);
        return {
          handled: true,
          shortStatusText: isAr ? `صوت: ${matched.name} ✓` : `Sound: ${matched.name} ✓`,
          summaryText: isAr
            ? `تم فتح صوت "${matched.name}" (${info.bankLabelAr} · #${info.performanceNumber}) وإرساله للأورج.`
            : `Opened "${matched.name}" (${info.bankLabelAr} · #${info.performanceNumber}).`,
        };
      }
    }

    if (query) {
      const tokens = normalizeAr(phoneticCorrectArabic(query)).split(/\s+/).filter((t) => t.length >= 2);
      const bankLockRes = searchPadsWithBankLock(tokens.length ? tokens : [query], 'sound', {
        explicitBankPage: explicitTargetBank,
        isUserGroup: explicitBankInfo.isUserGroup,
        activeBankPage: activeSoundBank,
        minThreshold: 0.58,
      });
      if (bankLockRes.status === 'matched' && bankLockRes.winner) {
        const info = triggerSavedPad(bankLockRes.winner.pad, actions.activeBrand, actions.keyboardMode);
        return {
          handled: true,
          shortStatusText: isAr ? `صوت: ${bankLockRes.winner.exactName} ✓` : `Sound: ${bankLockRes.winner.exactName} ✓`,
          summaryText: isAr
            ? `تم فتح صوت "${bankLockRes.winner.exactName}" (${info.bankLabelAr} · #${info.performanceNumber}) وإرساله للأورج.`
            : `Opened "${bankLockRes.winner.exactName}" (${info.bankLabelAr} · #${info.performanceNumber}).`,
        };
      }
      if ((bankLockRes.status === 'not_in_active_bank' || bankLockRes.status === 'ambiguous') && bankLockRes.choices.length > 0) {
        return {
          handled: true,
          shortStatusText: isAr ? `قفل البنك: يرجى التحديد` : `Bank Lock: Clarify`,
          summaryText: isAr
            ? `بحسب قفل البنك، لم يتم تغيير الصوت تلقائياً. الخيارات المتاحة: ${bankLockRes.choices.map((c) => `[${c.exactName} — ${c.bankLabelAr}]`).join(' · ')}`
            : `Bank Lock prevented auto-switching across banks. Options: ${bankLockRes.choices.map((c) => `[${c.exactName} — ${c.bankLabelAr}]`).join(' · ')}`,
        };
      }
    }
  }

  if (category === 'style') {
    const savedStyles = loadSavedStageStylePads();
    const normSrc = sourceUserMessage ? normalizeAr(phoneticCorrectArabic(sourceUserMessage)) : '';
    const explicitBankInfo = normSrc ? parseExplicitTargetBankFromText(normSrc) : {};
    const explicitStyleBank =
      explicitBankInfo.bankPage && explicitBankInfo.bankPage <= 8
        ? explicitBankInfo.bankPage
        : typeof bankNum === 'number'
        ? Math.max(1, Math.min(8, Math.round(bankNum === 0 ? 1 : bankNum)))
        : undefined;
    const activeStyleBank = getActiveOpenBankPage('style');

    if (typeof explicitStyleBank === 'number' && typeof perfNum === 'number') {
      const slotNum = Math.max(1, Math.min(8, Math.round(perfNum)));
      const matched = savedStyles.find((p) => (p.page ?? 1) === explicitStyleBank && (p.slotIndex ?? 0) + 1 === slotNum);
      if (matched) {
        triggerSavedStylePad(matched, true);
        return {
          handled: true,
          shortStatusText: isAr ? `إيقاع: ${matched.name} ✓` : `Style: ${matched.name} ✓`,
          summaryText: isAr ? `تم تشغيل إيقاع "${matched.name}".` : `Started style "${matched.name}".`,
        };
      }
    }

    if (query) {
      const tokens = normalizeAr(phoneticCorrectArabic(query)).split(/\s+/).filter((t) => t.length >= 2);
      const styleLockRes = searchPadsWithBankLock(tokens.length ? tokens : [query], 'style', {
        explicitBankPage: explicitStyleBank,
        activeBankPage: activeStyleBank,
        minThreshold: 0.58,
      });
      if (styleLockRes.status === 'matched' && styleLockRes.winner) {
        triggerSavedStylePad(styleLockRes.winner.pad, true);
        return {
          handled: true,
          shortStatusText: isAr ? `إيقاع: ${styleLockRes.winner.exactName} ✓` : `Style: ${styleLockRes.winner.exactName} ✓`,
          summaryText: isAr ? `تم تشغيل إيقاع "${styleLockRes.winner.exactName}".` : `Started style "${styleLockRes.winner.exactName}".`,
        };
      }
      if ((styleLockRes.status === 'not_in_active_bank' || styleLockRes.status === 'ambiguous') && styleLockRes.choices.length > 0) {
        return {
          handled: true,
          shortStatusText: isAr ? `قفل البنك: يرجى تحديد الإيقاع` : `Bank Lock: Clarify Style`,
          summaryText: isAr
            ? `بحسب قفل البنك، لم يتم تبديل الإيقاع تلقائياً. الخيارات المتاحة: ${styleLockRes.choices.map((c) => `[${c.exactName} — ${c.bankLabelAr}]`).join(' · ')}`
            : `Bank Lock prevented auto-switching style bank. Options: ${styleLockRes.choices.map((c) => `[${c.exactName} — ${c.bankLabelAr}]`).join(' · ')}`,
        };
      }
    }
  }

  if (category === 'mixer') {
    if (action === 'reset_mixer') {
      resetAllMixerTracks();
      return {
        handled: true,
        shortStatusText: isAr ? 'تمت إعادة ضبط الميكسر ✓' : 'Mixer Reset ✓',
        summaryText: isAr ? 'تمت إعادة ضبط جميع قنوات الميكسر والبان.' : 'Reset all mixer volumes and pan.',
      };
    }
    const rawTrack = String(args.track || 'upper1').toLowerCase();
    const trackMap: Record<string, MixerTrackId> = {
      upper1: 'upper1',
      upper2: 'upper2',
      upper3: 'upper3',
      lower: 'lower',
      bass: 'bass',
      rhythm: 'rhythm',
    };
    const trackId: MixerTrackId = trackMap[rawTrack] || 'upper1';
    const label = getTrackDisplayName(trackId, isAr);

    if (action === 'mute') {
      setMixerTrackMute(trackId, true);
      return {
        handled: true,
        shortStatusText: isAr ? `تم كتم ${label} ✓` : `Muted ${label} ✓`,
        summaryText: isAr ? `تم كتم مسار ${label}.` : `Muted ${label}.`,
      };
    }
    if (action === 'unmute') {
      const res = setMixerTrackMute(trackId, false);
      return {
        handled: true,
        shortStatusText: isAr ? `تم تشغيل ${label} ✓` : `Unmuted ${label} ✓`,
        summaryText: isAr ? `تم فك كتم ${label} (${res.volume}/127).` : `Unmuted ${label} (${res.volume}/127).`,
      };
    }
    if (action === 'pan') {
      const panVal = valNum !== undefined ? valNum : 64;
      setMixerTrackPan(trackId, panVal);
      return {
        handled: true,
        shortStatusText: `${label} Pan=${Math.round(panVal)} ✓`,
        summaryText: isAr ? `تم ضبط Pan لمسار ${label} إلى ${Math.round(panVal)}.` : `Set ${label} Pan to ${Math.round(panVal)}.`,
      };
    }
    if (valNum !== undefined) {
      const ccVol = valNum <= 100 ? Math.round((Math.max(0, valNum) / 100) * 127) : Math.min(127, Math.round(valNum));
      const updated = setMixerTrackVolume(trackId, ccVol);
      const pct = Math.round((updated.volume / 127) * 100);
      return {
        handled: true,
        shortStatusText: `${label}: ${pct}% ✓`,
        summaryText: isAr ? `تم ضبط مستوى ${label} إلى ${pct}%.` : `Set ${label} volume to ${pct}%.`,
      };
    }
  }

  if (category === 'mastering') {
    const presetId = query || 'pa4x_live_stage';
    const applied = applyMasteringPresetById(presetId);
    return {
      handled: true,
      shortStatusText: isAr ? `ماسترينغ: ${applied.nameAr} ✓` : `Mastering: ${applied.nameEn} ✓`,
      summaryText: isAr ? `تم تفعيل ماسترينغ "${applied.nameAr}".` : `Applied mastering preset "${applied.nameEn}".`,
    };
  }

  if (category === 'effects') {
    if (action === 'dry') {
      setEffectsReverbAndChorus({ dry: true });
      return {
        handled: true,
        shortStatusText: isAr ? 'صوت صافي (بدون صدى) ✓' : 'Dry Sound Applied ✓',
        summaryText: isAr ? 'تم تصفية الصوت وإيقاف Reverb/Delay.' : 'Cleared Reverb & Delay.',
      };
    }
    const revCc = valNum !== undefined ? Math.round((Math.min(100, Math.max(0, valNum)) / 100) * 127) : undefined;
    const choCc = secValNum !== undefined ? Math.round((Math.min(100, Math.max(0, secValNum)) / 100) * 127) : undefined;
    const fxRes = setEffectsReverbAndChorus({ reverb: revCc, chorus: choCc });
    return {
      handled: true,
      shortStatusText: `Reverb=${fxRes.reverbCc} · Chorus=${fxRes.chorusCc} ✓`,
      summaryText: isAr ? `تم ضبط المؤثرات (Reverb=${fxRes.reverbCc}, Delay=${fxRes.chorusCc}).` : `Updated Effects (Reverb=${fxRes.reverbCc}, Delay=${fxRes.chorusCc}).`,
    };
  }

  if (category === 'filter') {
    const fRes = setFilterCutoffAndResonance({
      cutoff: valNum,
      resonance: secValNum,
    });
    return {
      handled: true,
      shortStatusText: `Cutoff=${fRes.cutoff} · Res=${fRes.resonance} ✓`,
      summaryText: isAr ? `تم ضبط الفلتر (Cutoff=${fRes.cutoff}, Res=${fRes.resonance}).` : `Updated Filter (Cutoff=${fRes.cutoff}, Res=${fRes.resonance}).`,
    };
  }

  if (category === 'transport') {
    const idx = Math.max(1, Math.min(4, Math.round(valNum || 1)));
    if (action === 'start') {
      if (actions.activeBrand === 'yamaha') sendYamahaStyleStartStop('start');
      else midiEngine.sendArrangerCommand('start');
      try { window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { isPlaying: true } })); } catch {}
      return { handled: true, shortStatusText: isAr ? 'تشغيل الإيقاع ✓' : 'Rhythm Started ✓', summaryText: isAr ? 'تم تشغيل الإيقاع.' : 'Rhythm started.' };
    }
    if (action === 'stop') {
      if (actions.activeBrand === 'yamaha') sendYamahaStyleStartStop('stop');
      else midiEngine.sendArrangerCommand('stop');
      try { window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { isPlaying: false } })); } catch {}
      return { handled: true, shortStatusText: isAr ? 'إيقاف الإيقاع ✓' : 'Rhythm Stopped ✓', summaryText: isAr ? 'تم إيقاف الإيقاع.' : 'Rhythm stopped.' };
    }
    const elemType = (['break', 'fill', 'variation', 'intro', 'ending'].includes(action) ? action : 'variation') as 'break' | 'fill' | 'variation' | 'intro' | 'ending';
    if (actions.activeBrand === 'yamaha') sendYamahaStyleControl(elemType, idx);
    else midiEngine.sendStyleElement(elemType, idx);
    if (elemType === 'variation') {
      try { window.dispatchEvent(new CustomEvent('korg-stage-rhythm-state', { detail: { variation: idx } })); } catch {}
    }
    return {
      handled: true,
      shortStatusText: `${elemType.toUpperCase()} ${idx} ✓`,
      summaryText: isAr ? `تم تنفيذ ${elemType} ${idx}.` : `Executed ${elemType} ${idx}.`,
    };
  }

  if (category === 'transpose' && valNum !== undefined) {
    const tVal = setGlobalTransposeValue(valNum);
    return {
      handled: true,
      shortStatusText: `Transpose: ${tVal > 0 ? `+${tVal}` : tVal} ✓`,
      summaryText: isAr ? `تم ضبط الترانسبوز إلى ${tVal > 0 ? `+${tVal}` : tVal}.` : `Transpose set to ${tVal}.`,
    };
  }

  if (category === 'octave' && valNum !== undefined) {
    const oVal = setGlobalOctaveValue(valNum);
    return {
      handled: true,
      shortStatusText: `Octave: ${oVal > 0 ? `+${oVal}` : oVal} ✓`,
      summaryText: isAr ? `تم ضبط الأوكتاف إلى ${oVal > 0 ? `+${oVal}` : oVal}.` : `Octave set to ${oVal}.`,
    };
  }

  if (category === 'tempo' && valNum !== undefined) {
    const bpm = setTempoBpmValue(valNum, actions.activeBrand);
    return {
      handled: true,
      shortStatusText: `Tempo: ${bpm} BPM ✓`,
      summaryText: isAr ? `تم ضبط السرعة إلى ${bpm} BPM.` : `Tempo set to ${bpm} BPM.`,
    };
  }

  if (category === 'navigate') {
    const validTabs = new Set(['stage', 'tashreeq', 'pitch', 'karaoke', 'bass', 'breath', 'effects', 'pa_manager', 'settings']);
    const tab = validTabs.has(query) ? query : 'stage';
    try {
      window.dispatchEvent(new CustomEvent('korg-app-navigate-tab', { detail: { tab } }));
    } catch {}
    return {
      handled: true,
      shortStatusText: isAr ? `فتح ${tab} ✓` : `Opened ${tab} ✓`,
      summaryText: isAr ? `تم الانتقال إلى ${tab}.` : `Opened ${tab}.`,
    };
  }

  return { handled: false, summaryText: '', shortStatusText: '' };
}

/**
 * Online-Only Free Public General AI Fallback (Pollinations + Wikipedia, Zero API Key)
 * Used when /api/ai/copilot server endpoint is unavailable (e.g. static Capacitor APK).
 */
export async function queryFreePublicGeneralAi(
  userQuestion: string,
  _lang: 'ar' | 'en',
  recentHistory: CopilotHistoryItem[] = [],
  contextPayload?: ReturnType<typeof buildHybridAiContextPayload>
): Promise<string | null> {
  const replyLang = detectMessageLanguage(userQuestion);
  const isAr = replyLang === 'ar';
  const snap = contextPayload?.activeContext?.liveSnapshot;
  const appStateJson = JSON.stringify({
    app: {
      name: 'Maqam Stage Pro',
      activeTab: snap?.activeTab || 'stage',
      supportedBrands: ['korg', 'yamaha'],
      activeBrand: contextPayload?.activeContext?.activeBrand || 'korg',
    },
    midi: {
      connected: Boolean(snap?.midiConnected),
      deviceName: snap?.connectedDeviceName || null,
      channels: snap?.channels || null,
    },
    stage: {
      activeSoundName: snap?.activeSoundName || null,
      activeStyleName: snap?.activeStyleName || null,
      activeQuarterNotes: contextPayload?.activeContext?.activeQuarterNotes || [],
      tempoBpm: snap?.tempoBpm ?? 118,
    },
    mixer: snap?.mixerTracks || [],
    mastering: snap?.mastering
      ? {
          activePresetId: snap.mastering.activePresetId,
          maxxVolume: snap.mastering.maxxVolume,
        }
      : null,
    savedSounds: (contextPayload?.soundsCatalog || []).slice(0, 24).map((s) => s.name),
    savedStyles: (contextPayload?.stylesCatalog || []).slice(0, 24).map((s) => s.name),
  });
  const systemPrompt = [
    'You are an unrestricted, helpful, natural AI assistant inside Maqam Stage Pro.',
    'Answer freely in any domain (music, coding, programming, technical help, or general chat) in the user’s language/dialect without canned templates.',
    `Silent appState=${appStateJson}`,
  ].join('\n');

  const historyMessages = recentHistory
    .slice(-6)
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .map((m) => ({
      role: m.sender === 'user' ? ('user' as const) : ('assistant' as const),
      content: m.text.trim().slice(0, 900),
    }));

  // 1. Primary fallback: Pollinations OpenAI Chat Completions POST endpoint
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
        temperature: 0.55,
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

  // 2. Secondary fallback: Pollinations simple GET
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

  // Guard: never hit random Wikipedia pages for short/conversational messages.
  // Return a contextual Set/Music reply instead if Pollinations is unreachable.
  const convFallback = matchShortConversationalMessage(userQuestion);
  if (convFallback?.replyText) {
    return convFallback.replyText;
  }

  const trimmedTokens = userQuestion
    .replace(/[؟?!.,،"'()[\]{}:/\\]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const looksExplicitEncyclopedia =
    trimmedTokens.length >= 3 &&
    /(?:ما\s*هو|ما\s*هي|من\s*هو|من\s*هي|تعريف|تاريخ|ويكيبيديا|wikipedia|what\s+is|who\s+is|history\s+of)/i.test(
      userQuestion
    );

  // 3. Tertiary fallback: Wikipedia ONLY for explicit encyclopedic knowledge questions
  if (looksExplicitEncyclopedia) {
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
  }

  return null;
}

export interface HybridAttachmentPayload {
  mediaAttachments?: Array<{
    mimeType: string;
    data: string;
    fileName?: string;
    kind?: string;
  }>;
  fileAnalysisReport?: Record<string, unknown>;
  technicalSummaryText?: string;
}

export function buildSilentAppStateJson(payload: {
  soundsCatalog: Array<{ id: string; name: string; bankNumber: number; performanceNumber: number }>;
  stylesCatalog: Array<{ id: string; name: string; bankNumber: number; performanceNumber: number }>;
  activeContext: Record<string, unknown>;
}) {
  return payload;
}

export const copilotTools: any[] = [
  {
    name: 'executeAppCommand',
    description: 'Execute an app command or parameter change on the synthesizer or UI (sound, style, maqam, mixer, mastering, transport, navigation).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'The command action name (e.g. select_sound_pad, select_style_pad, select_maqam, set_mixer_volume, set_tempo, set_transpose, set_mastering_preset, navigate_tab, etc.)',
        },
        query: {
          type: 'STRING',
          description: 'Search query or parameter value string (sound name, style name, maqam, preset ID, tab name).',
        },
        bankNumber: {
          type: 'NUMBER',
          description: 'Bank or page number (0-15 or 1-8).',
        },
        performanceNumber: {
          type: 'NUMBER',
          description: 'Performance or slot number (1-40 or 1-8).',
        },
        value: {
          type: 'NUMBER',
          description: 'Numeric value (volume percentage 0-100, tempo BPM, transposition semitones, octave).',
        },
        secondaryValue: {
          type: 'NUMBER',
          description: 'Secondary numeric value (e.g., chorus CC).',
        },
        rootNote: {
          type: 'STRING',
          description: 'Root note for maqam (e.g. C, D, C#, Eb).',
        },
        track: {
          type: 'STRING',
          description: 'Mixer track id (upper1, upper2, lower, acc1..acc5, drum, bass).',
        },
      },
      required: ['action'],
    },
  },
];

/**
 * Primary Online Hybrid AI Query:
 * 1) Server-side Google Gemini (/api/ai/copilot) with full Function Calling & Multimodal InlineData
 * 2) Seamless fallback to public AI when running static/offline-server APK
 */
export async function queryHybridGeminiBrain(
  userMessage: string,
  lang: 'ar' | 'en',
  recentHistory: CopilotHistoryItem[],
  contextPayload: ReturnType<typeof buildHybridAiContextPayload>,
  attachmentPayload?: HybridAttachmentPayload
): Promise<HybridBrainResponse | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  const hasImageAttachment = Boolean(
    attachmentPayload?.mediaAttachments?.some((m) => m.mimeType?.startsWith('image/'))
  );

  try {
    const appStateJson = hasImageAttachment
      ? undefined
      : JSON.stringify(buildSilentAppStateJson({
          soundsCatalog: contextPayload.soundsCatalog,
          stylesCatalog: contextPayload.stylesCatalog,
          activeContext: contextPayload.activeContext,
        }));

    const directRes = await queryGeminiDirectClient({
      userMessage,
      history: recentHistory.slice(-25),
      mediaAttachments: attachmentPayload?.mediaAttachments,
      fileAnalysisReport: hasImageAttachment ? undefined : attachmentPayload?.fileAnalysisReport,
      technicalSummaryText: hasImageAttachment ? undefined : attachmentPayload?.technicalSummaryText,
      appStateJson,
      functionDeclarations: hasImageAttachment ? undefined : copilotTools,
    });

    if (directRes.text && directRes.text.trim().length > 0) {
      return {
        source: hasImageAttachment || (Array.isArray(directRes.functionCalls) && directRes.functionCalls.length > 0) ? 'gemini' : 'public_ai',
        text: directRes.text.trim(),
        functionCalls: Array.isArray(directRes.functionCalls) ? directRes.functionCalls : [],
      };
    }
  } catch {
    // Continue to fallback
  }

  // Never fall back to text-only AI (which injects app sound lists) when analyzing an image attachment
  if (hasImageAttachment) {
    return null;
  }

  // Fallback for general text or binary file summaries
  const fallbackPrompt = attachmentPayload?.technicalSummaryText
    ? `${userMessage}\n\n${attachmentPayload.technicalSummaryText}`
    : userMessage;

  const publicText = await queryFreePublicGeneralAi(fallbackPrompt, lang, recentHistory, contextPayload);
  if (publicText && publicText.trim().length > 0) {
    return {
      source: 'public_ai',
      text: publicText.trim(),
      functionCalls: [],
    };
  }

  return null;
}

export function buildOfflineNonMusicMessage(lang: 'ar' | 'en'): string {
  if (lang === 'ar') {
    return 'أنت الآن في وضع الأوفلاين (بدون إنترنت): أنفّذ فوراً جميع أوامر المسرح والأورج والمقامات والطبوع التونسية. للأسئلة العامة المتصلة، اتصل بالإنترنت للتواصل مع المساعد الذكي المفتوح.';
  }
  return 'Offline Stage Mode active: all keyboard, MIDI, and Maqam/Tubu commands work instantly. Connect to the internet to ask the online AI assistant general questions.';
}

export function buildLocalFallbackHelpReply(lang: 'ar' | 'en'): string {
  if (lang === 'ar') {
    return `يمكنني مساعدتك فوراً في كل ما يخص الموسيقى والأورج:\n• تطبيق المقامات والطبوع: "بياتي لا"، "راست دو"، "الذيل"، "المزموم"، "الأصبعين"، "الفزاني".\n• التحكم الشامل: الأصوات، الإيقاعات، الميكسر، MAXX EQ، Restore FX، والتسجيل.\n• مقارنة الموديلات والسيتات: "مقارنة Pa5X و Pa4X"، "موديلات Yamaha"، "تحويل KMP و SET".\n• صيانة الـ MIDI: "كابل OTG"، "البلوتوث BLE"، "SysEx"، أو "القنوات Ch 1..16".`;
  }
  return `I can help immediately with music & keyboards:\n• Maqamat & Tunisian Tubu: "Bayati A", "Rast C", "Dhil", "Mazmoum", "Isbaein", "Fezzani".\n• Full MIDI Control: Sounds, Styles, Mixer, MAXX EQ, Restore FX, Recording.\n• Models & Sets: "Pa5X vs Pa4X", "Yamaha PSR-A5000", "KMP/SET conversion".\n• Troubleshooting: "USB OTG", "Bluetooth BLE", "SysEx", "Ch 1..16".`;
}
