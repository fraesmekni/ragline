"use client";

import { type FormEvent, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { brand } from "@/lib/brand";
import { Icon } from "./icons";

type Mode = "signIn" | "signUp";

const PROVIDERS = { google: "Google", github: "GitHub" } as const;

/** Sign in or create an account, with email and password or Google and GitHub. */
export function LoginForm({
  providers,
}: {
  providers: Record<keyof typeof PROVIDERS, boolean>;
}) {
  const [mode, setMode] = useState<Mode>("signIn");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();
    setBusy(true);
    setError(undefined);
    const { error } =
      mode === "signUp"
        ? await authClient.signUp.email({
            email,
            password,
            name: name || email.split("@")[0],
          })
        : await authClient.signIn.email({ email, password });
    if (error) {
      setError(error.message ?? "That didn't work. Try again.");
      setBusy(false);
      return;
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

  return (
    <main className="login">
      <div className="login-card">
        <div className="logo big" aria-hidden="true">
          <Icon name="logo" />
        </div>
        <h1>
          {signUp ? `Create your ${brand.name} account` : `Sign in to ${brand.name}`}
        </h1>
        <p className="login-sub">
          {signUp
            ? "Your documents and chats stay private to your account."
            : "Welcome back. Your documents and chats are waiting."}
        </p>

        {enabled.length > 0 ? (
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

        <form className="login-form" onSubmit={(e) => void submit(e)}>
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
          <label>
            <span>Password</span>
            <input
              name="password"
              type="password"
              autoComplete={signUp ? "new-password" : "current-password"}
              minLength={8}
              required
              placeholder={signUp ? "At least 8 characters" : ""}
            />
          </label>
          {error ? (
            <p className="login-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <Icon name="loader" className="icon spin" /> : null}
            {signUp ? "Create account" : "Sign in"}
          </button>
        </form>

        <p className="login-switch">
          {signUp ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(signUp ? "signIn" : "signUp");
              setError(undefined);
            }}
          >
            {signUp ? "Sign in" : "Create an account"}
          </button>
        </p>
      </div>
    </main>
  );
}
