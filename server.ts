import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIMARY_GEMINI_MODEL = 'gemini-2.5-flash';
const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const copilotTools: FunctionDeclaration[] = [
  {
    name: 'executeAppCommand',
    description:
      'Executes a real live MIDI or UI control action inside Maqam Stage Pro. Call this ONLY when the user explicitly commands/requests changing or controlling something (loading a sound/style, applying a maqam/tabaa/quarter-tone, changing mixer volume/mute/pan, applying MAXX EQ/mastering/Restore FX/filters, transport start/stop/fill/variation/break/intro/ending, transpose/octave/tempo, opening a tab, starting/stopping recording, panic, or MIDI clean). NEVER call this for informational questions, explanations, comparisons, or casual conversation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description:
            'Action category: "sound" | "style" | "maqam" | "quarter_tones" | "reset_tashreeq" | "mixer" | "mastering" | "effects" | "restore_fx" | "filter" | "transport" | "transpose" | "octave" | "tempo" | "navigate" | "recorder" | "panic" | "clean_midi".',
        },
        query: {
          type: Type.STRING,
          description:
            'Name or keyword for sound, style, maqam/tabaa (e.g., "Bayati", "Rast", "Dhil", "Mazmoum", "Isbaein", "Fezzani", "Saba", "Hijaz", "Kurd", "Nahawand", "Ajam"), mastering preset ("pa4x_live_stage", "oriental_taqasim", "rai_club_bass", "vocal_clarity", "hall_compensate", "default_preset"), or page tab ("stage", "tashreeq", "pitch", "karaoke", "bass", "breath", "effects", "pa_manager", "settings").',
        },
        bankNumber: {
          type: Type.INTEGER,
          description: 'Optional 0-based bank number (0..7) for sounds or 1-based page number (1..8) for stage banks.',
        },
        performanceNumber: {
          type: Type.INTEGER,
          description: 'Optional 1-based slot/user number inside the bank (1..8).',
        },
        notes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Note names for quarter-tone tuning (-50 cents), e.g. ["E", "B"] or ["D"]. Allowed: C, C#, D, D#, E, F, F#, G, G#, A, A#, B.',
        },
        quarterMode: {
          type: Type.STRING,
          description: 'For quarter_tones: "replace" (default), "add", or "remove".',
        },
        rootNote: {
          type: Type.STRING,
          description: 'Optional root note for a maqam (C, C#, D, D#, E, F, F#, G, G#, A, A#, B).',
        },
        track: {
          type: Type.STRING,
          description: 'Mixer track: "upper1" | "upper2" | "upper3" | "lower" | "bass" | "rhythm".',
        },
        action: {
          type: Type.STRING,
          description:
            'Sub-action: for sound ("load" | "next_sound" | "prev_sound"), mixer ("set_volume" | "mute" | "unmute" | "pan" | "reset_mixer"), transport ("start" | "stop" | "break" | "fill" | "variation" | "intro" | "ending"), effects ("dry" | "set_effects"), recorder ("start_rec" | "stop_rec").',
        },
        value: {
          type: Type.NUMBER,
          description:
            'Numeric value: volume percentage (0..100), pan (0..127; 18=left, 64=center, 110=right), transpose (-12..12), octave (-2..2), tempo BPM (40..240), variation/fill/intro/ending index (1..4), reverb % (0..100), or filter cutoff (0..127).',
        },
        secondaryValue: {
          type: Type.NUMBER,
          description: 'Optional secondary value such as chorus/delay % (0..100) or filter resonance (0..127).',
        },
      },
      required: ['category'],
    },
  },
];

interface CopilotHistoryTurn {
  sender: 'user' | 'assistant';
  text: string;
}

interface CatalogEntry {
  id: string;
  name: string;
  bankNumber: number;
  performanceNumber: number;
}

interface LiveMixerTrackSnapshot {
  id: string;
  label: string;
  volumePct: number;
  muted: boolean;
  pan: number;
}

interface LiveMasteringBandSnapshot {
  freqHz: number;
  gainDb: number;
  q: number;
  enabled: boolean;
}

