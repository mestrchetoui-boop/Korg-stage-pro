import { getResolvedGeminiApiKey, saveResolvedGeminiApiKey } from './geminiKeyResolver';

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
const RENDER_BACKEND_URL = `https://${RENDER_HOST}/api/ai/copilot`;
const G_HOST = ['generativelanguage', 'googleapis', 'com'].join('.');
const G_MODEL = 'gemini-2.5-flash';

export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const apiKey = (getResolvedGeminiApiKey() || '').trim();

  // 1. Primary path: Render Backend Server (handles images, video, audio, and text reliably on mobile WebView)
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
    });

    if (renderRes.ok) {
      const data = await renderRes.json();
      if (data.available && typeof data.text === 'string' && data.text.trim()) {
        if (typeof options.onStreamChunk === 'function') options.onStreamChunk(data.text);
        return {
          text: data.text.trim(),
          functionCalls: Array.isArray(data.functionCalls) ? data.functionCalls : [],
        };
      }
      if (data.fallback && data.reason === 'invalid_api_key' && apiKey) {
        saveResolvedGeminiApiKey('');
      }
    }
  } catch {
    // Fallback to direct client call below if Render server is sleeping or unreachable
  }

  // 2. Fallback path: Direct Google Gemini API
  if (!apiKey) {
    throw new Error('مفتاح Gemini API غير موجود. انقر على أيقونة المفتاح الذهبية (🔑) لإدخال مفتاحك المجاني.');
  }

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const item of (options.history || []).slice(-10)) {
    const txt = (item.text || '').trim();
    if (txt) contents.push({ role: item.sender === 'assistant' ? 'model' : 'user', parts: [{ text: txt }] });
  }

  const currentParts: Array<Record<string, unknown>> = [];
  for (const att of options.mediaAttachments || []) {
    if (!att?.data || !att?.mimeType) continue;
    const raw = att.data.includes(',') ? att.data.split(',')[1] : att.data;
    currentParts.push({ inlineData: { mimeType: att.mimeType, data: raw } });
  }

  let prompt = options.userMessage || '';
  if (options.technicalSummaryText) prompt += `\n\n[بيانات تقنية]:\n${options.technicalSummaryText}`;
  if (options.appStateJson) prompt += `\n\n[حالة التطبيق]:\n${options.appStateJson}`;
  currentParts.push({ text: prompt });
  contents.push({ role: 'user', parts: currentParts });

  const res = await fetch(`https://${G_HOST}/v1beta/models/${G_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents,
      systemInstruction: {
        parts: [{ text: 'أنت المساعد الموسيقي الذكي لتطبيق Maqam Stage Pro (Korg & Yamaha). أجب باحترافية وحلّل أي صورة أو فيديو أو ملف مرفق بدقة.' }],
      },
      generationConfig: { temperature: 0.6, maxOutputTokens: 2048 },
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error?.message || '';
    if (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(msg)) {
      saveResolvedGeminiApiKey('');
      throw new Error('مفتاح Gemini API غير صالح. أدخل مفتاحاً صحيحاً من أيقونة (🔑).');
    }
    if (res.status === 429) throw new Error('تم الوصول للحد المجاني المؤقت، حاول بعد دقيقة.');
    throw new Error(msg || `خطأ في الاتصال (${res.status})`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let text = '';
  const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const p of parts) {
    if (typeof p?.text === 'string') text += p.text;
    if (p?.functionCall?.name) functionCalls.push({ name: p.functionCall.name, args: p.functionCall.args || {} });
  }
  if (typeof options.onStreamChunk === 'function' && text) options.onStreamChunk(text);
  return { text: text.trim(), functionCalls };
}
