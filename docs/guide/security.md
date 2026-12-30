# Security

## What Ragline does for you

- **Retrieved documents are untrusted data.** They are never put in the system prompt, and they are fenced so they can't break out of their block. The model is told to ignore instructions inside them.
- **Tenant isolation is enforced inside the store.** Every read, write and delete is scoped, and there is no way to call the store without a tenant. See [Multi-tenant apps](/guide/multi-tenant).
- **Secrets stay secret.** API keys come from the environment or your config. They are never logged, and keys, tokens and connection-string passwords are masked in every error message.
- **Ingest input is validated.** File types are allow-listed, file size and count are capped, symbolic links are not followed, and metadata keys that MongoDB would read as operators are rejected.
- **Costs are capped.** Every pipeline has [rate and size limits](/guide/limits) by default.
- **A small supply chain.** No runtime dependencies, no `eval`, no dynamic `require`, dependencies pinned, `pnpm audit` and Dependabot in CI.

## What your app should do

- **Check who is asking.** Put your chat and upload routes behind your login, and take the `tenantId` from the session, never from the request.
- **Limit uploads.** Check the request size before reading the body, and allow only the file types you need.
- **Show sources.** A model can still be wrong. Showing the passages next to each answer lets users check it.
- **Don't send internals to the browser.** Send the passage text, title and page, not embeddings or internal ids.
- **Keep database access tight.** Use a database user that can only reach the Ragline table or collection. With `autoCreate: false` (Postgres) or `autoCreateIndex: false` (MongoDB), the app's user doesn't need to create tables or indexes.

The app generator does all of this. Its login adds per-user documents, email confirmation and protection against password guessing. See [create-ragline-app](/app/).

## Reporting a vulnerability

Please report security issues privately, as described in [SECURITY.md](https://github.com/fraesmekni/ragline/blob/main/SECURITY.md), not in a public issue.
