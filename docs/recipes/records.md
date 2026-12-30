# Chat with database records

Your data doesn't have to be files. Products, help articles, tickets or any table can become searchable knowledge. Pass a list of texts to `ingest()`: they are embedded in batches, and each record keeps an id and metadata.

## From PostgreSQL

The store can share your app's connection pool:

```ts
import pg from "pg";
import { createRAG } from "@faresmekni/ragline";
import { openAI } from "@faresmekni/ragline/openai";
import { postgresStore } from "@faresmekni/ragline/postgres";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const rag = createRAG({
  embedder: openAI.embedder("text-embedding-3-small"),
  store: postgresStore({ pool }),
  llm: openAI.chat("gpt-4o-mini"),
  hybrid: true, // so product codes are found by their exact text
});

const { rows } = await pool.query(
  "select sku, name, description, category, in_stock from products",
);

await rag.ingest(
  rows.map((p) => ({
    docId: `product:${p.sku}`,
    text: `${p.name} (${p.sku})\n\n${p.description}`,
    metadata: { title: p.name, sku: p.sku, category: p.category, inStock: p.in_stock },
  })),
);
```

## From MongoDB

```ts
import { MongoClient } from "mongodb";
import { mongoStore } from "@faresmekni/ragline/mongodb";

const client = new MongoClient(process.env.MONGODB_URI!);

const rag = createRAG({
  embedder,
  llm,
  store: mongoStore({
    client,
    db: "shop",
    collection: "knowledge",
    filterFields: ["category", "inStock"], // the fields you filter on
  }),
});

const products = await client.db("shop").collection("products").find().toArray();
await rag.ingest(
  products.map((p) => ({
    docId: `product:${p.sku}`,
    text: `${p.name} (${p.sku})\n\n${p.description}`,
    metadata: { title: p.name, category: p.category, inStock: p.inStock },
  })),
);
```

## Ask with filters

```ts
const answer = await rag.query("Which tent is best for snow?", {
  filter: { category: "tents", inStock: true },
});
```

## Write the text for the question

The text is what gets searched and what the model reads. Include what users ask about, in words:

- the name and code (`Alpine 2 Tent (TNT-ALP2)`), so both are found;
- the fields that answer questions, as labelled lines: `Price: $289`, `Weight: 2.1 kg`;
- not ids, timestamps or internal flags: put those in `metadata`.

## Keep it in sync

Ingesting the same `docId` replaces the record, and unchanged records reuse their cached embedding, so running the sync again costs only what changed. Delete records that are gone:

```ts
const current = new Set(rows.map((p) => `product:${p.sku}`));
for (const { docId } of await rag.listDocuments()) {
  if (docId.startsWith("product:") && !current.has(docId))
    await rag.deleteDocument(docId);
}
```

Run it from a cron job, or after each change in your admin panel.
