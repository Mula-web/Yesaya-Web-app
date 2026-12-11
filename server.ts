import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import * as webpush from 'web-push';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const distIndex = path.join(distDir, 'index.html');
const serveStaticDist =
  process.env.NODE_ENV === 'production' && fs.existsSync(distIndex);

const VAPID_FILE = path.resolve(__dirname, '.yesaya-vapid.json');
const PUSH_STORE_FILE = path.resolve(__dirname, '.yesaya-push-store.json');

interface StoredSubscription {
  endpoint: string;
  subscription: webpush.PushSubscription;
  userId: string;
  username: string;
  interests: string[];
  locationName?: string;
  notifiedIds: string[];
  lastBackgroundPushAt: number;
  updatedAt: number;
}

interface CatalogListing {
  id: string;
  title: string;
  kind: 'activity' | 'opportunity';
  category: string;
  creatorId: string;
  creatorUsername: string;
  areaName: string;
  tags: string[];
  lookingFor?: string;
  updatedAt: number;
}

interface CatalogPerson {
  userId: string;
  username: string;
  interests: string[];
  locationName?: string;
  updatedAt: number;
}

interface PushStoreState {
  subscriptions: Record<string, StoredSubscription>;
  listings: Record<string, CatalogListing>;
  people: Record<string, CatalogPerson>;
}

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string } {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
  }
  try {
    if (fs.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as {
        publicKey?: string;
        privateKey?: string;
      };
      if (parsed.publicKey && parsed.privateKey) {
        return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
      }
    }
  } catch {
    // Regenerate cleanly if unreadable
  }
  const generated = webpush.generateVAPIDKeys();
  try {
    fs.writeFileSync(VAPID_FILE, JSON.stringify(generated, null, 2));
  } catch {
    // Ignore read-only filesystem
  }
  return generated;
}

const vapidKeys = loadOrCreateVapidKeys();
webpush.setVapidDetails(
  'mailto:support@yesaya.app',
  vapidKeys.publicKey,
  vapidKeys.privateKey,
);

function loadPushStore(): PushStoreState {
  try {
    if (fs.existsSync(PUSH_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PUSH_STORE_FILE, 'utf8')) as Partial<PushStoreState>;
      return {
        subscriptions: parsed.subscriptions || {},
        listings: parsed.listings || {},
        people: parsed.people || {},
      };
    }
  } catch {
    // Ignore corrupt cache
  }
  return { subscriptions: {}, listings: {}, people: {} };
}

const pushStore: PushStoreState = loadPushStore();

function savePushStore() {
  try {
    fs.writeFileSync(PUSH_STORE_FILE, JSON.stringify(pushStore));
  } catch {
    // Ignore read-only filesystem
  }
}

function findInterestOverlap(a: string[], b: string[]): string[] {
  const bMap = new Map<string, string>();
  for (const item of b) {
    const clean = item.trim().toLowerCase();
    if (clean) bMap.set(clean, item.trim());
  }
  const shared: string[] = [];
  for (const item of a) {
    const clean = item.trim().toLowerCase();
    if (!clean) continue;
    if (bMap.has(clean)) {
      shared.push(item.trim());
      continue;
    }
    for (const [bKey, bOrig] of bMap.entries()) {
      if (clean.length >= 4 && bKey.length >= 4 && (clean.includes(bKey) || bKey.includes(clean))) {
        shared.push(bOrig);
        break;
      }
    }
  }
  return Array.from(new Set(shared));
}

interface SuggestionItem {
  id: string;
  title: string;
  body: string;
  tag: string;
  url: string;
}

