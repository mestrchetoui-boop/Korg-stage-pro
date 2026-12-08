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

async function compressImageForMobileFetch(
  base64Data: string,
  mimeType: string
): Promise<{ data: string; mimeType: string }> {
  if (typeof document === 'undefined' || !mimeType.startsWith('image/')) {
    return { data: base64Data, mimeType };
  }
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        const maxDim = 768;
        let w = img.width || maxDim;
        let h = img.height || maxDim;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ data: base64Data, mimeType });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
        const rawBase64 = compressedDataUrl.split(',')[1] || base64Data;
        resolve({ data: rawBase64, mimeType: 'image/jpeg' });
      };
      img.onerror = () => resolve({ data: base64Data, mimeType });
      img.src = `data:${mimeType};base64,${base64Data}`;
    } catch {
      resolve({ data: base64Data, mimeType });
    }
  });
}

async function extractVideoKeyframesForMobile(
  base64Data: string,
  mimeType: string
): Promise<Array<{ data: string; mimeType: string }>> {
  if (typeof document === 'undefined') {
    return [{ data: base64Data, mimeType }];
  }
  if (base64Data.length < 350000) {
    return [{ data: base64Data, mimeType }];
  }

  return new Promise((resolve) => {
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';

      const cleanup = () => {
        try {
          video.removeAttribute('src');
          video.load();
        } catch {}
      };

      video.onloadedmetadata = async () => {
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
        const sampleTimes = [
          Math.min(0.2, duration * 0.1),
          duration * 0.5,
          Math.max(0, duration - 0.3),
        ];
        const frames: Array<{ data: string; mimeType: string }> = [];

        for (const t of sampleTimes) {
          await new Promise<void>((seekDone) => {
            const onSeeked = () => {
              video.removeEventListener('seeked', onSeeked);
              try {
                const maxDim = 640;
                let w = video.videoWidth || maxDim;
                let h = video.videoHeight || maxDim;
                if (w > maxDim || h > maxDim) {
                  if (w >= h) {
                    h = Math.round((h * maxDim) / w);
                    w = maxDim;
                  } else {
                    w = Math.round((w * maxDim) / h);
                    h = maxDim;
                  }
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(video, 0, 0, w, h);
                  const jpg = canvas.toDataURL('image/jpeg', 0.65).split(',')[1];
                  if (jpg) {
                    frames.push({ data: jpg, mimeType: 'image/jpeg' });
                  }
                }
              } catch {}
              seekDone();
            };
            video.addEventListener('seeked', onSeeked, { once: true });
            try {
              video.currentTime = t;
            } catch {
              seekDone();
            }
          });
        }

        cleanup();
        resolve(frames);
      };

      video.onerror = () => {
        cleanup();
        resolve([]);
      };

      video.src = `data:${mimeType};base64,${base64Data}`;
    } catch {
      resolve([]);
    }
  });
}

