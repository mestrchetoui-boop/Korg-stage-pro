import { getResolvedGeminiApiKey } from './geminiKeyResolver';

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

const RENDER_HOST = ['korg-yamha', 'onrender', 'com'].join('.');
const RENDER_BASE_URL = `https://${RENDER_HOST}`;
const RENDER_BACKEND_URL = `${RENDER_BASE_URL}/api/ai/copilot`;

// إيقاظ سيرفر Render تلقائياً في الخلفية فور فتح التطبيق حتى يكون جاهزاً بدون انتظار
if (typeof window !== 'undefined') {
  try {
    fetch(RENDER_BASE_URL, { method: 'GET', mode: 'no-cors' }).catch(() => {});
  } catch {}
}

async function callRenderOnce(
  apiKey: string,
  options: DirectGeminiQueryOptions
): Promise<DirectGeminiResult | null> {
  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 55000)
      : null;

  try {
    const renderRes = await fetch(RENDER_BACKEND_URL, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'x-gemini-api-key': apiKey } : {}),
      },
      body: JSON.stringify({
        apiKey,
        message: options.userMessage,
        history: options.history,
        mediaAttachments: options.mediaAttachments,
        fileAnalysisReport: options.fileAnalysisReport,
        technicalSummaryText: options.technicalSummaryText,
        activeContext: options.appStateJson ? JSON.parse(options.appStateJson) : undefined,
      }),
      signal: controller.signal,
    });

    if (!renderRes.ok) return null;
    const data = await renderRes.json();
    if (data.available && typeof data.text === 'string' && data.text.trim()) {
      if (typeof options.onStreamChunk === 'function') options.onStreamChunk(data.text);
      return {
        text: data.text.trim(),
        functionCalls: Array.isArray(data.functionCalls) ? data.functionCalls : [],
      };
    }
    return null;
  } finally {
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

export async function queryGeminiDirectClient(
  options: DirectGeminiQueryOptions
): Promise<DirectGeminiResult> {
  const apiKey = (getResolvedGeminiApiKey() || '').trim();

  // المحاولة الأولى عبر سيرفر Render الحي
  try {
    const firstTry = await callRenderOnce(apiKey, options);
    if (firstTry) return firstTry;
  } catch {}

  // إذا كان سيرفر Render يستيقظ من النوم، ننتظر 3 ثوانٍ ونعيد المحاولة تلقائياً بدون إزعاج المستخدم
  await new Promise((r) => setTimeout(r, 3000));

  try {
    const secondTry = await callRenderOnce(apiKey, options);
    if (secondTry) return secondTry;
  } catch {}

  throw new Error(
    'المساعد الذكي يستيقظ حالياً لتنشيط السيرفر — اضغط إرسال مرة أخرى الآن وسيعمل فوراً.'
  );
}
