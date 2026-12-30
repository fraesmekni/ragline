import {
  checkSize,
  describeError,
  errorResponse,
  ragFor,
  readOnly,
  UserError,
} from "@/lib/server";
import type { UploadResult } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED = [
  ".pdf",
  ".docx",
  ".html",
  ".htm",
  ".csv",
  ".tsv",
  ".md",
  ".markdown",
  ".txt",
];
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 10;

/** A safe document name: the file name only, no folders or odd characters. */
function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  return base
    .replace(/[^\p{L}\p{N}._ ()-]/gu, "_")
    .slice(0, 120)
    .trim();
}

function denyIfReadOnly(): void {
  if (readOnly) throw new UserError("This demo is read-only.", 403);
}

/** Lists the documents in the knowledge base. */
export async function GET(): Promise<Response> {
  try {
    const rag = await ragFor();
    return Response.json({ documents: await rag.listDocuments() });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Adds uploaded files. Uploading a file with the same name again replaces it. */
export async function POST(request: Request): Promise<Response> {
  try {
    denyIfReadOnly();
    // Signed in first (with login), then the size, then read the files.
    const rag = await ragFor();
    checkSize(request, MAX_FILES * MAX_BYTES + 1024 * 1024);
    const form = await request.formData().catch(() => {
      throw new UserError("Send the files as multipart form data.");
    });
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new UserError("Choose at least one file.");
    if (files.length > MAX_FILES)
      throw new UserError(`Upload at most ${MAX_FILES} files at once.`);

    const results: UploadResult[] = [];
    for (const file of files) {
      const name = cleanName(file.name);
      const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
      if (!name || !ALLOWED.includes(ext)) {
        results.push({
          name: file.name,
          ok: false,
          error: "Use PDF, Markdown or text files.",
        });
      } else if (file.size > MAX_BYTES) {
        results.push({ name, ok: false, error: "Files must be under 20 MB." });
      } else {
        try {
          const done = await rag.ingest({
            bytes: await file.arrayBuffer(),
            filename: name,
            docId: `uploads/${name}`,
          });
          results.push({ name, ok: true, chunks: done.chunks });
        } catch (err) {
          results.push({ name, ok: false, error: describeError(err).message });
        }
      }
    }
    return Response.json({ results });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Removes a document and all its chunks: DELETE /api/documents?docId=... */
export async function DELETE(request: Request): Promise<Response> {
  try {
    denyIfReadOnly();
    const docId = new URL(request.url).searchParams.get("docId");
    if (!docId) throw new UserError("Which document? Pass ?docId=.");
    const rag = await ragFor();
    await rag.deleteDocument(docId);
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
