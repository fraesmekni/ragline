/** Machine-readable reasons a Ragline call can fail. */
export type RaglineErrorCode =
  /** A configured limit was hit (question too long, ingest too large...). */
  | "LIMIT_EXCEEDED"
  /** Too many calls in a short time, from this app or the provider. */
  | "RATE_LIMITED"
  /** The embedding or LLM provider failed after all retries. */
  | "PROVIDER_ERROR";

/** An error with a stable `code`, so apps can react without parsing messages. */
export class RaglineError extends Error {
  override name = "RaglineError";
  readonly code: RaglineErrorCode;
  /** HTTP status from the provider, when there is one. */
  readonly status?: number;

  constructor(
    code: RaglineErrorCode,
    message: string,
    opts: { status?: number; cause?: unknown } = {},
  ) {
    super(redactSecrets(message), opts.cause === undefined ? {} : { cause: opts.cause });
    this.code = code;
    this.status = opts.status;
  }
}

const SECRET_PATTERNS: [RegExp, string][] = [
  // API keys: OpenAI (sk-..., sk-proj-...) and similar prefixed keys.
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "$1-***"],
  // Authorization headers.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 ***"],
  // Credentials inside connection strings: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1***:***@"],
];

/** Masks API keys, bearer tokens and connection-string passwords in a message. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (out, [pattern, mask]) => out.replace(pattern, mask),
    text,
  );
}
