# Managing documents

```ts
await rag.listDocuments(); // [{ docId: "docs/shipping.md", chunks: 3 }, ...]
await rag.deleteDocument("products/TNT-ALP2"); // e.g. a discontinued product
```

`listDocuments()` returns the stored documents sorted by `docId`, with the number of passages each one has. `deleteDocument()` removes a document and all its passages, and does nothing if it isn't stored.

## Document ids

Every document has a `docId`. It decides what "the same document" means:

| Source           | `docId`                                     |
| ---------------- | ------------------------------------------- |
| A file on disk   | its path, e.g. `docs/handbook.pdf`          |
| A file in memory | `filename`, unless you pass `docId`         |
| Raw text         | the `docId` you pass, or a hash of the text |

Pick stable ids for content that changes, such as `product:${sku}` or `page:${slug}`, so ingesting it again replaces the old version.

## Updating a document

Ingest it again with the same `docId`. The old passages are replaced, and unchanged passages reuse their cached embedding, so an edit costs only the new text.

## Keeping a store in sync

To mirror a folder or a table, delete what is gone and re-ingest the rest:

```ts
const current = new Set(products.map((p) => `product:${p.sku}`));

for (const { docId } of await rag.listDocuments()) {
  if (!current.has(docId)) await rag.deleteDocument(docId);
}
await rag.ingest(
  products.map((p) => ({ docId: `product:${p.sku}`, text: p.description })),
);
```

Everything here is scoped to the pipeline's tenant: one tenant can't list or delete another tenant's documents. See [Multi-tenant apps](/guide/multi-tenant).
