import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const distIndex = path.join(distDir, 'index.html');
const serveStaticDist =
  process.env.NODE_ENV === 'production' && fs.existsSync(distIndex);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface SkumoMessage {
  role: 'user' | 'model';
  text: string;
}

interface SkumoUserContext {
  displayName?: string;
  username?: string;
  bio?: string;
  interests?: string[];
  locationName?: string;
}

interface MatchCandidate {
  id: string;
  title?: string;
  text?: string;
  interests?: string[];
}

function buildSkumoSystemInstruction(ctx?: SkumoUserContext): string {
  const parts = [
    'You are Skumo AI, the built-in companion inside yesaya ("Let\'s Link." — From Skumo), a warm, human-centered social discovery, activities/opportunities, and encrypted real-time messaging app. Always write the name yesaya strictly in lowercase.',
    'Tone: friendly, concise, encouraging, conversational, and practical. Never sound robotic or overly corporate.',
    'Your specialties inside yesaya:',
    '1. Writing natural, warm intro messages when sending a Link request to someone or joining an activity/opportunity.',
    '2. Suggesting meetup ideas, conversation starters, or collaboration ideas based on overlapping interests.',
    '3. Polishing a user bio, 24-hour status, or activity/opportunity post so it feels clear and inviting.',
    '4. Answering everyday questions, brainstorming, career/accounting/business advice, coding help, travel tips, and creative ideas.',
    'Keep responses crisp and easy to read on both mobile and desktop. Use short paragraphs or compact lists when helpful.',
  ];

  if (ctx) {
    const profileDetails: string[] = [];
    if (ctx.displayName) profileDetails.push(`Name: ${ctx.displayName}`);
    if (ctx.username) profileDetails.push(`Handle: @${ctx.username}`);
    if (ctx.locationName) profileDetails.push(`Location: ${ctx.locationName}`);
    if (ctx.interests && ctx.interests.length > 0) {
      profileDetails.push(`Interests: ${ctx.interests.join(', ')}`);
    }
    if (ctx.bio) profileDetails.push(`Bio: ${ctx.bio}`);
    if (profileDetails.length > 0) {
      parts.push(`\nCurrent user profile context:\n${profileDetails.join('\n')}`);
    }
  }

  return parts.join('\n');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/skumo-ai', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          'Gemini API key is not configured on the server. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const { messages, userContext } = req.body as {
      messages?: SkumoMessage[];
      userContext?: SkumoUserContext;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Please provide at least one message.' });
      return;
    }

    const sanitizedHistory = messages
      .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
      .slice(-20)
      .map((m) => ({
        role: m.role === 'model' ? ('model' as const) : ('user' as const),
        parts: [{ text: m.text.slice(0, 4000) }],
      }));

    if (sanitizedHistory.length === 0) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }

    try {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');

      const stream = await ai.models.generateContentStream({
        model: 'gemini-4-hydrogen',
        contents: sanitizedHistory,
        config: {
          systemInstruction: buildSkumoSystemInstruction(userContext),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      for await (const chunk of stream) {
        const text = chunk.text;
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      console.error('Skumo AI error:', error);
      const message =
        error instanceof Error ? error.message : 'Unable to reach Skumo AI right now.';
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      } else {
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/match-interests', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.json({ matches: [], fallback: true });
      return;
    }

    const { userInterests, candidates } = req.body as {
      userInterests?: string[];
      candidates?: MatchCandidate[];
    };

    if (!Array.isArray(userInterests) || userInterests.length === 0 || !Array.isArray(candidates) || candidates.length === 0) {
      res.json({ matches: [] });
      return;
    }

    const cleanInterests = userInterests
      .filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
      .slice(0, 20);

    const cleanCandidates = candidates
      .filter((c) => c && typeof c.id === 'string')
      .slice(0, 40)
      .map((c) => ({
        id: c.id,
        title: (c.title || '').slice(0, 120),
        text: (c.text || '').slice(0, 220),
        interests: Array.isArray(c.interests) ? c.interests.slice(0, 15) : [],
      }));

    if (cleanInterests.length === 0 || cleanCandidates.length === 0) {
      res.json({ matches: [] });
      return;
    }

    try {
      const prompt = [
        'Compare the user interests below against each candidate item (person or activity/opportunity).',
        'Identify semantic and conceptual matches even when expressed in completely different words (for example: "soccer" <-> "football", "accounting" <-> "bookkeeping / finance / audit", "house cleaning" <-> "domestic help / housekeeping", "programming" <-> "software / web dev", "startups" <-> "entrepreneurship / business partner").',
        'Only include candidates with score >= 45 out of 100. Keep reason under 14 words.',
        `User interests: ${JSON.stringify(cleanInterests)}`,
        `Candidates: ${JSON.stringify(cleanCandidates)}`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              matches: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    score: { type: Type.NUMBER },
                    matchedTerms: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    reason: { type: Type.STRING },
                  },
                  required: ['id', 'score', 'matchedTerms', 'reason'],
                },
              },
            },
            required: ['matches'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{"matches":[]}') as {
        matches?: Array<{
          id: string;
          score: number;
          matchedTerms: string[];
          reason: string;
        }>;
      };
      res.json({ matches: Array.isArray(parsed.matches) ? parsed.matches : [] });
    } catch (error) {
      console.error('Semantic matching error:', error);
      res.json({ matches: [], fallback: true });
    }
  });

  if (!serveStaticDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.environments.client.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const startMarker = 'const transport = normalizeModuleRunnerTransport(';
        const endMarker = '\nlet willUnload = false;';
        const startIdx = result.code.indexOf(startMarker);
        const endIdx = startIdx !== -1 ? result.code.indexOf(endMarker, startIdx) : -1;
        const patchedCode =
          startIdx !== -1 && endIdx !== -1
            ? `${result.code.slice(0, startIdx)}const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });${result.code.slice(endIdx)}`
            : result.code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket connection disabled */'
              );
        res.status(200).setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patchedCode);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`yesaya web server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
