import { GoogleGenAI, Part } from '@google/genai';
import { getResolvedGeminiApiKey } from './geminiKeyResolver';

/**
 * Hybrid Multimodal & Open AI Client for Maqam Stage Pro
 * - Image Vision: Uses @google/genai (gemini-2.5-flash) with compressed inlineData,
 *   resolving the key from localStorage or process.env.GEMINI_API_KEY / VITE_GEMINI_API_KEY,
 *   and seamlessly falling back to /api/ai/copilot in AI Studio Preview.
 * - General text/audio: Uses /api/ai/copilot or Pollinations AI + Local Musical Intelligence.
 */

export interface DirectGeminiQueryOptions {
  userMessage: string;
  history?: Array<{ sender: 'user' | 'assistant'; text: string }>;
  mediaAttachments?: Array<{ mimeType: string; data: string; fileName?: string; kind?: string }>;
  fileAnalysisReport?: Record<string, unknown>;
  technicalSummaryText?: string;
  appStateJson?: string;
  functionDeclarations?: unknown[];
  timeoutMs?: number;
  onStreamChunk?: (chunkText: string) => void;
}

export interface DirectGeminiResult {
  text: string;
  functionCalls: Array<{ name: string; args: Record<string, unknown> }>;
}

const SYSTEM_PROMPT = `أنت المساعد الموسيقي والتقني الذكي لتطبيق Maqam Stage Pro (Korg Pa, Kronos & Yamaha PSR/Genos).
أجب بذكاء واحترافية وبشكل مفيد وطبيعي على كافة أسئلة الموسيقى، المقامات، الطبوع التونسية والمغاربية، برمجة الأورج والـ MIDI، وتحليل ملفات السيت SET و Korg Kronos (PCG, KSC, KMP) والملفات الصوتية والمستندات، وكذلك الأسئلة العامة.`;

const VISION_SYSTEM_PROMPT = `أنت المساعد البصري والتقني الذكي لتطبيق Maqam Stage Pro.
صف ما تراه في الصورة المرفقة بدقة ووضوح تام (مثل: شاشة الأورج، الكابلات، النوتات، الإعدادات، الأزرار، الوصلات، أو أي عناصر ظاهرة في الصورة) وأجب عن سؤال المستخدم مباشرة بالاعتماد على محتوى الصورة الفعلي فقط.
ممنوع اختراع أو قراءة قوائم أصوات داخلية للتطبيق إذا لم تكن مكتوبة في الصورة نفسها.`;

function sanitizeBase64Data(raw: string): string {
  const trimmed = (raw || '').trim();
  const commaIdx = trimmed.indexOf(',');
  return commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed;
}

async function queryVisionWithGoogleGenAiSdk(
  apiKey: string,
  userPrompt: string,
  mediaAttachments: Array<{ mimeType: string; data: string }>,
  onStreamChunk?: (chunkText: string) => void
): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const parts: Part[] = [];

  for (const att of mediaAttachments) {
    if (att.mimeType?.startsWith('image/') && att.data) {
      parts.push({
        inlineData: {
          mimeType: att.mimeType || 'image/jpeg',
          data: sanitizeBase64Data(att.data),
        },
      });
    }
  }

  if (parts.length === 0) return '';

  parts.push({
    text: userPrompt || 'صف ما تراه في هذه الصورة بدقة ووضوح، واشرح أي تفاصيل موسيقية أو تقنية ظاهرة فيها.',
  });

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: VISION_SYSTEM_PROMPT,
      temperature: 0.35,
    },
  });

  const text = (response.text || '').trim();
  if (text && typeof onStreamChunk === 'function') {
    onStreamChunk(text);
  }
  return text;
}

