import { useEffect, useState } from "react";
import { checkAdminAccess } from "../lib/api.js";
import AuthPanel from "./AuthPanel.jsx";

export default function AuthModal({
  isOpen,
  onClose,
  user,
  onAuthenticated,
  onLogout,
}) {
  const [rbacResult, setRbacResult] = useState(null);
  const [rbacLoading, setRbacLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function handleAdminCheck() {
    setRbacLoading(true);
    setRbacResult(null);
    try {
      const data = await checkAdminAccess();
      setRbacResult({
        allowed: true,
        status: 200,
        message: data.message || "Admin access granted",
      });
    } catch (err) {
      setRbacResult({
        allowed: false,
        status: err.status || 403,
        message: err.message || "Access denied",
      });
    } finally {
      setRbacLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow-2xl shadow-black/60 sm:p-5"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="auth-modal-title" className="text-sm font-semibold text-slate-200">
            {user ? "Account & Session" : "Fan & Admin Sign In"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-sm font-bold text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            ✕
          </button>
        </div>

        {user ? (
          <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-white">{user.name}</p>
                <p className="text-xs text-slate-400">{user.email}</p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                  user.role === "admin"
                    ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40"
                    : "bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/40"
                }`}
              >
                Role: {user.role}
              </span>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleAdminCheck}
                disabled={rbacLoading}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-60"
              >
                {rbacLoading ? "Testing..." : "Verify Admin RBAC"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setRbacResult(null);
                  onLogout();
                  onClose();
                }}
                className="min-h-[44px] rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400"
              >
                Log Out
              </button>
            </div>

            {rbacResult && (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-xl border px-3 py-2 text-xs ${
                  rbacResult.allowed
                    ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
                    : "border-amber-500/40 bg-amber-950/60 text-amber-200"
                }`}
              >
                <span className="font-semibold">HTTP {rbacResult.status}:</span>{" "}
                {rbacResult.message}
              </div>
            )}
          </div>
        ) : (
          <AuthPanel
            onAuthenticated={(authedUser) => {
              onAuthenticated(authedUser);
              onClose();
            }}
          />
        )}
      </div>
    </div>
  );
}
