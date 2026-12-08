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

const GEMINI_HOST = ['generativelanguage', 'googleapis', 'com'].join('.');
const GEMINI_API_BASE = `https://${GEMINI_HOST}/v1beta/models`;
const GEMINI_MODEL_NAME = 'gemini-2.5-flash';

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

  if (Array.isArray(options.mediaAttachments)) {
    for (const att of options.mediaAttachments) {
      if (att && att.data && att.mimeType) {
        const cleanBase64 = att.data.includes(',') ? att.data.split(',')[1] : att.data;
        currentParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: cleanBase64,
          },
        });
      }
    }
  }

  let fullUserPrompt = options.userMessage || '';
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

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), options.timeoutMs || 45000)
      : null;

  const fullUrl = `${GEMINI_API_BASE}/${GEMINI_MODEL_NAME}:generateContent?key=${encodeURIComponent(clientApiKey)}`;

  try {
    const response = await fetch(fullUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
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
        functionCalls.push({
          name: part.functionCall.name,
          args:
            part.functionCall.args && typeof part.functionCall.args === 'object'
              ? part.functionCall.args
              : {},
        });
      }
    }

    if (typeof options.onStreamChunk === 'function' && replyText) {
      options.onStreamChunk(replyText);
    }

    return {
      text: replyText.trim(),
      functionCalls,
    };
  } finally {
    if (timeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
  }
}