export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const history = (options.history || [])
    .slice(-8)
    .map((item) => ({
      sender: item.sender,
      text: (item.text || '').trim().slice(0, 1000),
    }))
    .filter((item) => item.text.length > 0);

  const mediaAttachments = Array.isArray(options.mediaAttachments) ? options.mediaAttachments : [];
  const hasImageAttachment = mediaAttachments.some((m) => m.mimeType?.startsWith('image/'));
  const hasAudioAttachment = mediaAttachments.some((m) => m.mimeType?.startsWith('audio/'));

  let prompt = (options.userMessage || '').trim();
  if (options.technicalSummaryText && !hasImageAttachment) {
    prompt += `\n\n[بيانات تحليل الملف المرفق / السيت]:\n${options.technicalSummaryText}`;
  }
  // Never inject the app's sound/style catalog when analyzing an image attachment
  if (options.appStateJson && !hasImageAttachment) {
    prompt += `\n\n[حالة المسرح والأورج]:\n${options.appStateJson}`;
  }

  if (!prompt && mediaAttachments.length === 0) {
    return { text: '', functionCalls: [] };
  }

  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 16000;

  // 0A. For images, try @google/genai (gemini-2.5-flash) directly first if a key is available
  // (localStorage saved key -> process.env.GEMINI_API_KEY / import.meta.env.VITE_GEMINI_API_KEY)
  if (hasImageAttachment) {
    const resolvedKey = getResolvedGeminiApiKey();
    if (resolvedKey) {
      try {
        const sdkText = await queryVisionWithGoogleGenAiSdk(
          resolvedKey,
          options.userMessage || prompt,
          mediaAttachments,
          options.onStreamChunk
        );
        if (sdkText) {
          return { text: sdkText, functionCalls: [] };
        }
      } catch {
        // Fall through to /api/ai/copilot server endpoint in preview environments
      }
    }
  }

  // 0B. Server-side Gemini 2.5 Flash (/api/ai/copilot) in AI Studio Preview / Node host
  const canTryServerApi =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    !window.location.hostname.endsWith('github.io');

  if (canTryServerApi && (mediaAttachments.length > 0 || options.fileAnalysisReport)) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      let parsedState: Record<string, unknown> | undefined;
      if (options.appStateJson && !hasImageAttachment) {
        try {
          parsedState = JSON.parse(options.appStateJson) as Record<string, unknown>;
        } catch {}
      }
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          message: options.userMessage || prompt,
          history: hasImageAttachment ? [] : history,
          mediaAttachments,
          fileAnalysisReport: hasImageAttachment ? undefined : options.fileAnalysisReport,
          technicalSummaryText: hasImageAttachment ? undefined : options.technicalSummaryText,
          activeContext: parsedState,
        }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      if (res.ok) {
        const data = await res.json().catch(() => null);
        const text = typeof data?.text === 'string' ? data.text.trim() : '';
        if (data?.available !== false && text) {
          if (typeof options.onStreamChunk === 'function') {
            options.onStreamChunk(text);
          }
          return {
            text,
            functionCalls: Array.isArray(data?.functionCalls) ? data.functionCalls : [],
          };
        }
      }
    } catch {
      // Fall through only for non-image payloads
    }
  }

  // Strictly block routing images to text-only free endpoints that lack Vision support
  if (hasImageAttachment) {
    return { text: '', functionCalls: [] };
  }

  // Build OpenAI-compatible messages (text/audio only)
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }> = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  for (const item of history) {
    messages.push({
      role: item.sender === 'assistant' ? 'assistant' : 'user',
      content: item.text,
    });
  }

  if (mediaAttachments.length > 0) {
    const contentParts: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: prompt || 'Analyze attached media.',
      },
    ];
    for (const att of mediaAttachments) {
      if (att.mimeType?.startsWith('audio/')) {
        const fmt = att.mimeType.includes('wav')
          ? 'wav'
          : att.mimeType.includes('mpeg') || att.mimeType.includes('mp3')
            ? 'mp3'
            : att.mimeType.includes('mp4') || att.mimeType.includes('m4a')
              ? 'mp4'
              : 'webm';
        contentParts.push({
          type: 'input_audio',
          input_audio: { data: att.data, format: fmt },
        });
      }
    }
    messages.push({ role: 'user', content: contentParts });
  } else {
    messages.push({ role: 'user', content: prompt });
  }

  // 1. Primary endpoint: Pollinations AI OpenAI chat completions endpoint (POST JSON)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai',
        messages,
        temperature: hasAudioAttachment ? 0.1 : 0.6,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (res.ok) {
      const data = await res.json().catch(() => null);
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (text && text.length > 0) {
        if (typeof options.onStreamChunk === 'function') {
          options.onStreamChunk(text);
        }
        return { text, functionCalls: [] };
      }
    }
  } catch {
    // Continue to fallback
  }

  // Never fall back to text-only GET endpoint when the request relies on an audio attachment
  if (hasAudioAttachment) {
    return { text: '', functionCalls: [] };
  }

  // 2. Secondary endpoint: Pollinations direct GET endpoint with full query
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    const combinedPrompt = `${SYSTEM_PROMPT}\n\n${prompt}`.slice(0, 1800);
    const url = `https://text.pollinations.ai/${encodeURIComponent(combinedPrompt)}?model=openai`;

    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (res.ok) {
      const text = (await res.text()).trim();
      if (text && text.length >= 4 && !text.startsWith('<!DOCTYPE') && !text.startsWith('<html')) {
        if (typeof options.onStreamChunk === 'function') {
          options.onStreamChunk(text);
        }
        return { text, functionCalls: [] };
      }
    }
  } catch {
    // Continue to fallback
  }

  // Graceful return - no API key errors ever
  return { text: '', functionCalls: [] };
}
