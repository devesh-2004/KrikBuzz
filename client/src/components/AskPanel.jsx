import { useEffect, useRef, useState } from "react";
import { askMatch } from "../lib/api.js";

const STARTER_QUESTIONS = [
  "Who is the top scorer?",
  "Current run rate?",
  "Who took the most wickets?",
  "How many extras?",
  "Last ball?",
  "What was the ball speed?",
];

function SourceBadge({ source, answerable }) {
  if (!answerable || source === "refusal") {
    return (
      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
        Refused
      </span>
    );
  }
  if (source === "gemini") {
    return (
      <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
        AI
      </span>
    );
  }
  return (
    <span className="rounded-md bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
      Stats
    </span>
  );
}

export default function AskPanel({ matchId = "demo" }) {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);

  const lastFailedQuestionRef = useRef("");
  const recognitionRef = useRef(null);
  const readAloudRef = useRef(false);

  const SpeechRecognitionCtor =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;
  const voiceSupported = Boolean(SpeechRecognitionCtor);
  const speechSynthesisSupported =
    typeof window !== "undefined" && "speechSynthesis" in window;

  useEffect(() => {
    readAloudRef.current = readAloud;
    if (!readAloud && speechSynthesisSupported) {
      window.speechSynthesis.cancel();
    }
  }, [readAloud, speechSynthesisSupported]);

  useEffect(() => {
    setHistory([]);
    setError("");
  }, [matchId]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore stop errors on unmount
      }
      if (speechSynthesisSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speechSynthesisSupported]);

  async function submitQuestion(rawQuestion) {
    const clean = String(rawQuestion || "").trim();
    if (clean.length < 2) {
      setError("Please enter at least 2 characters.");
      return;
    }

    setError("");
    setLoading(true);
    lastFailedQuestionRef.current = clean;

    try {
      const data = await askMatch(matchId, { question: clean });
      setHistory((prev) => [
        {
          id: `${Date.now()}-${prev.length}`,
          question: clean,
          answer: data.answer,
          answerable: data.answerable,
          source: data.source,
          asOfSeq: data.asOfSeq,
        },
        ...prev,
      ]);
      setQuestion("");
      lastFailedQuestionRef.current = "";

      if (readAloudRef.current && speechSynthesisSupported && data.answer) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(data.answer);
          utterance.lang = "en-IN";
          window.speechSynthesis.speak(utterance);
        } catch {
          // ignore speech synthesis errors
        }
      }
    } catch (err) {
      setError(err?.message || "Failed to query match stats.");
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    void submitQuestion(question);
  }

  function handleToggleVoice() {
    if (!SpeechRecognitionCtor) return;

    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }

    setError("");
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "en-IN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => setListening(true);
      recognition.onresult = (event) => {
        const transcript = event?.results?.[0]?.[0]?.transcript?.trim() || "";
        setListening(false);
        if (transcript) {
          setQuestion(transcript);
          void submitQuestion(transcript);
        }
      };
      recognition.onerror = (event) => {
        setListening(false);
        if (event?.error && event.error !== "aborted") {
          setError(`Voice input unavailable (${event.error}).`);
        }
      };
      recognition.onend = () => setListening(false);
      recognition.start();
    } catch {
      setListening(false);
      setError("Could not start voice recognition.");
    }
  }

  return (
    <section
      aria-labelledby="ask-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="ask-heading" className="text-base font-semibold text-white">
            Ask the Match
          </h2>
          <p className="text-xs text-slate-400">
            Strictly grounded in live database stats (no hallucinated telemetry)
          </p>
        </div>

        <button
          type="button"
          disabled={!speechSynthesisSupported}
          aria-pressed={readAloud}
          title={
            speechSynthesisSupported
              ? "Toggle spoken answers"
              : "Speech synthesis not supported in this browser"
          }
          onClick={() => setReadAloud((prev) => !prev)}
          className={`min-h-[36px] rounded-xl border px-3 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-emerald-400 ${
            readAloud
              ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
              : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          }`}
        >
          {readAloud ? "Read Aloud: On" : "Read Aloud: Off"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Starter match questions">
        {STARTER_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(q)}
            className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-left text-xs font-medium text-slate-200 transition hover:border-emerald-500/60 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleFormSubmit} className="mt-4 space-y-2">
        <label
          htmlFor="ask-question-input"
          className="block text-xs font-medium text-slate-300"
        >
          Ask a question about the current round
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="ask-question-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            disabled={loading}
            placeholder="e.g., Who is the top scorer or what happened in over 1?"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/30 disabled:opacity-50"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!voiceSupported || loading}
              aria-pressed={listening}
              aria-label={listening ? "Stop voice input" : "Ask using voice"}
              title={
                voiceSupported
                  ? "Ask using voice (Web Speech API)"
                  : "Voice input not supported in this browser"
              }
              onClick={handleToggleVoice}
              className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 ${
                listening
                  ? "animate-pulse border-rose-400 bg-rose-500/20 text-rose-200"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500/60 hover:bg-slate-800"
              }`}
            >
              {listening ? "Listening..." : "Mic"}
            </button>

            <button
              type="submit"
              disabled={loading || question.trim().length < 2}
              className="min-h-[44px] flex-1 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
            >
              {loading ? "Checking..." : "Ask"}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200"
        >
          <span>{error}</span>
          {lastFailedQuestionRef.current && (
            <button
              type="button"
              onClick={() => void submitQuestion(lastFailedQuestionRef.current)}
              className="min-h-[36px] rounded-lg border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {loading && (
        <div
          aria-live="polite"
          className="mt-4 animate-pulse rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-400"
        >
          Building grounded stats answer...
        </div>
      )}

      {history.length === 0 && !loading ? (
        <p className="mt-4 rounded-xl border border-slate-800/80 bg-slate-950/50 p-4 text-xs text-slate-400">
          Tap a starter chip, use voice, or ask about runs, wickets, extras,
          overs, or ball speed to test the grounding guardrail.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {history.map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs"
            >
              <p className="font-semibold text-emerald-300">Q: {item.question}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-100">
                {item.answer}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <SourceBadge source={item.source} answerable={item.answerable} />
                <span>As of ball #{item.asOfSeq}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
