import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, RotateCcw, Send, Sparkles } from 'lucide-react';
import { toUsernameLabel } from '../lib/identity';
import type { UserProfile } from '../types/yesaya';
import { YesayaLogo, YesayaWordmark, renderWithYesayaSmallCaps } from './YesayaLogo';

interface SkumoAiViewProps {
  currentUser: UserProfile;
  onBack?: () => void;
}

interface AiMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const STARTER_PROMPTS = [
  'Write a warm Link intro message based on my interests',
  'Suggest activities or work ideas matching my interests',
  'Help me polish my yesaya bio under 180 characters',
  'Give me 3 fun 24h Status ideas for today',
];

export const SkumoAiView: React.FC<SkumoAiViewProps> = ({ currentUser, onBack }) => {
  const [messages, setMessages] = useState<AiMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text: `Hey ${toUsernameLabel(currentUser.username)}! I'm Skumo AI inside yesaya. Ask me to draft a Link intro, suggest local activities or opportunities, polish your bio, or brainstorm anything.`,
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
            if (
              parseErr instanceof Error &&
              parseErr.message !== 'Unexpected end of JSON input'
            ) {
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
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#F0ECE4] dark:bg-[#101416]">
      <header className="shrink-0 h-15 px-4 sm:px-6 bg-white dark:bg-[#171D20] border-b border-[#E4DFD6] dark:border-[#263035] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-[#F7F6F2] dark:hover:bg-[#1E262A] cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="w-10 h-10 rounded-2xl solar-gradient text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight truncate">
              Skumo AI
            </h2>
            <p className="text-[11px] text-[#5A6570] dark:text-[#9BA7AE] truncate">
              Always-on <YesayaWordmark /> assistant
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleReset}
          disabled={streaming}
          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-xs font-semibold flex items-center gap-1.5 hover:border-[#E55828] cursor-pointer disabled:opacity-60 shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>New Chat</span>
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-3xl mx-auto space-y-4">
          {messages.length <= 1 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendToSkumo(prompt)}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] hover:border-[#E55828] text-left text-xs font-semibold text-[#182026] dark:text-[#CBD4D9] transition-colors cursor-pointer"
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
                      : 'bg-white dark:bg-[#171D20] border border-[#E4DFD6] dark:border-[#263035] text-[#182026] dark:text-[#EBF0F2] rounded-bl-md'
                  }`}
                >
                  {m.text ? (
                    renderWithYesayaSmallCaps(m.text)
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#5A6570] dark:text-[#9BA7AE]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E55828]" />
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

      <footer className="shrink-0 p-3 sm:px-6 bg-white dark:bg-[#171D20] border-t border-[#E4DFD6] dark:border-[#263035] pb-safe">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendToSkumo(input);
          }}
          className="max-w-3xl mx-auto flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Skumo AI anything..."
            disabled={streaming}
            className="flex-1 px-4 py-2.5 rounded-2xl bg-[#F7F6F2] dark:bg-[#101416] border border-[#E4DFD6] dark:border-[#263035] text-sm focus:outline-none focus:border-[#E55828]"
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
