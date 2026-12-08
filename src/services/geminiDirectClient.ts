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

/**
 * Server-Side Gemini API Proxy Client.
 * All Gemini model interactions, multimodal inputs, and streaming are executed server-side
 * on the backend (/api/ai/copilot and /api/ai/copilot/stream), keeping the application working
 * seamlessly for all users and environments.
 */
export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const clientApiKey = getResolvedGeminiApiKey();

  // If streaming callback is provided, route through the server SSE stream endpoint
  if (typeof options.onStreamChunk === 'function') {
    return await executeServerStreamingGemini(clientApiKey, options);
  }

  // Standard server-side Gemini request
  const response = await fetch('/api/ai/copilot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(clientApiKey ? { 'x-gemini-api-key': clientApiKey } : {}),
    },
    body: JSON.stringify({
      apiKey: clientApiKey,
      message: options.userMessage,
      history: options.history,
      mediaAttachments: options.mediaAttachments,
      fileAnalysisReport: options.fileAnalysisReport,
      technicalSummaryText: options.technicalSummaryText,
      activeContext: options.appStateJson ? JSON.parse(options.appStateJson) : undefined,
    }),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Server Gemini request failed with status ${response.status}`);
  }

  const data = await response.json();
  if (data.available && typeof data.text === 'string') {
    return {
      text: data.text || '',
      functionCalls: Array.isArray(data.functionCalls) ? data.functionCalls : [],
    };
  }

  if (data.fallback && data.reason === 'invalid_api_key') {
    saveResolvedGeminiApiKey('');
    throw new Error(
      'مفتاح Gemini API المدخل غير صالح أو منتهي الصلاحية. انقر على أيقونة المفتاح الذهبية (🔑) لإدخال مفتاح صالح.'
    );
  }

  if (data.fallback && data.reason === 'missing_api_key') {
    throw new Error(
      'مفتاح Gemini API غير موجود. انقر على أيقونة المفتاح الذهبية (🔑) في شريط العنوان لإدخال مفتاحك المجاني فوراً.'
    );
  }

  return {
    text: data.text || '',
    functionCalls: Array.isArray(data.functionCalls) ? data.functionCalls : [],
  };
}

/**
 * Executes a streaming request against the server's SSE endpoint.
 */
async function executeServerStreamingGemini(
  clientApiKey: string,
  options: DirectGeminiQueryOptions
): Promise<DirectGeminiResult> {
  const response = await fetch('/api/ai/copilot/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(clientApiKey ? { 'x-gemini-api-key': clientApiKey } : {}),
    },
    body: JSON.stringify({
      apiKey: clientApiKey,
      message: options.userMessage,
      history: options.history,
      mediaAttachments: options.mediaAttachments,
      fileAnalysisReport: options.fileAnalysisReport,
      technicalSummaryText: options.technicalSummaryText,
      activeContext: options.appStateJson ? JSON.parse(options.appStateJson) : undefined,
    }),
  });

  if (!response.ok) {
    // Fall back to non-streaming endpoint
    return await queryGeminiDirectClient({ ...options, onStreamChunk: undefined });
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return await queryGeminiDirectClient({ ...options, onStreamChunk: undefined });
  }

  const decoder = new TextDecoder();
  let fullText = '';
  let functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  try {
    let done = false;
    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) {
        done = true;
        break;
      }
      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n');
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const jsonStr = line.slice(6).trim();
          if (jsonStr === '[DONE]') {
            done = true;
            break;
          }
          try {
            const parsed = JSON.parse(jsonStr);
            if (typeof parsed.text === 'string' && parsed.text) {
              fullText += parsed.text;
              options.onStreamChunk?.(parsed.text);
            }
            if (Array.isArray(parsed.functionCalls)) {
              functionCalls = parsed.functionCalls;
            }
          } catch {}
        }
      }
    }
  } catch (err) {
    console.warn('[Gemini Stream Reader Error]', err);
  }

  return {
    text: fullText,
    functionCalls,
  };
}
