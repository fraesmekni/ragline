# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-28

First public release.

### Added

- `createRAG()` with `ingest()` and `query()`, including streaming answers with sources.
- OpenAI embedder and chat model (`@faresmekni/ragline/openai`), with retries, timeouts and
  `Retry-After` support.
- MongoDB Atlas Vector Search store (`@faresmekni/ragline/mongodb`) that creates its collection and
  vector index automatically.
- In-memory store (`@faresmekni/ragline/memory`) for tests and prototypes.
- File loader for `.txt`, `.md` (front matter, titles) and `.pdf` (page-level citations,
  via the optional `unpdf` peer dependency).
- Ingesting raw text and arrays of records, e.g. rows from an existing collection.
- Multi-tenant isolation with `tenantId` on every store call.
- Cost and abuse guards: query rate limit, input size limits, per-ingest chunk and token
  budgets, and an embedding cache that skips unchanged chunks on re-ingest.
- Prompt-injection hardening: retrieved text is quoted inside escaped `<source>` tags.
- Secret redaction in all error messages.
- Example apps: `chat-basic` and `chat-with-mongodb`.

[0.1.0]: https://github.com/fraesmekni/ragline/releases/tag/v0.1.0
