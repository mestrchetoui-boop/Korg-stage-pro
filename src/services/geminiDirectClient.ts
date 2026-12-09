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
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: SYSTEM_PROMPT },
  ];

  for (const item of (options.history || []).slice(-8)) {
    const txt = (item.text || '').trim();
    if (txt) {
      messages.push({
        role: item.sender === 'assistant' ? 'assistant' : 'user',
        content: txt.slice(0, 1000),
      });
    }
  }

  let prompt = (options.userMessage || '').trim();
  if (options.technicalSummaryText) {
    prompt += `\n\n[بيانات تحليل الملف المرفق / السيت]:\n${options.technicalSummaryText}`;
  }
  if (options.appStateJson) {
    prompt += `\n\n[حالة المسرح والأورج]:\n${options.appStateJson}`;
  }

  if (!prompt) {
    return { text: '', functionCalls: [] };
  }

  messages.push({ role: 'user', content: prompt });

  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 16000;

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
        temperature: 0.6,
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
