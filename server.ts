import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GEMINI_MODEL = 'gemini-4-hydrogen';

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
    name: 'selectSound',
    description:
      'Selects a sound / performance / keyboard set on the connected Korg or Yamaha keyboard by matching a saved sound name (e.g. STRING 1, OUD, NAY, KANUN, PIANO) OR by bankNumber (0..7) and performanceNumber (1..8).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        soundQuery: {
          type: Type.STRING,
          description: 'Sound name or keyword to search for in saved user banks (e.g. "STRING 1", "NAY", "OUD", "عود", "ناي").',
        },
        bankNumber: {
          type: Type.INTEGER,
          description: 'Optional 0-based Bank number (0 to 7, e.g., Bank 0 = first user bank).',
        },
        performanceNumber: {
          type: Type.INTEGER,
          description: 'Optional 1-based slot/user number inside the bank (1 to 8).',
        },
      },
    },
  },
  {
    name: 'setMaqamScale',
    description:
      'Applies an oriental maqam scale (Bayati, Rast, Sikah, Saba, Hijaz, Kurd, Nahawand, Ajam, Huzam, Suznak, Jiharkah, Nawa Athar) with quarter-tone tuning (-50 cents) to both the app tuning panel and keyboard.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        maqamName: {
          type: Type.STRING,
          description: 'Name of the maqam in Arabic or English (e.g., "Bayati", "Rast", "Saba", "Hijaz", "Kurd", "Sikah", "Nahawand").',
        },
        rootNote: {
          type: Type.STRING,
          description: 'Optional root note letter (C, C#, D, D#, E, F, F#, G, G#, A, A#, B).',
        },
      },
      required: ['maqamName'],
    },
  },
  {
    name: 'tuneQuarterNotes',
    description:
      'Applies quarter-tone (-50 cents) tuning to specific notes requested by the musician (e.g., E and B for Bayati/Rast, or E only, or A and E).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        notes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Array of note names using C, C#, D, D#, E, F, F#, G, G#, A, A#, B.',
        },
        mode: {
          type: Type.STRING,
          description: 'Use "replace" to set only these notes to -50 cents, or "add" to keep existing quarter tones and add these.',
        },
      },
      required: ['notes'],
    },
  },
  {
    name: 'resetMaqamScale',
    description: 'Resets all quarter-tone scale tunings back to standard Natural / Equal Temperament (0 cents).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'sendMidiPanic',
    description: 'Sends MIDI Panic (All Notes Off) across all 16 channels to silence stuck or hanging notes immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

interface CopilotHistoryTurn {
  sender: 'user' | 'assistant';
  text: string;
}

interface SoundCatalogEntry {
  id: string;
  name: string;
  bankNumber: number;
  performanceNumber: number;
}

interface CopilotRequestBody {
  message?: string;
  history?: CopilotHistoryTurn[];
  soundsCatalog?: SoundCatalogEntry[];
  activeContext?: {
    lang?: 'ar' | 'en';
    smartModelLabel?: string;
    activeBrand?: string;
    activeQuarterNotes?: string[];
  };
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
      const message = typeof body.message === 'string' ? body.message.trim() : '';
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
      const soundsCatalog = Array.isArray(body.soundsCatalog) ? body.soundsCatalog.slice(0, 80) : [];
      const activeQuarterNotes = Array.isArray(body.activeContext?.activeQuarterNotes)
        ? body.activeContext.activeQuarterNotes.join(', ') || 'None (Natural 0¢)'
        : 'None';

      const compactCatalogText = soundsCatalog
        .map((s) => `[B${s.bankNumber}/#${s.performanceNumber}: ${s.name}]`)
        .join(' ');

      const systemInstruction = [
        `You are the concise, high-speed AI Voice & MIDI Copilot for "Maqam Stage Pro", a live Arabic/Oriental MIDI controller for KORG (Pa3X/Pa4X/Pa5X/Pa600/Pa700/Pa1000/Kronos/Triton) and Yamaha (PSR-A5000/Genos/SX/A3000) keyboards.`,
        `Current keyboard profile: ${body.activeContext?.smartModelLabel || 'KORG Arranger'} (Brand: ${body.activeContext?.activeBrand || 'korg'}).`,
        `Currently tuned quarter-tone notes (-50¢): ${activeQuarterNotes}.`,
        compactCatalogText ? `Saved stage sound pads catalog (Bank 0..7, #1..8): ${compactCatalogText}` : '',
        `Rules:`,
        `1. When the musician asks to load/open a sound, bank, or user preset (e.g. "افتح صوت ناي", "هات صوت بنك صفر يوزر 1", "string 1"), ALWAYS call selectSound with the matching soundQuery and/or bankNumber & performanceNumber.`,
        `2. When the musician asks for a maqam (Bayati, Rast, Saba, Sikah, Hijaz, Kurd, Nahawand, Ajam, Huzam, Suznak, Jiharkah, Nawa Athar), ALWAYS call setMaqamScale. For "طبيعي" / "صفر التشريق" / "natural", call resetMaqamScale.`,
        `3. When the musician asks to quarter-tune specific notes (e.g. "شرق المي والسي", "حط ربع تون على اللا والمي"), call tuneQuarterNotes with standard note names (C, C#, D, D#, E, F, F#, G, G#, A, A#, B).`,
        `4. Never tell the user you changed MIDI channels (Ch 1..16); existing channel routing is preserved automatically.`,
        `5. For troubleshooting questions (USB OTG, BLE MIDI, SysEx disabled, no sound, stuck notes), reply clearly in 2-4 concise bullet steps in ${lang === 'ar' ? 'Arabic' : 'English'} matching the user's language.`,
        `6. Keep replies short, warm, and stage-ready.`,
      ]
        .filter(Boolean)
        .join('\n');

      const historyTurns = Array.isArray(body.history) ? body.history.slice(-8) : [];
      const contents = [
        ...historyTurns.map((turn) => ({
          role: turn.sender === 'user' ? ('user' as const) : ('model' as const),
          parts: [{ text: String(turn.text || '') }],
        })),
        {
          role: 'user' as const,
          parts: [{ text: message }],
        },
      ];

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: copilotTools }],
          temperature: 0.3,
        },
      });

      const functionCalls = (response.functionCalls || []).map((fc) => ({
        name: fc.name || '',
        args: (fc.args || {}) as Record<string, unknown>,
      }));

      res.json({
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
