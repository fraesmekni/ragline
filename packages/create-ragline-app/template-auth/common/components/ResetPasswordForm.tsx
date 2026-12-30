"use client";

import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Icon } from "./icons";

/** Choose a new password, from the link in the "reset your password" email. */
export function ResetPasswordForm({ token }: { token?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  // Enabled once the page's code has loaded, so the browser never sends the form itself.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!token) return;
    const form = new FormData(e.currentTarget);
    const newPassword = String(form.get("password") ?? "");
    if (newPassword !== String(form.get("confirm") ?? "")) {
      setError("The two passwords are different.");
      return;
    }
    setBusy(true);
    setError(undefined);
    const { error } = await authClient.resetPassword({ newPassword, token });
    setBusy(false);
    if (error) setError(error.message ?? "That didn't work. Ask for a new link.");
    else setDone(true);
  };

  return (
    <main className="login">
      <div className="login-card">
        <div className="logo big" aria-hidden="true">
          <Icon name="logo" />
        </div>
        <h1>{done ? "Password changed" : "Choose a new password"}</h1>
        {done ? (
          <p className="login-sub">
            You're signed out everywhere. Sign in with your new password.
          </p>
        ) : !token ? (
          <p className="login-sub">
            This link has expired or was already used. Ask for a new one from the sign-in
            page.
          </p>
        ) : (
          <>
            <p className="login-sub">
              At least 8 characters. Pick one you don't use anywhere else.
            </p>
            <form className="login-form" method="post" onSubmit={(e) => void submit(e)}>
              <label>
                <span>New password</span>
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                  placeholder="At least 8 characters"
                />
              </label>
              <label>
                <span>New password, again</span>
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                />
              </label>
              {error ? (
                <p className="login-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
                {busy ? <Icon name="loader" className="icon spin" /> : null}
                Save the new password
              </button>
            </form>
          </>
        )}
        <p className="login-switch">
          <a href="/login">Back to sign in</a>
        </p>
      </div>
    </main>
  );
}
