"use client";

import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { brand } from "@/lib/brand";
import { Icon } from "./icons";

type Mode = "signIn" | "signUp" | "forgot";

const PROVIDERS = { google: "Google", github: "GitHub" } as const;

/** Sign in or create an account, with email and password or Google and GitHub. */
export function LoginForm({
  providers,
}: {
  providers: Record<keyof typeof PROVIDERS | "email", boolean>;
}) {
  const [mode, setMode] = useState<Mode>("signIn");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // A message after an email was sent: confirm your email, reset your password.
  const [notice, setNotice] = useState<string>();
  // The buttons work once the page's code has loaded. Before that, the browser
  // would send the form itself and could put the password in the address bar.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const switchTo = (next: Mode) => {
    setMode(next);
    setError(undefined);
    setNotice(undefined);
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);

    if (mode === "forgot") {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: "/reset-password",
      });
      setBusy(false);
      if (error) setError(error.message ?? "That didn't work. Try again.");
      else
        setNotice(
          `If an account uses ${email}, we sent it a link to choose a new password.`,
        );
      return;
    }

    if (mode === "signUp") {
      const { data, error } = await authClient.signUp.email({
        email,
        password,
        name: name || email.split("@")[0],
        callbackURL: "/",
      });
      if (error) {
        setError(error.message ?? "That didn't work. Try again.");
        setBusy(false);
        return;
      }
      if (!data?.token) {
        // Emails are on: the account works once the email is confirmed.
        setBusy(false);
        setMode("signIn");
        setNotice(`Check your inbox: we sent a link to ${email} to confirm it.`);
        return;
      }
    } else {
      const { error } = await authClient.signIn.email({
        email,
        password,
        callbackURL: "/",
      });
      if (error) {
        setError(
          error.code === "EMAIL_NOT_VERIFIED"
            ? `Confirm your email first: we sent a new link to ${email}.`
            : (error.message ?? "That didn't work. Try again."),
        );
        setBusy(false);
        return;
      }
    }
    // A full page load, so the server sees the new session.
    window.location.assign("/");
  };

  const social = async (provider: keyof typeof PROVIDERS) => {
    setBusy(true);
    setError(undefined);
    const { error } = await authClient.signIn.social({ provider, callbackURL: "/" });
    if (error) {
      setError(error.message ?? "That didn't work. Try again.");
      setBusy(false);
    }
  };

  const enabled = (Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).filter(
    (p) => providers[p],
  );
  const signUp = mode === "signUp";
  const forgot = mode === "forgot";

  return (
    <main className="login">
      <div className="login-card">
        <div className="logo big" aria-hidden="true">
          <Icon name="logo" />
        </div>
        <h1>
          {forgot
            ? "Forgot your password?"
            : signUp
              ? `Create your ${brand.name} account`
              : `Sign in to ${brand.name}`}
        </h1>
        <p className="login-sub">
          {forgot
            ? "Enter your email: we'll send you a link to choose a new one."
            : signUp
              ? "Your documents and chats stay private to your account."
              : "Welcome back. Your documents and chats are waiting."}
        </p>

        {notice ? (
          <p className="login-notice" role="status">
            {notice}
          </p>
        ) : null}

        {enabled.length > 0 && !forgot ? (
          <>
            <div className="login-social">
              {enabled.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="btn btn-outline"
                  disabled={busy}
                  onClick={() => void social(p)}
                >
                  Continue with {PROVIDERS[p]}
                </button>
              ))}
            </div>
            <div className="login-divider">
              <span>or with email</span>
            </div>
          </>
        ) : null}

        <form className="login-form" method="post" onSubmit={(e) => void submit(e)}>
          {signUp ? (
            <label>
              <span>Name</span>
              <input name="name" autoComplete="name" placeholder="Ada Lovelace" />
            </label>
          ) : null}
          <label>
            <span>Email</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
            />
          </label>
          {forgot ? null : (
            <label>
              <span>Password</span>
              <input
                name="password"
                type="password"
                autoComplete={signUp ? "new-password" : "current-password"}
                minLength={signUp ? 8 : undefined}
                maxLength={128}
                required
                placeholder={signUp ? "At least 8 characters" : ""}
              />
            </label>
          )}
          {!signUp && !forgot && providers.email ? (
            <button
              type="button"
              className="login-forgot"
              onClick={() => switchTo("forgot")}
            >
              Forgot password?
            </button>
          ) : null}
          {error ? (
            <p className="login-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
            {busy ? <Icon name="loader" className="icon spin" /> : null}
            {forgot ? "Send the link" : signUp ? "Create account" : "Sign in"}
          </button>
        </form>

        <p className="login-switch">
          {signUp || forgot ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            onClick={() => switchTo(signUp || forgot ? "signIn" : "signUp")}
          >
            {signUp || forgot ? "Sign in" : "Create an account"}
          </button>
        </p>
      </div>
    </main>
  );
}
