/**
 * Universal MIDI Instrument & Oriental Style Auto-Naming Database
 * Supports GM1/GM2 (0..127), Korg PA / Triton / Kronos, and Yamaha XG / PSR / Genos.
 */

export interface QuickTagOption {
  labelAr: string;
  labelEn: string;
  category: 'sound' | 'style';
}

export const QUICK_ORIENTAL_WESTERN_TAGS: QuickTagOption[] = [
  // Oriental & Lead Sounds
  { labelAr: 'قانون', labelEn: 'Qanun', category: 'sound' },
  { labelAr: 'عود', labelEn: 'Oud', category: 'sound' },
  { labelAr: 'ناي', labelEn: 'Nay', category: 'sound' },
  { labelAr: 'كمان', labelEn: 'Violin', category: 'sound' },
  { labelAr: 'صولو', labelEn: 'Solo Lead', category: 'sound' },
  { labelAr: 'ربابة', labelEn: 'Rababa', category: 'sound' },
  { labelAr: 'بزق', labelEn: 'Buzuq', category: 'sound' },
  { labelAr: 'أكورديون', labelEn: 'Accordion', category: 'sound' },
  { labelAr: 'سترينغز', labelEn: 'Strings', category: 'sound' },
  // Oriental & Popular Rhythms / Styles
  { labelAr: 'مقسوم', labelEn: 'Maqsoum', category: 'style' },
  { labelAr: 'لف', labelEn: 'Laff', category: 'style' },
  { labelAr: 'صعيدي', labelEn: 'Saidi', category: 'style' },
  { labelAr: 'بلدي', labelEn: 'Baladi', category: 'style' },
  { labelAr: 'زفة', labelEn: 'Zaffa', category: 'style' },
  { labelAr: 'خبيتي', labelEn: 'Khubaiti', category: 'style' },
  { labelAr: 'سامري', labelEn: 'Samri', category: 'style' },
  { labelAr: 'كتكفتي', labelEn: 'Katakofti', category: 'style' },
  { labelAr: 'شعبي', labelEn: 'Shaabi', category: 'style' },
];

export const GM_PROGRAM_NAMES: readonly string[] = [
  // 0-7 Piano
  'Acoustic Grand Piano',
  'Bright Acoustic Piano',
  'Electric Grand Piano',
  'Honky-Tonk Piano',
  'Electric Piano 1',
  'Electric Piano 2',
  'Harpsichord',
  'Clavinet',
  // 8-15 Chromatic Percussion
  'Celesta',
  'Glockenspiel',
  'Music Box',
  'Vibraphone',
  'Marimba',
  'Xylophone',
  'Tubular Bells',
  'Santur / Dulcimer',
  // 16-23 Organ
  'Drawbar Organ',
  'Percussive Organ',
  'Rock Organ',
  'Church Organ',
  'Reed Organ',
  'Accordion',
  'Harmonica',
  'Tango Accordion',
  // 24-31 Guitar
  'Nylon Guitar',
  'Steel Guitar',
  'Jazz Guitar',
  'Clean Guitar',
  'Muted Guitar',
  'Overdriven Guitar',
  'Distortion Guitar',
  'Guitar Harmonics',
  // 32-39 Bass
  'Acoustic Bass',
  'Finger Bass',
  'Picked Bass',
  'Fretless Bass',
  'Slap Bass 1',
  'Slap Bass 2',
  'Synth Bass 1',
  'Synth Bass 2',
  // 40-47 Strings
  'Violin / Kamanja',
  'Viola',
  'Cello',
  'Contrabass',
  'Tremolo Strings',
  'Pizzicato Strings',
  'Orchestral Harp',
  'Timpani',
  // 48-55 Ensemble
  'String Ensemble 1',
  'String Ensemble 2',
  'Synth Strings 1',
  'Synth Strings 2',
  'Choir Aahs',
  'Voice Oohs',
  'Synth Choir',
  'Orchestra Hit',
  // 56-63 Brass
  'Trumpet',
  'Trombone',
  'Tuba',
  'Muted Trumpet',
  'French Horn',
  'Brass Section',
  'Synth Brass 1',
  'Synth Brass 2',
  // 64-71 Reed
  'Soprano Sax',
  'Alto Sax',
  'Tenor Sax',
  'Baritone Sax',
  'Oboe',
  'English Horn',
  'Bassoon',
  'Clarinet',
  // 72-79 Pipe
  'Piccolo',
  'Flute',
  'Recorder',
  'Pan Flute / Nay',
  'Blown Bottle',
  'Shakuhachi',
  'Whistle',
  'Ocarina',
  // 80-87 Synth Lead
  'Square Lead',
  'Sawtooth Lead',
  'Calliope Lead',
  'Chiff Lead',
  'Charang Lead',
  'Solo Voice Lead',
  'Fifths Lead',
  'Bass & Lead',
  // 88-95 Synth Pad
  'New Age Pad',
  'Warm Pad',
  'Polysynth Pad',
  'Choir Pad',
  'Bowed Pad',
  'Metallic Pad',
  'Halo Pad',
  'Sweep Pad',
  // 96-103 Synth FX
  'Rain FX',
  'Soundtrack FX',
  'Crystal FX',
  'Atmosphere FX',
  'Brightness FX',
  'Goblins FX',
  'Echoes FX',
  'Sci-Fi FX',
  // 104-111 Ethnic
  'Sitar',
  'Qanun / Banjo',
  'Shamisen / Buzuq',
  'Oud / Koto',
  'Kalimba',
  'Bagpipe / Mijwiz',
  'Fiddle / Rababa',
  'Shanai / Zokra',
  // 112-119 Percussive
  'Tinkle Bell',
  'Agogo',
  'Steel Drums',
  'Woodblock',
  'Taiko Drum',
  'Melodic Tom',
  'Synth Drum',
  'Reverse Cymbal',
  // 120-127 Sound Effects
  'Guitar Fret Noise',
  'Breath Noise',
  'Seashore',
  'Bird Tweet',
  'Telephone Ring',
  'Helicopter',
  'Applause',
  'Gunshot',
];

