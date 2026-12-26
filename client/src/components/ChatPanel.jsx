import { useEffect, useState } from "react";
import { postChatMessage } from "../lib/api.js";

export default function ChatPanel({
  matchId = "demo",
  user,
  messages,
  onMessagePosted,
  onOpenAuth,
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [retryCountdown, setRetryCountdown] = useState(0);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = setTimeout(() => {
      setRetryCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [retryCountdown]);

  async function handleSubmit(event) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !user) return;

    setError("");
    setSending(true);

    try {
      const data = await postChatMessage(matchId, { text: trimmed });
      onMessagePosted?.(data.message);
      setText("");
    } catch (err) {
      if (err.status === 429) {
        const waitSec = err.retryAfterSec || 5;
        setRetryCountdown(waitSec);
        setError(
          `Rate limit reached (max 5 msgs / 10s). Try again in ${waitSec}s.`
        );
      } else if (err.status === 422) {
        setError(
          err.reason
            ? `Blocked by moderation: ${err.reason}`
            : err.message || "Message blocked by moderation."
        );
      } else {
        setError(err.message || "Failed to send message.");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      aria-labelledby="chat-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="chat-heading" className="text-base font-semibold text-white">
            Live Fan Chat
          </h2>
          <p className="text-xs text-slate-400">
            5 messages / 10s limit · AI moderated
          </p>
        </div>
        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
          {messages.length} msgs
        </span>
      </div>

      <div className="mt-4 max-h-72 space-y-2 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/65 p-3">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-400">
            No chat messages yet. Say hello!
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="break-words text-xs leading-relaxed">
              <span className="font-semibold text-emerald-300">
                {msg.userName}:{" "}
              </span>
              <span className="text-slate-200">{msg.text}</span>
            </div>
          ))
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {retryCountdown > 0
            ? `Rate limit reached (max 5 msgs / 10s). Try again in ${retryCountdown}s.`
            : error}
        </div>
      )}

      {!user ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-300">
          <span>Sign in to join the live chat.</span>
          {onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[44px] rounded-xl bg-emerald-500 px-3.5 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Sign In
            </button>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={sending}
            maxLength={500}
            placeholder="Send live cricket banter..."
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/25 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !text.trim() || retryCountdown > 0}
            className="min-h-[44px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending
              ? "Sending..."
              : retryCountdown > 0
                ? `${retryCountdown}s`
                : "Send"}
          </button>
        </form>
      )}
    </section>
  );
}
