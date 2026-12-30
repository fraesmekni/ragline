# Multi-tenant apps

When one app serves many customers or users, each one should only see their own documents. Set `tenantId`, and every ingest, search, list and delete is scoped to that tenant:

```ts
const rag = createRAG({ embedder, store, llm, tenantId: user.orgId });

await rag.ingest({ bytes, filename }); // stored for this tenant only
await rag.query("What's our refund policy?"); // searches this tenant only
```

## The guarantees

- **Enforced in the store.** Every read, write and delete in the built-in stores carries the tenant, so there is no code path that skips it.
- **No tenant is not "all tenants".** Leaving `tenantId` out uses a separate tenant named `"default"`. It never bypasses the check.
- **Filters can't cross tenants.** [Metadata filters](/guide/querying#filter-by-metadata) only match fields inside `metadata`, never the tenant.
- **The cache is per tenant.** The embedding cache only reuses vectors from the same tenant.

## One pipeline per tenant

A pipeline is cheap: it holds no connection of its own. Share the store and the models, and create one pipeline per tenant:

```ts
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { postgresStore } from "@faresmekni/ragline/postgres";

const store = postgresStore({ connectionString: process.env.DATABASE_URL });
const embedder = openAI.embedder("text-embedding-3-small");
const llm = openAI.chat("gpt-4o-mini");

export function ragFor(tenantId: string) {
  return createRAG({ embedder, store, llm, tenantId, hybrid: true });
}
```

```ts
// in a route handler, after checking the session
const rag = ragFor(session.user.id);
const answer = await rag.query(question);
```

::: tip Rate limits are per pipeline
`limits.maxQueriesPerMinute` counts the queries of one pipeline. Keep a pipeline per tenant (for example in a `Map`) for a per-tenant limit. Creating a new one on every request starts a new count each time.
:::

## Take the tenant from the session

The tenant must come from something the user can't change, such as their session or their API key, never from the request body or a query parameter. The app generator does this for you: with `--auth`, each user's id is their tenant. See [Login and accounts](/app/login).
