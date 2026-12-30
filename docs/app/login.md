# Login and accounts

Add `--auth` to give every user an account, their own documents and a chat history saved in your database:

```bash
npx create-ragline-app my-app --store postgres --auth
```

Login needs a database: PostgreSQL or MongoDB. It uses [Better Auth](https://www.better-auth.com), and the tables (or collections) for accounts and chats are created at the first start.

## What users get

- **Email and password** sign-up and sign-in (8 characters or more).
- **Google and GitHub buttons**, once you add their keys.
- **Private documents.** Each account has its own knowledge base: nobody else sees it, searches it or can delete from it.
- **Chat history in your database**, so it follows them to any device. The app shows the last 50 chats, with up to 100 messages each.

Under the hood, each user's id is their Ragline [`tenantId`](/guide/multi-tenant), taken from the session on the server.

## Sign in with Google or GitHub

The buttons appear on the sign-in page once both keys of a provider are in `.env.local`:

- **Google:** in [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth client (Web application) with the redirect URI `http://localhost:3000/api/auth/callback/google`. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- **GitHub:** in [GitHub > Settings > Developer settings > OAuth Apps](https://github.com/settings/developers), create an app with the callback URL `http://localhost:3000/api/auth/callback/github`. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

Once deployed, add the same URLs with your site's address, and set `BETTER_AUTH_URL` to that address.

## Emails

Without emails, anyone can create an account with any address, and a forgotten password can't be reset. With [Resend](https://resend.com) (free for 3,000 emails a month), set in `.env.local`:

```bash
RESEND_API_KEY=re_...
EMAIL_FROM=Your App <hello@your-domain.com>   # a domain you verified in Resend
BETTER_AUTH_URL=http://localhost:3000         # your site's address once deployed
```

Then:

- a new account works once its email is confirmed, from a link sent to it;
- **Forgot password?** appears on the sign-in page. Changing the password signs the account out everywhere;
- signing up with an email that already has an account answers like a new sign-up, so nobody can find out who has an account. The owner gets an email instead.

To use another email provider, change `sendEmail` in `lib/email.ts`.

## Choose who can sign up

Anyone can create an account, and every question costs API credits. Set `ALLOWED_EMAILS` to a comma-separated list of exact addresses or domains:

```bash
ALLOWED_EMAILS=ada@example.com,@your-company.com
```

A domain admits Google and GitHub sign-ins, whose emails are verified, and email-and-password sign-ups once emails are on.

## Protection against password guessing

- 3 sign-in tries per 10 seconds per IP address.
- 10 wrong passwords lock an email for 15 minutes.
- Browsers where the user signed in before count apart, so a stranger's guesses can't lock users out of their own devices.

On Vercel and most hosts this works as is. On your own server behind a proxy (nginx, Caddy...), make the proxy set `X-Forwarded-For` to the visitor's address, replacing any value the visitor sent, or the per-IP limit can be bypassed.

## Sessions and secrets

- Sessions last 7 days, in an HttpOnly, Secure cookie.
- `BETTER_AUTH_SECRET` is generated for you in `.env.local`. Keep it secret: changing it signs everyone out.
- Sign-up and sign-in only accept requests from your own site's address.

## The files login adds

| File                                             | What it does                                                    |
| ------------------------------------------------ | --------------------------------------------------------------- |
| `lib/auth.ts`, `lib/auth-options.ts`             | Better Auth: email and password, Google, GitHub, emails, limits |
| `lib/user.ts`                                    | Who is signed in                                                |
| `lib/email.ts`                                   | Sends the confirmation and reset emails                         |
| `lib/chats.ts`, `app/api/chats/`                 | Each user's chats, saved in your database                       |
| `app/login/page.tsx`, `components/LoginForm.tsx` | The sign-in page                                                |
| `app/reset-password/page.tsx`                    | The "choose a new password" page                                |
