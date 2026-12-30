import { after } from "next/server";
import { brand } from "./brand";

const env = process.env;

/**
 * Emails are sent once RESEND_API_KEY, EMAIL_FROM and BETTER_AUTH_URL are set.
 * Then new accounts must confirm their email, and "Forgot password?" works.
 * BETTER_AUTH_URL is required so links in emails always point to your site,
 * whatever Host header a request carries.
 */
export const emailEnabled = Boolean(
  env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim() && env.BETTER_AUTH_URL?.trim(),
);

/** The app's public address, for links in emails. */
export const siteUrl = (env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");

/**
 * Sends an email with Resend (https://resend.com), after the response is sent,
 * so the response time doesn't reveal whether an account exists.
 * To use another provider, change this function only.
 */
export function sendEmail(message: { to: string; subject: string; text: string }): void {
  after(async () => {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: env.EMAIL_FROM, ...message }),
    });
    if (!res.ok) {
      console.error(`Email to ${message.to} failed: ${res.status} ${await res.text()}`);
    }
  });
}

/** Plain-text emails: they work in every inbox. */
export const emails = {
  verify: (url: string) => ({
    subject: `Confirm your email for ${brand.name}`,
    text: `Confirm your email to finish creating your ${brand.name} account:\n\n${url}\n\nIf you didn't create an account, ignore this email.`,
  }),
  reset: (url: string) => ({
    subject: `Reset your ${brand.name} password`,
    text: `Choose a new password for your ${brand.name} account:\n\n${url}\n\nThe link works for one hour. If you didn't ask for it, ignore this email: your password stays the same.`,
  }),
  existing: () => ({
    subject: `Someone tried to create a ${brand.name} account with your email`,
    text: `Someone, maybe you, tried to create an account with this email, but you already have one.\n\nSign in at ${siteUrl}/login. Forgot your password? Choose "Forgot password?" there.\n\nIf it wasn't you, you can ignore this email: nothing changed.`,
  }),
};
