import { readFile, readdir, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { Loader, LoadedDoc } from "../types";

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown"]);

/** Max bytes read from a single file. A guard against accidental huge files. */
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Loads plain-text and Markdown files from a single file or a directory.
 * PDF and other formats arrive in a later milestone.
 */
export function createTextLoader(): Loader {
  return {
    async load(source: string): Promise<LoadedDoc[]> {
      const info = await stat(source);

      if (info.isDirectory()) {
        const entries = await readdir(source);
        const docs: LoadedDoc[] = [];
        for (const name of entries) {
          if (!TEXT_EXTENSIONS.has(extname(name).toLowerCase())) continue;
          const full = join(source, name);
          const fileInfo = await stat(full);
          if (!fileInfo.isFile() || fileInfo.size > MAX_FILE_BYTES) continue;
          const text = await readFile(full, "utf8");
          docs.push({ docId: name, text, metadata: { source: full } });
        }
        return docs;
      }

      if (info.size > MAX_FILE_BYTES) {
        throw new Error(`File too large (> ${MAX_FILE_BYTES} bytes): ${source}`);
      }
      const text = await readFile(source, "utf8");
      return [{ docId: basename(source), text, metadata: { source } }];
    },
  };
}
