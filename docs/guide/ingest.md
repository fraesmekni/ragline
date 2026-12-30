# Files and text

`rag.ingest()` takes a folder, a file, raw text, a list of records, or a file already in memory. Each one is split into passages, embedded and stored.

```ts
await rag.ingest("./docs"); // a folder, subfolders included
await rag.ingest("./docs/handbook.pdf"); // one file
await rag.ingest({ text: faqText, docId: "faq" }); // raw text
await rag.ingest(
  products.map((p) => ({ docId: `product:${p.sku}`, text: p.description })),
); // many records
await rag.ingest({ bytes: await file.arrayBuffer(), filename: file.name }); // an upload
```

Ingesting the same `docId` (or the same file) again **replaces** it, with no duplicates.

## File types

| Type                          | What you get                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF (`.pdf`)                  | Every passage keeps its page number (`metadata.page`), and the LLM sees it, so answers can cite "handbook.pdf, page 4". Needs `npm install unpdf`.                  |
| Word (`.docx`)                | Headings, lists and tables keep their structure, in any Office language. The title comes from the document properties.                                              |
| HTML (`.html`, `.htm`)        | Saved web pages and exported docs. Scripts, styles, navigation and footers are left out, and only `<main>` is read when there is one.                               |
| CSV (`.csv`, `.tsv`)          | One section per row, as `Column: value` lines, so every passage says what its values are. Answers can cite the row (`metadata.row`). `,` `;` and tabs are detected. |
| Markdown (`.md`, `.markdown`) | Front matter (`title:`, `tags:`) becomes metadata.                                                                                                                  |
| Text (`.txt`)                 | As is.                                                                                                                                                              |

Word, HTML and CSV need no extra package. Files from older software, such as Excel CSV exports in Windows-1252, are read correctly. Hidden folders and `node_modules` are skipped.

## Files that can't be used

They are reported, not silently dropped: scanned PDFs with no text layer, old binary `.doc` files renamed to `.docx`, broken files, and files over 20 MB.

```ts
const result = await rag.ingest("./docs");
// {
//   documents: 42,
//   chunks: 380,
//   embedded: 380,
//   reused: 0,
//   skipped: [{ docId: "docs/scan.pdf", reason: "no extractable text (scanned PDF? OCR is not supported)" }]
// }
```

## Raw text

Not everything lives in files. Pass text directly, with a `docId` so you can update or delete it later, and any `metadata` you want back with the sources:

```ts
await rag.ingest({
  text: faqText,
  docId: "faq",
  metadata: { url: "https://example.com/faq", category: "support" },
});
```

Metadata is stored with every passage of the document. You can [filter on it](/guide/querying#filter-by-metadata) and show it next to citations.

## Records from a database

A list of texts is embedded in batches, which is much faster than one call per record. See [Chat with database records](/recipes/records).

## Uploads and other files in memory

Files that are not on disk, such as uploads, S3 objects or email attachments, are ingested from memory. The extension of `filename` picks the parser, and PDFs keep their page numbers:

```ts
// in a route handler that receives a form upload
const file = form.get("file") as File;
await rag.ingest({ bytes: await file.arrayBuffer(), filename: file.name });
```

The `docId` defaults to the file name, so uploading a file with the same name replaces the old version.

## Re-ingesting is cheap

Embeddings are cached in the store. Unchanged passages reuse their stored vector, even after a restart, so only new or edited text is paid for:

```ts
await rag.ingest("./docs"); // { chunks: 380, embedded: 380, reused: 0, ... }
await rag.ingest("./docs"); // { chunks: 380, embedded: 0, reused: 380, ... }
```

## Chunk size

Passages are about 1,000 characters, with 150 characters of overlap. Smaller passages give more precise sources; larger ones give the LLM more context per source:

```ts
import { createRAG, createChunker } from "@faresmekni/ragline";

const rag = createRAG({
  embedder,
  store,
  llm,
  chunker: createChunker({ size: 600, overlap: 100 }),
});
```

Use [evaluations](/guide/evaluations) to compare sizes on your own data.

## Another file format

Add a parser for its extension. It receives the file's bytes and returns text:

```ts
import { createRAG, createFileLoader } from "@faresmekni/ragline";

const rag = createRAG({
  embedder,
  store,
  llm,
  loader: createFileLoader({
    parsers: {
      ".rtf": async (bytes) => ({ text: rtfToText(new TextDecoder().decode(bytes)) }),
    },
  }),
});
```

## Ingesting on a small machine

Embedding runs in batches of 96 texts, 4 requests at a time. With local models on a laptop, lighter settings keep the machine responsive:

```ts
const rag = createRAG({ embedder, store, llm, embedBatchSize: 8, embedConcurrency: 1 });
```