function buildSuggestionsForUser(
  userId: string,
  userInterests: string[],
  alreadyNotified: Set<string>,
): SuggestionItem[] {
  const suggestions: SuggestionItem[] = [];
  const cleanInterests = userInterests.filter((i) => i.trim().length > 0);
  if (cleanInterests.length === 0) return suggestions;

  // 1. Matching events / activities / opportunities
  const listings = Object.values(pushStore.listings).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const l of listings) {
    if (l.creatorId === userId) continue;
    const notifKey = `listing:${l.id}`;
    if (alreadyNotified.has(notifKey)) continue;
    const haystack = [
      ...l.tags,
      ...(l.title ? l.title.split(/\s+/) : []),
      ...(l.lookingFor ? l.lookingFor.split(/\s+/) : []),
    ];
    const shared = findInterestOverlap(cleanInterests, haystack);
    if (shared.length > 0) {
      const kindLabel = l.kind === 'opportunity' ? 'opportunity' : 'event';
      suggestions.push({
        id: notifKey,
        title: `Join ${kindLabel} on yesaya: ${l.title}`,
        body: `Matches ${shared.slice(0, 2).join(' & ')} (${l.areaName || 'Nearby'}) · Tap to join`,
        tag: `yesaya-event-${l.id}`,
        url: '/?tab=discover&mode=activities',
      });
    }
  }

  // 2. People with the same interests
  const people = Object.values(pushStore.people).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const p of people) {
    if (p.userId === userId) continue;
    const notifKey = `person:${p.userId}`;
    if (alreadyNotified.has(notifKey)) continue;
    const shared = findInterestOverlap(cleanInterests, p.interests || []);
    if (shared.length > 0) {
      const handle = p.username.startsWith('@') ? p.username : `@${p.username}`;
      suggestions.push({
        id: notifKey,
        title: `Connect with ${handle} on yesaya`,
        body: `Shares your interest in ${shared.slice(0, 2).join(' & ')}${p.locationName ? ` · ${p.locationName}` : ''} · Tap to link`,
        tag: `yesaya-person-${p.userId}`,
        url: '/?tab=discover&mode=people',
      });
    }
  }

  return suggestions;
}

async function sendWebPushToSub(sub: StoredSubscription, payload: SuggestionItem): Promise<boolean> {
  try {
    await webpush.sendNotification(
      sub.subscription,
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        tag: payload.tag,
        url: payload.url,
      }),
      { TTL: 60 * 60 * 12 },
    );
    return true;
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? (err as { statusCode?: number }).statusCode
        : undefined;
    if (statusCode === 404 || statusCode === 410) {
      delete pushStore.subscriptions[sub.endpoint];
      savePushStore();
    }
    return false;
  }
}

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

