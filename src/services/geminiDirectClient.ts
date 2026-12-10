/**
 * Open Free AI Client for Maqam Stage Pro
 * Powered by Pollinations AI (POST JSON) + Local Musical Intelligence
 * 100% Free, keyless, and automatically accessible to all users.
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

export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const history = (options.history || [])
    .slice(-8)
    .map((item) => ({
      sender: item.sender,
      text: (item.text || '').trim().slice(0, 1000),
    }))
    .filter((item) => item.text.length > 0);

  let prompt = (options.userMessage || '').trim();
  if (options.technicalSummaryText) {
    prompt += `\n\n[بيانات تحليل الملف المرفق / السيت]:\n${options.technicalSummaryText}`;
  }
  if (options.appStateJson) {
    prompt += `\n\n[حالة المسرح والأورج]:\n${options.appStateJson}`;
  }

  const mediaAttachments = Array.isArray(options.mediaAttachments) ? options.mediaAttachments : [];
  const hasAudioAttachment = mediaAttachments.some((m) => m.mimeType?.startsWith('audio/'));

  if (!prompt && mediaAttachments.length === 0) {
    return { text: '', functionCalls: [] };
  }

  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 16000;

  // 0. If running on a host with Express backend (/api/ai/copilot), use server-side Gemini (full audio/multimodal & tools)
  const canTryServerApi =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
    !window.location.hostname.endsWith('github.io');

  if (canTryServerApi && (mediaAttachments.length > 0 || options.fileAnalysisReport)) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), timeoutMs);
      let parsedState: Record<string, unknown> | undefined;
      if (options.appStateJson) {
        try {
          parsedState = JSON.parse(options.appStateJson) as Record<string, unknown>;
        } catch {}
      }
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          message: options.userMessage || prompt,
          history,
          mediaAttachments,
          fileAnalysisReport: options.fileAnalysisReport,
          technicalSummaryText: options.technicalSummaryText,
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
      // Fall through to open AI client
    }
  }

  // Build OpenAI-compatible messages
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
    const contentParts: Array<Record<string, unknown>> = [{ type: 'text', text: prompt || 'Analyze attached media.' }];
    for (const att of mediaAttachments) {
      if (att.mimeType?.startsWith('image/')) {
        contentParts.push({
          type: 'image_url',
          image_url: { url: `data:${att.mimeType};base64,${att.data}` },
        });
      } else if (att.mimeType?.startsWith('audio/')) {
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

  // Never fall back to text-only GET endpoint when the request relies on an audio recording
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