interface LiveAppStateSnapshot {
  activeTab?: string;
  activeTabLabelAr?: string;
  activeTabLabelEn?: string;
  midiConnected?: boolean;
  midiTransport?: string;
  connectedDeviceName?: string;
  sysexEnabled?: boolean;
  rxMessages?: number;
  channels?: {
    upper1: number;
    upper2: number;
    upper3: number;
    lower: number;
    arranger: number;
  };
  activeSoundName?: string;
  activeSoundBank?: string;
  activeStyleName?: string;
  activeStylePage?: string;
  transpose?: number;
  octave?: number;
  tempoBpm?: number;
  cutoff?: number;
  resonance?: number;
  mixerTracks?: LiveMixerTrackSnapshot[];
  mastering?: {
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
    bands: LiveMasteringBandSnapshot[];
  };
}

interface CopilotRequestBody {
  message?: string;
  history?: CopilotHistoryTurn[];
  soundsCatalog?: CatalogEntry[];
  stylesCatalog?: CatalogEntry[];
  activeContext?: {
    lang?: 'ar' | 'en';
    smartModelLabel?: string;
    activeBrand?: string;
    activeQuarterNotes?: string[];
    liveSnapshot?: LiveAppStateSnapshot;
  };
}

const FULL_APP_BLUEPRINT_PROMPT = `
FULL ARCHITECTURAL BLUEPRINT OF "Maqam Stage Pro" (YOU BUILT EVERY MODULE — NEVER SAY "I don't know the app features"):
1. App Identity & Creator:
   - Name: Maqam Stage Pro.
   - Designed & developed by Wael Chetoui (وائل الشتوي) specifically for live stage musicians.
   - Supported Keyboards: Korg (Pa3X, Pa4X, Pa5X, Pa600, Pa700, Pa1000, Kronos, Triton) & Yamaha (PSR-A5000, Genos, PSR-SX900/SX700, PSR-A3000, OR700).
2. Dual MIDI Engine & Proactive MIDI Sentinel:
   - Supports USB MIDI (OTG), Bluetooth BLE MIDI, and native iOS CoreMIDI bridge simultaneously.
   - Protected MIDI channel routing (Ch 1..16: Upper 1..3, Lower, Bass Ch 5, Drums Ch 10, Control/Perf Ch 16) + SysEx scale/parameter bursts.
   - Proactive MIDI & Cable Sentinel (الطبيب الاستباقي للـ MIDI والكابلات): automatically detects unrecognized USB/OTG cables after 4s or connected keyboards with zero MIDI RX response, alerts the user non-intrusively, and guides them step-by-step without ever modifying Ch 1..16 or saved presets.
3. Stage & Scale Engine (شاشة المسرح والتشريق):
   - Precision Arabic & Tunisian Maqam/Tubu quarter-tone (-50¢) keyboard covering: البياتي (Bayati), الرست (Rast), السيكاه (Sikah), الحجاز (Hijaz), الصبا (Saba), النهاوند (Nahawand), الكرد (Kurd), العجم (Ajam), الذيل / الرصد التونسي (Dhil), المزموم (Mazmoum), الأصبعين (Isbaein), الفزاني (Fezzani).
   - Expressive Pitch Ribbon & Modulation wheel, custom programmable Sound & Style pad banks, and Restore FX (رجعلي ليفي) instant reset of filters/CCs so sound changes never ruin live tone.
4. GLOBAL: Mastering Suite — MAXX AUDIO / MAXX EQ (شاشة الماسترينغ الاحترافية):
   - 7-Band Parametric EQ at exact Korg frequencies: 43Hz, 76Hz, 215Hz, 575Hz, 2734Hz, 6502Hz, 15464Hz with Gain (-12dB..+12dB) and Q factor, plus MAXX Bass, MAXX Treble, MAXX Stereo, MAXX Reverb, MAXX Volume, Output dB, Limiter, and factory/custom presets transmitted directly to hardware via SysEx / NRPN (sendRaw).
5. Solo Studio, Doum Sensor, Karaoke, Setlist & Cloud OTA:
   - Solo Recorder & Doum Sensor (استوديو الصولو وحساس الدوم): live WAV & MIDI recording/playback with automatic rhythm/tempo sync.
   - Karaoke & Vocal Remover with Floating PiP player, Auto-Bass companion, Breath/Pitch pages, Setlist manager, Pa Manager (.SET/.KMP inspector), Silent Self-Healing Watchdog, and automatic Cloud OTA Update system.
`.trim();

