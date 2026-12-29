const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
];

async function callGemini(model, apiKey, prompt, systemPrompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const generationConfig = {
    temperature: 0.3,
    maxOutputTokens: 900,
  };

  if (model.includes('flash-lite') && model.startsWith('gemini-3')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  } else if (model.startsWith('gemini-3')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  } else if (model.startsWith('gemini-2.5')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        systemInstruction: systemPrompt
          ? { parts: [{ text: systemPrompt }] }
          : undefined,
        generationConfig,
      }),
    });

    const data = await response.json().catch(() => null);
    if (response.ok && data) {
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('\n')
        .trim();
      if (text) {
        return { ok: true, text, model };
      }
      return { ok: false, status: 502, detail: 'Empty Gemini response' };
    }

    return {
      ok: false,
      status: response.status,
      detail: data?.error?.message || `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: 504,
      detail: error instanceof Error ? error.message : 'Timeout',
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY not configured' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const systemPrompt =
    typeof body?.systemPrompt === 'string' ? body.systemPrompt.trim() : '';

  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required' });
    return;
  }

  const envModel = (process.env.GEMINI_MODEL || '').trim();
  const modelsToTry = envModel
    ? [envModel, ...DEFAULT_MODELS.filter((m) => m !== envModel)]
    : DEFAULT_MODELS;

  let lastDetail = 'Gemini API unavailable';
  for (const model of modelsToTry) {
    const result = await callGemini(model, apiKey, prompt, systemPrompt);
    if (result.ok) {
      res.status(200).json({ text: result.text, model: result.model });
      return;
    }
    lastDetail = result.detail;
  }

  res.status(502).json({ error: lastDetail });
}