export async function queryGeminiDirectClient(
  options: DirectGeminiQueryOptions
): Promise<DirectGeminiResult> {
  const clientApiKey = (getResolvedGeminiApiKey() || '').trim();

  if (!clientApiKey) {
    throw new Error(
      'مفتاح Gemini API غير موجود. انقر على أيقونة المفتاح الذهبية (🔑) في شريط العنوان لإدخال مفتاحك المجاني فوراً.'
    );
  }

  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<Record<string, unknown>>;
  }> = [];

  if (Array.isArray(options.history)) {
    for (const item of options.history.slice(-10)) {
      const cleanText = (item.text || '').trim();
      if (!cleanText) continue;
      contents.push({
        role: item.sender === 'assistant' ? 'model' : 'user',
        parts: [{ text: cleanText }],
      });
    }
  }

  const currentParts: Array<Record<string, unknown>> = [];
  let oversizedMediaNote = '';

  if (Array.isArray(options.mediaAttachments)) {
    for (const att of options.mediaAttachments) {
      if (!att || !att.data || !att.mimeType) continue;
      const cleanBase64 = att.data.includes(',') ? att.data.split(',')[1] : att.data;

      if (att.mimeType.startsWith('image/')) {
        const optimized = await compressImageForMobileFetch(cleanBase64, att.mimeType);
        currentParts.push({
          inlineData: {
            mimeType: optimized.mimeType,
            data: optimized.data,
          },
        });
      } else if (att.mimeType.startsWith('video/')) {
        const videoParts = await extractVideoKeyframesForMobile(cleanBase64, att.mimeType);
        if (videoParts.length > 0) {
          for (const vp of videoParts) {
            currentParts.push({
              inlineData: {
                mimeType: vp.mimeType,
                data: vp.data,
              },
            });
          }
          oversizedMediaNote += `\n[تم استخراج ${videoParts.length} لقطات رئيسية من الفيديو (${att.fileName || 'video'}) لتحليلها بدقة]`;
        } else {
          oversizedMediaNote += `\n[ملاحظة: الفيديو المرفق (${att.fileName || 'video'}) كبير الحجم؛ اعتمد على التقرير التقني المرفق لتحليله]`;
        }
      } else if (cleanBase64.length <= 1500000) {
        currentParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: cleanBase64,
          },
        });
      } else {
        oversizedMediaNote += `\n[ملف كبير الحجم (${att.fileName || 'file'}): اعتمد على التقرير التقني المستخرج محلياً]`;
      }
    }
  }

  let fullUserPrompt = (options.userMessage || '') + oversizedMediaNote;
  if (options.technicalSummaryText) {
    fullUserPrompt += `\n\n[بيانات تقنية مساعدة]:\n${options.technicalSummaryText}`;
  }
  if (options.appStateJson) {
    fullUserPrompt += `\n\n[حالة التطبيق الحالية]:\n${options.appStateJson}`;
  }

  currentParts.push({ text: fullUserPrompt });
  contents.push({
    role: 'user',
    parts: currentParts,
  });

  const requestBody: Record<string, unknown> = {
    contents,
    systemInstruction: {
      parts: [
        {
          text: 'أنت المساعد الموسيقي الذكي لتطبيق Maqam Stage Pro الخاص بعزف الأورج الشرقي والغربي (Korg & Yamaha) والمقامات والتشريق والـ MIDI. أجب بوضوح واحترافية وباللغة التي يسأل بها المستخدم، وحلّل أي صورة أو فيديو أو ملف صوتي أو مستند مرفق بدقة.',
        },
      ],
    },
    generationConfig: {
      temperature: 0.6,
      maxOutputTokens: 2048,
    },
  };

  if (Array.isArray(options.functionDeclarations) && options.functionDeclarations.length > 0) {
    requestBody.tools = [
      {
        functionDeclarations: options.functionDeclarations,
      },
    ];
  }

  const targetUrl = `https://${G_HOST}/v1beta/models/${G_MODEL}:generateContent?key=${encodeURIComponent(clientApiKey)}`;

  const response = await fetch(targetUrl, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    const apiMsg = errData?.error?.message || '';

    if (
      response.status === 400 &&
      /API_KEY_INVALID|API key not valid/i.test(apiMsg)
    ) {
      saveResolvedGeminiApiKey('');
      throw new Error(
        'مفتاح Gemini API المدخل غير صالح. انقر على أيقونة المفتاح الذهبية (🔑) لإدخال مفتاح صالح.'
      );
    }

    if (response.status === 429) {
      throw new Error(
        'تم الوصول للحد المجاني المؤقت من Google Gemini. انتظر دقيقة واحدة ثم أعد المحاولة.'
      );
    }

    throw new Error(
      apiMsg || `تعذر الاتصال بـ Google Gemini (رمز الخطأ ${response.status}).`
    );
  }

  const data = await response.json();
  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];

  let replyText = '';
  const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  for (const part of parts) {
    if (typeof part?.text === 'string') {
      replyText += part.text;
    }
    if (part?.functionCall && typeof part.functionCall.name === 'string') {