const KORG_PA_STYLE_USER_LSB_LABELS: Record<number, string> = {
  15: 'Favorite 1',
  16: 'Favorite 2',
  17: 'Favorite 3',
  18: 'Favorite 4',
  19: 'Favorite 5',
  20: 'Favorite 6',
  21: 'Favorite 7',
  24: 'Favorite 9',
  25: 'Favorite 10',
  26: 'User 2',
  27: 'User 1',
  28: 'Favorite 8',
  29: 'User 3',
};

// Known Korg PA Oriental / Factory Bank+Program overrides (key = "msb:lsb:pc")
const KORG_FACTORY_OVERRIDES: Record<string, string> = {
  // Korg PA Performance / KB Set common Oriental slots (MSB=1)
  '1:0:0': 'Grand Piano Perf',
  '1:0:1': 'Strings Ensemble',
  '1:0:2': 'Arabic Strings',
  '1:0:3': 'Solo Violin',
  '1:0:4': 'Oud Solo',
  '1:0:5': 'Qanun Arabic',
  '1:0:6': 'Nay / Kawala',
  '1:0:7': 'Accordion Musette',
  '1:1:0': 'Mijwiz / Zokra',
  '1:1:1': 'Rababa / Bedouin',
  '1:1:2': 'Buzuq Solo',
  '1:1:3': 'Kamala Brass',
  '1:2:0': 'Triton Solo Lead',
  '1:2:1': 'Saxophone Solo',
  // Korg PA Style Factory common slots (MSB=0)
  '0:0:0': 'Maqsoum 1',
  '0:0:1': 'Saidi 1',
  '0:0:2': 'Baladi 1',
  '0:0:3': 'Wahda 1',
  '0:0:4': 'Laff 1',
  '0:0:5': 'Dabke 1',
  '0:0:6': 'Rumba Arabic',
  '0:0:7': 'Zaffa',
  '0:1:0': 'Khubaiti 1',
  '0:1:1': 'Samri 1',
  '0:1:2': 'Katakofti',
  '0:1:3': 'Shaabi 1',
  '0:1:4': 'Ray / Staifi',
  '0:1:5': 'Mezoued',
  // Korg Oriental Program Bank (MSB=121)
  '121:4:15': 'Santur Arabic',
  '121:4:105': 'Qanun Oriental',
  '121:4:106': 'Buzuq Oriental',
  '121:4:107': 'Oud Oriental',
  '121:4:109': 'Mijwiz / Bagpipe',
  '121:4:110': 'Rababa Oriental',
  '121:4:111': 'Zokra / Mizmar',
};

// Known Yamaha XG / PSR-A5000 / Genos / OR700 Oriental Voices (key = "msb:lsb:pc")
const YAMAHA_XG_ORIENTAL_OVERRIDES: Record<string, string> = {
  '0:112:107': 'Arabic Oud',
  '0:113:107': 'Turkish Oud',
  '0:112:105': 'Arabic Qanun',
  '0:113:105': 'Qanun Tremolo',
  '0:112:75': 'Nay Solo',
  '0:113:75': 'Kawala Flute',
  '0:112:106': 'Buzuq / Saz',
  '0:112:110': 'Rababa',
  '0:112:111': 'Mijwiz / Mizmar',
  '0:112:21': 'Oriental Accordion',
  '0:112:48': 'Arabic Strings',
  '0:112:40': 'Oriental Violin',
  '104:0:0': 'Super Articulation Voice',
};

