import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export const maxDuration = 30;

interface MatchCandidate {
  id: string;
  title?: string;
  text?: string;
  interests?: string[];
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({ matches: [], fallback: true });
  }

  let body: { userInterests?: string[]; candidates?: MatchCandidate[] };
  try {
    body = (await request.json()) as {
      userInterests?: string[];
      candidates?: MatchCandidate[];
    };
  } catch {
    return Response.json({ matches: [], fallback: true });
  }

  const { userInterests, candidates } = body;
  if (
    !Array.isArray(userInterests) ||
    userInterests.length === 0 ||
    !Array.isArray(candidates) ||
    candidates.length === 0
  ) {
    return Response.json({ matches: [] });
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
    return Response.json({ matches: [] });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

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
    return Response.json({ matches: Array.isArray(parsed.matches) ? parsed.matches : [] });
  } catch (error) {
    console.error('Vercel semantic matching error:', error);
    return Response.json({ matches: [], fallback: true });
  }
}
