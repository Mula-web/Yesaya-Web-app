import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw, Send, Sparkles } from 'lucide-react';
import { toUsernameLabel } from '../lib/identity';
import type { UserProfile } from '../types/yesaya';
import { YesayaLogo, YesayaWordmark, renderWithYesayaSmallCaps } from './YesayaLogo';

interface SkumoAiViewProps {
  currentUser: UserProfile;
}

interface AiMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const STARTER_PROMPTS = [
  'Write a warm Link intro message based on my interests',
  'Help me polish my Yesaya bio under 180 characters',
  'Give me 3 fun 24h Status ideas for today',
  'Suggest casual meetup ideas near my city',
];

export const SkumoAiView: React.FC<SkumoAiViewProps> = ({ currentUser }) => {
  const [messages, setMessages] = useState<AiMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: `Hey ${toUsernameLabel(currentUser.username)}! I'm Skumo AI, your companion inside yesaya. Need a friendly intro message for a Link request, a fresher bio, or local hangout ideas? Ask me anything.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendToSkumo = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || streaming) return;

    setError(null);
    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };
    const assistantId = `m_${Date.now() + 1}`;
    const nextHistory = [...messages, userMsg];

    setMessages([...nextHistory, { id: assistantId, role: 'model', text: '' }]);
    setInput('');
    setStreaming(true);

    try {
      const response = await fetch('/api/skumo-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory
            .filter((m) => m.id !== 'welcome')
            .map((m) => ({ role: m.role, text: m.text })),
          userContext: {
            displayName: toUsernameLabel(currentUser.username),
            username: currentUser.username,
            bio: currentUser.bio,
            interests: currentUser.interests,
            locationName: currentUser.locationName,
          },
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody.error || `Request failed (${response.status})`);
      }

      if (!response.body) {
        throw new Error('Streaming response body unavailable.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payloadStr = line.slice(6).trim();
          if (!payloadStr) continue;
          try {
            const parsed = JSON.parse(payloadStr) as {
              text?: string;
              error?: string;
              done?: boolean;
            };
            if (parsed.error) {
              throw new Error(parsed.error);
            }
            if (parsed.text) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, text: m.text + parsed.text } : m,
                ),
              );
            }
          } catch (parseErr) {
            if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
              throw parseErr;
            }
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Skumo AI.';
      setError(msg);
      setMessages((prev) =>
        prev.filter((m) => !(m.id === assistantId && m.text.trim() === '')),
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleReset = () => {
    setError(null);
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        text: `Fresh start, ${toUsernameLabel(currentUser.username)}! What would you like to brainstorm or craft together?`,
      },
    ]);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <header className="shrink-0 px-4 sm:px-6 py-4 bg-white/85 dark:bg-[#1B1917]/85 backdrop-blur-md border-b border-[#EFE1D1] dark:border-[#2C2724]">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-extrabold tracking-tight">Skumo AI</h1>
              <p className="text-xs text-[#6B625B] dark:text-[#A89F97]">
                Friendly <YesayaWordmark /> companion powered by Gemini
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleReset}
            disabled={streaming}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-xs font-semibold flex items-center gap-1.5 hover:border-[#FF5C28] cursor-pointer disabled:opacity-60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New Chat</span>
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-4xl mx-auto space-y-4">
          {messages.length <= 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendToSkumo(prompt)}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] hover:border-[#FF5C28] text-left text-xs font-semibold text-[#3E3732] dark:text-[#D8D0C8] transition-colors cursor-pointer"
                >
                  {renderWithYesayaSmallCaps(prompt)}
                </button>
              ))}
            </div>
          )}

          {messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <div
                key={m.id}
                className={`flex items-end gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && <YesayaLogo size={30} className="shrink-0 mb-1" />}
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isUser
                      ? 'solar-gradient text-white rounded-br-md'
                      : 'bg-white dark:bg-[#1B1917] border border-[#EFE1D1] dark:border-[#2C2724] text-[#141414] dark:text-[#F7F2EC] rounded-bl-md'
                  }`}
                >
                  {m.text ? (
                    renderWithYesayaSmallCaps(m.text)
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#6B625B] dark:text-[#A89F97]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF5C28]" />
                      Thinking...
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <footer className="shrink-0 p-3 sm:px-6 bg-white dark:bg-[#1B1917] border-t border-[#EFE1D1] dark:border-[#2C2724]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendToSkumo(input);
          }}
          className="max-w-4xl mx-auto flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Skumo AI anything..."
            disabled={streaming}
            className="flex-1 px-4 py-2.5 rounded-2xl bg-[#FFF8F0] dark:bg-[#141210] border border-[#EBDCCB] dark:border-[#2C2724] text-sm focus:outline-none focus:border-[#FF5C28]"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            aria-label="Send to Skumo AI"
            className="min-h-[42px] min-w-[46px] px-4 rounded-2xl solar-gradient text-white flex items-center justify-center cursor-pointer disabled:opacity-60 shrink-0"
          >
            {streaming ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      </footer>
    </div>
  );
};
