import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const maxDuration = 30;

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

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      {
        error:
          'GEMINI_API_KEY is not configured. Add GEMINI_API_KEY in your Vercel Project Settings > Environment Variables.',
      },
      { status: 500 },
    );
  }

  let body: { messages?: SkumoMessage[]; userContext?: SkumoUserContext };
  try {
    body = (await request.json()) as {
      messages?: SkumoMessage[];
      userContext?: SkumoUserContext;
    };
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const { messages, userContext } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: 'Please provide at least one message.' }, { status: 400 });
  }

  const sanitizedHistory = messages
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .slice(-20)
    .map((m) => ({
      role: m.role === 'model' ? ('model' as const) : ('user' as const),
      parts: [{ text: m.text.slice(0, 4000) }],
    }));

  if (sanitizedHistory.length === 0) {
    return Response.json({ error: 'Message text cannot be empty.' }, { status: 400 });
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const responseStream = await ai.models.generateContentStream({
          model: 'gemini-4-hydrogen',
          contents: sanitizedHistory,
          config: {
            systemInstruction: buildSkumoSystemInstruction(userContext),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        for await (const chunk of responseStream) {
          const text = chunk.text;
          if (text) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
          }
        }

        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to reach Skumo AI right now.';
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: message })}\n\n`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