export interface MidiAutoNameResult {
  name: string;
  isUserBank: boolean;
  userBankLabel?: string;
  bankCategory: 'gm' | 'korg_perf' | 'korg_kb_set' | 'korg_style' | 'yamaha_xg' | 'user';
}

export function resolveCapturedMidiName(params: {
  msb: number;
  lsb: number;
  pc: number;
  channel: number;
  brand?: 'korg' | 'yamaha';
}): MidiAutoNameResult {
  const msb = Math.max(0, Math.min(127, Math.round(Number(params.msb) || 0)));
  const lsb = Math.max(0, Math.min(127, Math.round(Number(params.lsb) || 0)));
  const pc = Math.max(0, Math.min(127, Math.round(Number(params.pc) || 0)));
  const ch = Math.max(1, Math.min(16, Math.round(Number(params.channel) || 1)));
  const slotTwoDigit = String(pc + 1).padStart(2, '0');
  const key = `${msb}:${lsb}:${pc}`;

  // 1. Korg User / Favorite Style Banks (Ch 16 Control, MSB 0, LSB 15..29)
  if (msb === 0 && ch === 16 && KORG_PA_STYLE_USER_LSB_LABELS[lsb]) {
    const bankLabel = KORG_PA_STYLE_USER_LSB_LABELS[lsb];
    const formatted = `${bankLabel} - #${slotTwoDigit}`;
    return {
      name: formatted,
      isUserBank: true,
      userBankLabel: formatted,
      bankCategory: 'user',
    };
  }

  // 2. Korg User Performance / Keyboard Set / Program User Banks
  if (
    (msb === 1 && lsb >= 9) ||
    msb === 63 ||
    msb >= 120 ||
    (ch !== 16 && lsb >= 64 && msb !== 0)
  ) {
    // Check known Korg Oriental Program first (e.g. MSB=121 LSB=4)
    if (KORG_FACTORY_OVERRIDES[key]) {
      return {
        name: KORG_FACTORY_OVERRIDES[key],
        isUserBank: false,
        bankCategory: 'korg_perf',
      };
    }
    const userNum = msb === 1 ? Math.max(1, lsb - 8) : (lsb % 4) + 1;
    const formatted = `User ${userNum} - #${slotTwoDigit}`;
    return {
      name: formatted,
      isUserBank: true,
      userBankLabel: formatted,
      bankCategory: 'user',
    };
  }

  // 3. Yamaha User / Registration Banks
  if (params.brand === 'yamaha' && (msb === 63 || (lsb >= 64 && msb !== 0))) {
    const userNum = (lsb % 4) + 1;
    const formatted = `User ${userNum} - #${slotTwoDigit}`;
    return {
      name: formatted,
      isUserBank: true,
      userBankLabel: formatted,
      bankCategory: 'user',
    };
  }

  // 4. Yamaha XG / Oriental Factory Overrides
  if (YAMAHA_XG_ORIENTAL_OVERRIDES[key]) {
    return {
      name: YAMAHA_XG_ORIENTAL_OVERRIDES[key],
      isUserBank: false,
      bankCategory: 'yamaha_xg',
    };
  }

  // 5. Korg Factory Overrides
  if (KORG_FACTORY_OVERRIDES[key]) {
    return {
      name: KORG_FACTORY_OVERRIDES[key],
      isUserBank: false,
      bankCategory: msb === 0 && ch === 16 ? 'korg_style' : 'korg_perf',
    };
  }

  // 6. Standard Style / Performance Factory Slot on Ch 16
  if (ch === 16) {
    if (msb === 1) {
      return {
        name: `Perf B${lsb + 1} - #${slotTwoDigit}`,
        isUserBank: false,
        bankCategory: 'korg_perf',
      };
    }
    return {
      name: `Style B${lsb + 1} - #${slotTwoDigit}`,
      isUserBank: false,
      bankCategory: 'korg_style',
    };
  }

  // 7. Standard GM1 / GM2 Program Lookup (Ch 1..15)
  const gmName = GM_PROGRAM_NAMES[pc];
  if (gmName) {
    return {
      name: gmName,
      isUserBank: false,
      bankCategory: 'gm',
    };
  }

  return {
    name: `Program #${slotTwoDigit}`,
    isUserBank: false,
    bankCategory: 'gm',
  };
}
