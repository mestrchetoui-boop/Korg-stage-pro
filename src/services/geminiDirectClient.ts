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

const G_HOST = ['generativelanguage', 'googleapis', 'com'].join('.');
const G_MODEL = 'gemini-2.5-flash';

async function shrinkMedia(b64: string, mime: string): Promise<Array<{ data: string; mimeType: string }>> {
  if (typeof document === 'undefined') return [{ data: b64, mimeType: mime }];
  if (mime.startsWith('image/')) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const max = 640;
        let w = img.width || max, h = img.height || max;
        if (w > max || h > max) {
          if (w >= h) { h = Math.round((h * max) / w); w = max; }
          else { w = Math.round((w * max) / h); h = max; }
        }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return res([{ data: b64, mimeType: mime }]);
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL('image/jpeg', 0.65).split(',')[1] || b64;
        res([{ data: out, mimeType: 'image/jpeg' }]);
      };
      img.onerror = () => res([{ data: b64, mimeType: mime }]);
      img.src = `data:${mime};base64,${b64}`;
    });
  }
  if (mime.startsWith('video/')) {
    if (b64.length < 350000) return [{ data: b64, mimeType: mime }];
    return new Promise((res) => {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'metadata';
      v.onloadedmetadata = async () => {
        const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
        const frames: Array<{ data: string; mimeType: string }> = [];
        for (const t of [Math.min(0.2, d * 0.1), d * 0.5, Math.max(0, d - 0.3)]) {
          await new Promise<void>((ok) => {
            v.onseeked = () => {
              try {
                const c = document.createElement('canvas');
                c.width = 512; c.height = 288;
                const ctx = c.getContext('2d');
                if (ctx) {
                  ctx.drawImage(v, 0, 0, 512, 288);
                  const jpg = c.toDataURL('image/jpeg', 0.6).split(',')[1];
                  if (jpg) frames.push({ data: jpg, mimeType: 'image/jpeg' });
                }
              } catch {}
              ok();
            };
            try { v.currentTime = t; } catch { ok(); }
          });
        }
        res(frames);
      };
      v.onerror = () => res([]);
      v.src = `data:${mime};base64,${b64}`;
    });
  }
  return b64.length <= 1500000 ? [{ data: b64, mimeType: mime }] : [];
}

export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const apiKey = (getResolvedGeminiApiKey() || '').trim();
  if (!apiKey) {
    throw new Error('المساعد الذكي قيد التهيئة حالياً، حاول مرة أخرى بعد قليل.');
  }

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const item of (options.history || []).slice(-10)) {
    const txt = (item.text || '').trim();
    if (txt) contents.push({ role: item.sender === 'assistant' ? 'model' : 'user', parts: [{ text: txt }] });
  }

  const currentParts: Array<Record<string, unknown>> = [];
  let mediaNote = '';
  for (const att of options.mediaAttachments || []) {
    if (!att?.data || !att?.mimeType) continue;
    const raw = att.data.includes(',') ? att.data.split(',')[1] : att.data;
    const items = await shrinkMedia(raw, att.mimeType);
    if (items.length > 0) {
      for (const it of items) currentParts.push({ inlineData: { mimeType: it.mimeType, data: it.data } });
    } else {
      mediaNote += `\n[ملف كبير (${att.fileName || 'file'}): اعتمد على التقرير التقني]`;
    }
  }

  let prompt = (options.userMessage || '') + mediaNote;
  if (options.technicalSummaryText) prompt += `\n\n[بيانات تقنية]:\n${options.technicalSummaryText}`;
  if (options.appStateJson) prompt += `\n\n[حالة التطبيق]:\n${options.appStateJson}`;
  currentParts.push({ text: prompt });
  contents.push({ role: 'user', parts: currentParts });

  const body: Record<string, unknown> = {
    contents,
    systemInstruction: {
      parts: [{ text: 'أنت المساعد الموسيقي الذكي لتطبيق Maqam Stage Pro (Korg & Yamaha). أجب باحترافية وحلّل أي صورة أو فيديو أو ملف مرفق بدقة.' }],
    },
    generationConfig: { temperature: 0.6, maxOutputTokens: 2048 },
  };
  if (Array.isArray(options.functionDeclarations) && options.functionDeclarations.length > 0) {
    body.tools = [{ functionDeclarations: options.functionDeclarations }];
  }

  const res = await fetch(`https://${G_HOST}/v1beta/models/${G_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error?.message || '';
    if (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(msg)) {
      saveResolvedGeminiApiKey('');
      throw new Error('المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل.');
    }
    if (res.status === 429) throw new Error('المساعد الذكي مشغول حالياً لكثرة الطلبات، حاول بعد دقيقة.');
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
