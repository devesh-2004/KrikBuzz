import { useState } from "react";
import { loginUser, setToken, signupUser } from "../lib/api.js";

export default function AuthPanel({ onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const isSignup = mode === "signup";

  function switchMode(nextMode) {
    setMode(nextMode);
    setFieldErrors({});
    setFormError("");
  }

  function validateClient() {
    const errors = {};
    if (isSignup && !name.trim()) {
      errors.name = "Name is required.";
    }
    if (!email.trim() || !email.includes("@")) {
      errors.email = "Enter a valid email address.";
    }
    if (isSignup && password.length < 6) {
      errors.password = "Password must be at least 6 characters.";
    } else if (!isSignup && !password) {
      errors.password = "Password is required.";
    }
    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError("");

    const clientErrors = validateClient();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const data = isSignup
        ? await signupUser({
            name: name.trim(),
            email: email.trim(),
            password,
          })
        : await loginUser({
            email: email.trim(),
            password,
          });

      setToken(data.token);
      onAuthenticated(data.user);
      setPassword("");
    } catch (err) {
      if (Array.isArray(err.details) && err.details.length > 0) {
        const nextFieldErrors = {};
        for (const issue of err.details) {
          if (issue.path && !nextFieldErrors[issue.path]) {
            nextFieldErrors[issue.path] = issue.message;
          }
        }
        setFieldErrors(nextFieldErrors);
      }
      setFormError(err.message || "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="auth-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-xl shadow-black/30 sm:p-6"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h2 id="auth-heading" className="text-lg font-semibold text-white">
            {isSignup ? "Create Fan Account" : "Sign In"}
          </h2>
          <p className="mt-0.5 text-sm text-slate-400">
            {isSignup
              ? "New accounts always join with the fan role."
              : "Sign in with your fan or seeded admin credentials."}
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Authentication mode"
        className="mb-5 grid grid-cols-2 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800"
      >
        <button
          type="button"
          role="tab"
          aria-selected={!isSignup}
          onClick={() => switchMode("login")}
          className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
            !isSignup
              ? "bg-emerald-500 text-slate-950 shadow-sm"
              : "text-slate-300 hover:text-white"
          }`}
        >
          Log In
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isSignup}
          onClick={() => switchMode("signup")}
          className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
            isSignup
              ? "bg-emerald-500 text-slate-950 shadow-sm"
              : "text-slate-300 hover:text-white"
          }`}
        >
          Sign Up
        </button>
      </div>

      {formError && (
        <div
          role="alert"
          aria-live="polite"
          className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200"
        >
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {isSignup && (
          <div>
            <label
              htmlFor="auth-name"
              className="mb-1.5 block text-sm font-medium text-slate-200"
            >
              Display Name
            </label>
            <input
              id="auth-name"
              name="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? "auth-name-error" : undefined}
              placeholder="Virat Fan"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/25"
            />
            {fieldErrors.name && (
              <p
                id="auth-name-error"
                className="mt-1 text-xs text-rose-400"
              >
                {fieldErrors.name}
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="auth-email"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            Email
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
            placeholder="fan@example.com"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/25"
          />
          {fieldErrors.email && (
            <p
              id="auth-email-error"
              className="mt-1 text-xs text-rose-400"
            >
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="auth-password"
            className="mb-1.5 block text-sm font-medium text-slate-200"
          >
            Password
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password ? "auth-password-error" : undefined
            }
            placeholder={isSignup ? "At least 6 characters" : "Enter password"}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/25"
          />
          {fieldErrors.password && (
            <p
              id="auth-password-error"
              className="mt-1 text-xs text-rose-400"
            >
              {fieldErrors.password}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:ring-offset-2 focus:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting
            ? isSignup
              ? "Creating account..."
              : "Signing in..."
            : isSignup
              ? "Create Fan Account"
              : "Sign In"}
        </button>
      </form>
    </section>
  );
}
