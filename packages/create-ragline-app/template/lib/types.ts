/** Types shared by the API routes and the page. */

/** A source as the page shows it: never the embedding or internal ids. */
export interface Source {
  /** The number the answer cites, as in [1]. */
  n: number;
  docId: string;
  title: string;
  page?: number;
  /** The row of a CSV file, as a spreadsheet numbers it. */
  row?: number;
  text: string;
  /** Found by the keyword search (an exact word, code or name). */
  keywordMatch?: boolean;
}

export interface DocumentInfo {
  docId: string;
  chunks: number;
}

export interface Status {
  ready: boolean;
  /** Why the app can't answer yet, e.g. missing keys or a database error. */
  error?: string;
  missing: string[];
  setup: { model: string; store: string };
  hybrid: boolean;
  rerank: boolean;
  readOnly: boolean;
  /** Without login: an admin password protects upload and delete. */
  admin: boolean;
  /** Whether this visitor may add and delete documents. */
  canManage: boolean;
  /** An admin password would let this visitor add and delete documents. */
  locked: boolean;
}

/** One line of the /api/chat stream (newline-delimited JSON). */
export type ChatEvent =
  | { type: "sources"; sources: Source[] }
  | { type: "token"; text: string }
  | { type: "done" }
  | { type: "error"; error: string };

export interface UploadResult {
  name: string;
  ok: boolean;
  chunks?: number;
  error?: string;
}
