import { useState } from 'react';
import { Mic, MicOff, PhoneCall, Send, Volume2 } from 'lucide-react';
import type { PatientFullBundle, SupportedLanguage } from '../../types/clinical';
import { getLanguageInfo, SUPPORTED_LANGUAGES } from '../../utils/clinicalRules';
import { apiRequest } from '../../lib/api';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  escalateUrgent?: boolean;
}

const SUGGESTED_QUESTIONS = [
  'Can I walk today?',
  'What food should I eat?',
  'How should I care for my wound?',
  'When should I take my medicine?',
  'When is my next hospital appointment?',
];

export function RecoveryAssistantView({
  bundle,
  language,
  onLanguageChange,
}: {
  bundle: PatientFullBundle;
  language: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: `Hello ${bundle.patient.name}. I can answer questions using your verified recovery instructions from ${
        bundle.doctor?.name ?? 'your care team'
      }. If I do not have a verified answer, I will guide you to contact your care team.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const langMeta = getLanguageInfo(language);

  function speakText(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = langMeta.speechLocale;
    utter.rate = 0.94;
    window.speechSynthesis.speak(utter);
  }

  function startVoice() {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        start: () => void;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        start: () => void;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setError('Voice input is unavailable in this browser.');
      return;
    }
    const rec = new Rec();
    rec.lang = langMeta.speechLocale;
    setListening(true);
    rec.onresult = (e) => {
      const t = e.results?.[0]?.[0]?.transcript || '';
      setInput((prev) => `${prev} ${t}`.trim());
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function askQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    const nextHistory = [...messages, { role: 'user' as const, text: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    try {
      const res = await apiRequest<{ reply: string; escalateUrgent: boolean }>(
        `/api/patients/${bundle.patient.id}/assistant`,
        {
          method: 'POST',
          body: JSON.stringify({
            question: trimmed,
            language,
            history: messages.map((m) => ({ role: m.role, text: m.text })),
          }),
        }
      );
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.reply, escalateUrgent: res.escalateUrgent },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant could not respond right now.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Recovery Assistant</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Answers strictly grounded in your doctor-verified discharge instructions.
          </p>
        </div>
        <select
          aria-label="Assistant language"
          value={language}
          onChange={(e) => onLanguageChange(e.target.value as SupportedLanguage)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
        >
          {SUPPORTED_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label} ({l.nativeLabel})
            </option>
          ))}
        </select>
      </div>

      {/* Quick prompts */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => askQuestion(q)}
            className="px-3 py-1.5 text-xs font-medium text-sky-900 bg-white border border-slate-200 rounded-lg hover:border-sky-300 hover:bg-sky-50/60 transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat surface */}
      <div className="bg-white border border-slate-200 rounded-xl flex flex-col min-h-[420px]">
        <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[480px]">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-sky-700 text-white'
                    : m.escalateUrgent
                      ? 'bg-red-50 border border-red-300 text-red-900'
                      : 'bg-slate-100 text-slate-900'
                }`}
              >
                {m.escalateUrgent && (
                  <div className="flex items-center gap-1.5 font-semibold text-xs mb-1.5 text-red-800">
                    <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                    Immediate Emergency Guidance
                  </div>
                )}
                <p className="whitespace-pre-line">{m.text}</p>
                {m.role === 'assistant' && (
                  <button
                    type="button"
                    onClick={() => speakText(m.text)}
                    className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-sky-700"
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Listen
                  </button>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="text-xs text-slate-500 px-2">Checking your verified recovery plan...</div>
          )}
        </div>

        {error && (
          <div role="alert" className="mx-5 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askQuestion(input);
          }}
          className="border-t border-slate-200 p-3 flex items-center gap-2"
        >
          <button
            type="button"
            onClick={startVoice}
            aria-label="Speak question"
            className={`p-2.5 rounded-lg border shrink-0 ${
              listening
                ? 'border-red-300 bg-red-50 text-red-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question about your verified care plan..."
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send question"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