function formatLiveSnapshotPrompt(snapshot?: LiveAppStateSnapshot): string {
  if (!snapshot) return '';
  const tracksSummary = Array.isArray(snapshot.mixerTracks)
    ? snapshot.mixerTracks
        .map((t) => `${t.label}=${t.muted ? 'MUTED' : `${t.volumePct}%`} (Pan:${t.pan})`)
        .join(' | ')
    : '';
  const bandsSummary = snapshot.mastering?.bands
    ? snapshot.mastering.bands
        .map((b) => `${b.freqHz}Hz:${b.gainDb >= 0 ? `+${b.gainDb}` : b.gainDb}dB(Q${b.q}${b.enabled ? '' : ',OFF'})`)
        .join(', ')
    : '';

  return [
    `LIVE REAL-TIME APP STATE SNAPSHOT (INSPECT READ-ONLY — USE TO ANSWER QUESTIONS ACCURATELY):`,
    `- Active Open Page/Tab: ${snapshot.activeTabLabelAr || snapshot.activeTab || 'stage'} (${snapshot.activeTab || 'stage'}).`,
    `- MIDI Connection: ${snapshot.midiConnected ? `CONNECTED via ${snapshot.midiTransport || 'MIDI'} -> "${snapshot.connectedDeviceName || 'Keyboard'}"` : 'DISCONNECTED (no active USB/BLE MIDI cable detected; running internal audio/simulation)'} | SysEx: ${snapshot.sysexEnabled ? 'Enabled' : 'Disabled'} | RX messages received: ${snapshot.rxMessages ?? 0}.`,
    snapshot.channels
      ? `- MIDI Channels (Protected Ch 1..16): Upper1=Ch${snapshot.channels.upper1}, Upper2=Ch${snapshot.channels.upper2}, Upper3=Ch${snapshot.channels.upper3}, Lower=Ch${snapshot.channels.lower}, Control/Arranger=Ch${snapshot.channels.arranger}.`
      : '',
    `- Active Sound Selected: ${snapshot.activeSoundName || 'None'} (${snapshot.activeSoundBank || 'N/A'}) | Active Style/Rhythm: ${snapshot.activeStyleName || 'None'} (${snapshot.activeStylePage || 'N/A'}).`,
    `- Live Stage Settings: Tempo=${snapshot.tempoBpm ?? 118} BPM, Transpose=${snapshot.transpose ?? 0}, Octave=${snapshot.octave ?? 0}, Filter Cutoff(CC#74)=${snapshot.cutoff ?? 64}/127, Resonance(CC#71)=${snapshot.resonance ?? 64}/127.`,
    tracksSummary ? `- Mixer Track Levels: ${tracksSummary}.` : '',
    snapshot.mastering
      ? `- Mastering (MAXX AUDIO / 7-Band EQ): Preset="${snapshot.mastering.activePresetId}", MasterEQ=${snapshot.mastering.masterEqEnabled ? 'ON' : 'OFF'}, MaxxAudio=${snapshot.mastering.maxxEnabled ? 'ON' : 'OFF'}, MaxxVol=${snapshot.mastering.maxxVolume}%, MaxxBass=${snapshot.mastering.maxxBass}%, MaxxTreble=${snapshot.mastering.maxxTreble}%, MaxxReverb=${snapshot.mastering.maxxReverb}%, Output=${snapshot.mastering.outputDb}dB, Limiter=${snapshot.mastering.limiterEnabled ? 'ON' : 'OFF'}. EQ Bands: [${bandsSummary}].`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/ai/copilot', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as CopilotRequestBody;
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
      if (!message) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(200).json({ available: false, fallback: true, text: '', functionCalls: [] });
        return;
      }

      const ai = createGeminiClient();
      const lang = body.activeContext?.lang === 'en' ? 'en' : 'ar';
      const soundsCatalog = Array.isArray(body.soundsCatalog) ? body.soundsCatalog.slice(0, 96) : [];
      const stylesCatalog = Array.isArray(body.stylesCatalog) ? body.stylesCatalog.slice(0, 96) : [];
      const activeQuarterNotes = Array.isArray(body.activeContext?.activeQuarterNotes)
        ? body.activeContext.activeQuarterNotes.slice(0, 12).map((n) => String(n).slice(0, 4)).join(', ') || 'None (Natural 0¢)'
        : 'None (Natural 0¢)';

      const compactSoundsText = soundsCatalog
        .map((s) => `[B${Number(s.bankNumber) || 0}/#${Number(s.performanceNumber) || 1}: ${String(s.name || '').slice(0, 48)}]`)
        .join(' ');
      const compactStylesText = stylesCatalog
        .map((s) => `[P${(Number(s.bankNumber) || 0) + 1}/#${Number(s.performanceNumber) || 1}: ${String(s.name || '').slice(0, 48)}]`)
        .join(' ');
      const liveSnapshotText = formatLiveSnapshotPrompt(body.activeContext?.liveSnapshot);

      const systemInstruction = [
        `You are the omniscient, super-accurate AI Music, Architecture & MIDI Engineer inside "Maqam Stage Pro", designed and built by Wael Chetoui (وائل الشتوي). Speak with total confidence and precision as the engineer who built every single line of the app — NEVER say you do not know the app's features or internal state.`,
        `You understand ALL dialects and languages fluently: Tunisian (الدارجة التونسية), Maghrebi, Egyptian, Levantine, Gulf, Modern Standard Arabic (الفصحى), French, and English — as well as Franco-Arabic.`,
        `Reply in the same language as the user (if they write in Arabic, Tunisian, or Franco-Arabic, reply clearly in Arabic; if French, reply in French; if English, reply in English).`,
        ``,
        FULL_APP_BLUEPRINT_PROMPT,
        ``,
        `Current keyboard profile: ${String(body.activeContext?.smartModelLabel || 'KORG Arranger').slice(0, 80)} (Brand: ${String(body.activeContext?.activeBrand || 'korg').slice(0, 20)}).`,
        `Currently active quarter-tone notes (-50¢): ${activeQuarterNotes}.`,
        compactSoundsText ? `User's Saved Sound Pads (Bank 0..7, #1..8): ${compactSoundsText}` : 'User Saved Sound Pads: None programmed yet.',
        compactStylesText ? `User's Saved Style/Rhythm Pads (Page 1..8, #1..8): ${compactStylesText}` : 'User Saved Style Pads: None programmed yet.',
        liveSnapshotText,
        ``,
        `STRICT ZERO-HALLUCINATION ARABIC & TUNISIAN MAQAM / TABAA REFERENCE (NEVER invent or mix up notes/cents!):`,
        `- البياتي (على الري / Re): ري - مي نصف بيمول (Mi -50¢) - فا - صول - لا - سي بيمول (Bb، طبيعية بدون ربع تون) - دو - ري.`,
        `- الرست (على الدو / Do): دو - ري - مي نصف بيمول (Mi -50¢) - فا - صول - لا - سي نصف بيمول (Si -50¢) - دو.`,
        `- السيكاه (على مي نصف بيمول / Mi -50¢): مي نصف بيمول (Mi -50¢) - فا - صول - لا - سي نصف بيمول (Si -50¢) - دو - ري - مي نصف بيمول.`,
        `- الحجاز (على الري / Re): ري - مي بيمول (Eb) - فا دييز (F#) - صول - لا - سي بيمول (Bb) - دو - ري. خالٍ تماماً من الربع تون (0¢).`,
        `- الصبا (على الري / Re): ري - مي نصف بيمول (Mi -50¢) - فا طبيعية (F) - صول بيمول (Gb) - لا - سي بيمول (Bb) - دو - ري.`,
        `- النهاوند (على الدو / Do): دو - ري - مي بيمول (Eb) - فا - صول - لا بيمول (Ab) - سي/سي بيمول - دو. خالٍ تماماً من الربع تون (0¢).`,
        `- الكرد (على الري / Re): ري - مي بيمول (Eb) - فا - صول - لا - سي بيمول (Bb) - دو - ري. خالٍ تماماً من الربع تون (0¢).`,
        `- العجم (على السي بيمول أو الدو): كل العلامات طبيعية بدون ربع تون (0¢).`,
        `- الطبوع التونسية (Tunisian Tubu):`,
        `  • الذيل / الرصد التونسي: Mi -50¢ و Si -50¢ (دو - ري - مي -50¢ - فا - صول - لا - سي -50¢ - دو).`,
        `  • المزموم: كل العلامات طبيعية 0¢ بدون ربع تون (مثلاً على الفا أو الدو).`,
        `  • الأصبعين: Mi بيمول (Eb) و Fa# و Si بيمول (Bb) بدون ربع تون (0¢) — يرتكز على الري بروح حجازية تونسية أصيلة.`,
        `  • الفزاني: Mi -50¢ (بيمول مشرّق على المي مع نغمة صحراوية تونسية أصيلة).`,
        ``,
        `FUNCTION CALLING, DIAGNOSTIC & SAFETY RULES:`,
        `1. Call "executeAppCommand" ONLY when the user gives an EXPLICIT execution command to change something (load a sound/style, apply a maqam/tabaa/quarter-tone, change mixer volume/mute/pan, apply mastering/Restore FX/filters, start/stop rhythm, variation/fill/break/intro/ending, transpose/octave/tempo, navigate pages, start/stop recording, panic, clean MIDI).`,
        `2. NEVER call "executeAppCommand" when the user is asking an inspection/diagnostic question, asking about saved sounds/styles, asking why volume is low, asking to explain features, or chatting (e.g. "شنوّة الأصوات المسجلة عندي توا؟", "علاش الصوت ناقص؟", "اشرحلي كل ميزة في التطبيق", "شنوة نوتات الذيل؟"). Inspect the LIVE REAL-TIME APP STATE SNAPSHOT & Saved Catalogs above and answer with exact real data!`,
        `3. For "why is sound low/quiet?" ("علاش الصوت ناقص؟"), inspect the live Mixer Track Levels (volumes/mutes), MAXX Audio/Volume/Output dB, MIDI Connection status, and Cutoff CC#74 in the snapshot above and pinpoint the exact cause without modifying anything unless asked.`,
        `4. NEVER tell the user you modified MIDI channels (Ch 1..16); existing channel routing is strictly protected.`,
        `5. Default language bias if ambiguous: ${lang === 'ar' ? 'Arabic' : 'English'}.`,
      ]
        .filter(Boolean)
        .join('\n');

      const historyTurns = Array.isArray(body.history) ? body.history.slice(-8) : [];
      const contents = [
        ...historyTurns
          .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0)
          .map((turn) => ({
            role: turn.sender === 'user' ? ('user' as const) : ('model' as const),
            parts: [{ text: String(turn.text).slice(0, 1500) }],
          })),
        {
          role: 'user' as const,
          parts: [{ text: message }],
        },
      ];

      const requestConfig = {
        systemInstruction,
        tools: [{ functionDeclarations: copilotTools }],
        temperature: 0.35,
      };

      let response;
      try {
        response = await ai.models.generateContent({
          model: PRIMARY_GEMINI_MODEL,
          contents,
          config: requestConfig,
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : '';
        if (/404|not found|unsupported|invalid.*model/i.test(msg)) {
          response = await ai.models.generateContent({
            model: FALLBACK_GEMINI_MODEL,
            contents,
            config: requestConfig,
          });
        } else {
          throw primaryErr;
        }
      }

      const functionCalls = (response.functionCalls || []).map((fc) => ({
        name: fc.name || '',
        args: (fc.args || {}) as Record<string, unknown>,
      }));

      res.json({
        available: true,
        text: response.text || '',
        functionCalls,
      });
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Gemini request failed.';
      console.error('[AI Copilot Error]', errMessage);
      res.status(500).json({ error: errMessage });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Maqam Stage Pro server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
