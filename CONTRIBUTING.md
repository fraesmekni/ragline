# Contributing

Thanks for helping. Issues and pull requests are welcome.

## Setup

Requires Node 22+ for development (the library itself runs on Node 20+) and pnpm via
corepack:

```bash
corepack enable
pnpm install
pnpm check   # typecheck, lint, format, tests, build, smoke test
```

`pnpm test:integration` runs against a real MongoDB Atlas cluster. Put `MONGODB_URI` in a
`.env` file at the repo root (it is gitignored).

## Pull requests

- Keep each pull request focused on one change.
- Add or update tests for behavior changes. Coverage must stay above 80%.
- Run `pnpm check` before pushing; CI runs the same checks.
- New providers or stores belong in their own sub-path export (like `@faresmekni/ragline/mongodb`)
  and their SDKs must be optional peer dependencies.
