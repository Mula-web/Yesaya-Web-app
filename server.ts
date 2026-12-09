import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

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

function buildSkumoSystemInstruction(ctx?: SkumoUserContext): string {
  const parts = [
    'You are Skumo AI, the built-in companion inside Yesaya ("Link" — from Skumo), a warm, human-centered social discovery and real-time messaging app.',
    'Tone: friendly, concise, encouraging, conversational, and practical. Never sound robotic or overly corporate.',
    'Your specialties inside Yesaya:',
    '1. Writing natural, warm intro messages when sending a Link request to someone who shares interests.',
    '2. Suggesting meetup ideas, conversation starters, or shared projects based on overlapping interests.',
    '3. Polishing a user bio or 24-hour status update so it feels authentic and approachable.',
    '4. Answering everyday questions, brainstorming, coding help, travel tips, and creative ideas.',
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
        error: 'Gemini API key is not configured on the server. Please add GEMINI_API_KEY in Settings > Secrets.',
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
      const message = error instanceof Error ? error.message : 'Unable to reach Skumo AI right now.';
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      } else {
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
        res.end();
      }
    }
  });

  if (!serveStaticDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Yesaya web server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