const DEV_MANIFEST = {
  id: '/',
  name: "yesaya — Let's Link.",
  short_name: 'yesaya',
  description:
    'Discover people with shared interests, join or host local activities and opportunities, and enjoy private end-to-end encrypted chats and calls.',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'any',
  background_color: '#F7F6F2',
  theme_color: '#E55828',
  categories: ['social', 'communication', 'lifestyle'],
  icons: [
    {
      src: '/pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Web Push & Background Suggestion Endpoints
  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json({ publicKey: vapidKeys.publicKey });
  });

  app.post('/api/push/subscribe', (req, res) => {
    const { subscription, userId, username, interests, locationName } = req.body as {
      subscription?: webpush.PushSubscription;
      userId?: string;
      username?: string;
      interests?: string[];
      locationName?: string;
    };
    if (!subscription?.endpoint || !userId) {
      res.status(400).json({ error: 'Missing push subscription or userId.' });
      return;
    }

    const existing = pushStore.subscriptions[subscription.endpoint];
    pushStore.subscriptions[subscription.endpoint] = {
      endpoint: subscription.endpoint,
      subscription,
      userId,
      username: username || existing?.username || 'yesaya_user',
      interests: Array.isArray(interests) ? interests.slice(0, 20) : existing?.interests || [],
      locationName: locationName || existing?.locationName,
      notifiedIds: existing?.notifiedIds || [],
      lastBackgroundPushAt: existing?.lastBackgroundPushAt || 0,
      updatedAt: Date.now(),
    };
    savePushStore();
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    const { endpoint } = req.body as { endpoint?: string };
    if (endpoint && pushStore.subscriptions[endpoint]) {
      delete pushStore.subscriptions[endpoint];
      savePushStore();
    }
    res.json({ ok: true });
  });

  app.post('/api/push/sync-catalog', (req, res) => {
    const { listings, people } = req.body as {
      listings?: CatalogListing[];
      people?: CatalogPerson[];
    };
    const now = Date.now();
    if (Array.isArray(listings)) {
      for (const l of listings.slice(0, 120)) {
        if (!l?.id || !l.title) continue;
        pushStore.listings[l.id] = {
          id: l.id,
          title: l.title.slice(0, 120),
          kind: l.kind === 'opportunity' ? 'opportunity' : 'activity',
          category: (l.category || 'Activity').slice(0, 60),
          creatorId: l.creatorId || '',
          creatorUsername: l.creatorUsername || 'yesaya_user',
          areaName: l.areaName || 'Nearby',
          tags: Array.isArray(l.tags) ? l.tags.slice(0, 15) : [],
          lookingFor: l.lookingFor ? l.lookingFor.slice(0, 140) : '',
          updatedAt: now,
        };
      }
    }
    if (Array.isArray(people)) {
      for (const p of people.slice(0, 200)) {
        if (!p?.userId || !p.username) continue;
        pushStore.people[p.userId] = {
          userId: p.userId,
          username: p.username.slice(0, 40),
          interests: Array.isArray(p.interests) ? p.interests.slice(0, 20) : [],
          locationName: p.locationName?.slice(0, 80),
          updatedAt: now,
        };
      }
    }
    savePushStore();
    res.json({ ok: true });
  });

  app.post('/api/push/notify-event-created', async (req, res) => {
    const { listing } = req.body as { listing?: CatalogListing };
    if (!listing?.id || !listing.title) {
      res.status(400).json({ error: 'Missing listing details.' });
      return;
    }
    const cleanListing: CatalogListing = {
      id: listing.id,
      title: listing.title.slice(0, 120),
      kind: listing.kind === 'opportunity' ? 'opportunity' : 'activity',
      category: (listing.category || 'Activity').slice(0, 60),
      creatorId: listing.creatorId || '',
      creatorUsername: listing.creatorUsername || 'yesaya_user',
      areaName: listing.areaName || 'Nearby',
      tags: Array.isArray(listing.tags) ? listing.tags.slice(0, 15) : [],
      lookingFor: listing.lookingFor ? listing.lookingFor.slice(0, 140) : '',
      updatedAt: Date.now(),
    };
    pushStore.listings[cleanListing.id] = cleanListing;

    let sentCount = 0;
    const notifKey = `listing:${cleanListing.id}`;
    const subs = Object.values(pushStore.subscriptions);
    await Promise.all(
      subs.map(async (sub) => {
        if (sub.userId === cleanListing.creatorId) return;
        if (sub.notifiedIds.includes(notifKey)) return;
        const haystack = [
          ...cleanListing.tags,
          ...cleanListing.title.split(/\s+/),
          ...(cleanListing.lookingFor ? cleanListing.lookingFor.split(/\s+/) : []),
        ];
        const shared = findInterestOverlap(sub.interests || [], haystack);
        if (shared.length === 0) return;
        const kindLabel = cleanListing.kind === 'opportunity' ? 'opportunity' : 'event';
        const ok = await sendWebPushToSub(sub, {
          id: notifKey,
          title: `Join ${kindLabel} on yesaya: ${cleanListing.title}`,
          body: `Matches ${shared.slice(0, 2).join(' & ')} (${cleanListing.areaName || 'Nearby'}) · Tap to join`,
          tag: `yesaya-event-${cleanListing.id}`,
          url: '/?tab=discover&mode=activities',
        });
        if (ok) {
          sentCount += 1;
          sub.notifiedIds = [...sub.notifiedIds.slice(-80), notifKey];
          sub.lastBackgroundPushAt = Date.now();
        }
      }),
    );

    savePushStore();
    res.json({ ok: true, sentCount });
  });

  app.post('/api/push/notify-profile-interests', async (req, res) => {
    const { user } = req.body as { user?: CatalogPerson };
    if (!user?.userId || !user.username) {
      res.status(400).json({ error: 'Missing user profile summary.' });
      return;
    }
    const cleanPerson: CatalogPerson = {
      userId: user.userId,
      username: user.username.slice(0, 40),
      interests: Array.isArray(user.interests) ? user.interests.slice(0, 20) : [],
      locationName: user.locationName?.slice(0, 80),
      updatedAt: Date.now(),
    };
    pushStore.people[cleanPerson.userId] = cleanPerson;

    let sentCount = 0;
    const notifKey = `person:${cleanPerson.userId}`;
    const handle = cleanPerson.username.startsWith('@')
      ? cleanPerson.username
      : `@${cleanPerson.username}`;
    const subs = Object.values(pushStore.subscriptions);
    await Promise.all(
      subs.map(async (sub) => {
        if (sub.userId === cleanPerson.userId) return;
        if (sub.notifiedIds.includes(notifKey)) return;
        const shared = findInterestOverlap(sub.interests || [], cleanPerson.interests);
        if (shared.length === 0) return;
        const ok = await sendWebPushToSub(sub, {
          id: notifKey,
          title: `Connect with ${handle} on yesaya`,
          body: `Shares your interest in ${shared.slice(0, 2).join(' & ')}${cleanPerson.locationName ? ` · ${cleanPerson.locationName}` : ''} · Tap to link`,
          tag: `yesaya-person-${cleanPerson.userId}`,
          url: '/?tab=discover&mode=people',
        });
        if (ok) {
          sentCount += 1;
          sub.notifiedIds = [...sub.notifiedIds.slice(-80), notifKey];
          sub.lastBackgroundPushAt = Date.now();
        }
      }),
    );

    savePushStore();
    res.json({ ok: true, sentCount });
  });

  app.get('/api/push/suggestions', (req, res) => {
    const endpoint = typeof req.query.endpoint === 'string' ? req.query.endpoint : '';
    const sub = endpoint ? pushStore.subscriptions[endpoint] : undefined;
    if (!sub) {
      res.json({ suggestions: [] });
      return;
    }
    const already = new Set(sub.notifiedIds || []);
    const suggestions = buildSuggestionsForUser(sub.userId, sub.interests || [], already).slice(0, 2);
    if (suggestions.length > 0) {
      sub.notifiedIds = [
        ...(sub.notifiedIds || []).slice(-80),
        ...suggestions.map((s) => s.id),
      ];
      sub.lastBackgroundPushAt = Date.now();
      savePushStore();
    }
    res.json({ suggestions });
  });

  app.post('/api/push/send-test', async (req, res) => {
    const { endpoint } = req.body as { endpoint?: string };
    const sub = endpoint ? pushStore.subscriptions[endpoint] : undefined;
    if (!sub) {
      res.status(404).json({ error: 'Device push subscription not found yet.' });
      return;
    }
    const suggestions = buildSuggestionsForUser(sub.userId, sub.interests || [], new Set());
    const payload: SuggestionItem = suggestions[0] || {
      id: `test-${Date.now()}`,
      title: 'yesaya background alerts active',
      body: 'You will get notified about events to join and people sharing your interests even when the app is closed.',
      tag: 'yesaya-test-push',
      url: '/?tab=discover',
    };
    const ok = await sendWebPushToSub(sub, payload);
    res.json({ ok });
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

  // Periodic background suggestion dispatcher for subscribed devices even when the app is closed
  setInterval(() => {
    const now = Date.now();
    const cooldownMs = 4 * 60 * 60 * 1000;
    const subs = Object.values(pushStore.subscriptions);
    void (async () => {
      let changed = false;
      for (const sub of subs) {
        if (now - (sub.lastBackgroundPushAt || 0) < cooldownMs) continue;
        const already = new Set(sub.notifiedIds || []);
        const nextSuggestions = buildSuggestionsForUser(sub.userId, sub.interests || [], already);
        if (nextSuggestions.length === 0) continue;
        const top = nextSuggestions[0];
        const ok = await sendWebPushToSub(sub, top);
        if (ok) {
          sub.notifiedIds = [...(sub.notifiedIds || []).slice(-80), top.id];
          sub.lastBackgroundPushAt = now;
          changed = true;
        }
      }
      if (changed) savePushStore();
    })();
  }, 15 * 60 * 1000);

  if (!serveStaticDist) {
    app.get('/manifest.webmanifest', (_req, res) => {
      res.status(200).setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.send(JSON.stringify(DEV_MANIFEST));
    });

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
