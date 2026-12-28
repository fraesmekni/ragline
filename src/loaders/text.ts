import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import type { Loader, LoadedDoc } from "../types";

export interface TextLoaderOptions {
  /**
   * File extensions to load. Everything else is skipped.
   * @default [".txt", ".md", ".markdown"]
   */
  extensions?: string[];
  /**
   * Maximum size of one file, in bytes. Larger files in a folder are skipped;
   * a single larger file passed directly is an error.
   * @default 5_000_000 // 5 MB
   */
  maxFileBytes?: number;
  /**
   * Maximum number of files loaded from one folder. More is an error, so an
   * accidental `ingest("/")` stops early instead of reading the whole disk.
   * @default 1000
   */
  maxFiles?: number;
}

/** Folders that never hold user documents. Hidden folders are skipped too. */
const SKIPPED_DIRS = new Set(["node_modules"]);

/**
 * A stable id for a file: its path relative to the working directory, with
 * forward slashes, e.g. "docs/guides/setup.md". Unique within a project, and
 * the same on every run, so re-ingesting replaces the file instead of
 * duplicating it.
 */
function toDocId(file: string): string {
  return relative(process.cwd(), resolve(file)).split(sep).join("/");
}

/**
 * Loads plain-text and Markdown files from a file or a folder, subfolders
 * included. Symbolic links are not followed.
 */
export function createTextLoader(opts: TextLoaderOptions = {}): Loader {
  const extensions = new Set(
    (opts.extensions ?? [".txt", ".md", ".markdown"]).map((e) => e.toLowerCase()),
  );
  const maxFileBytes = opts.maxFileBytes ?? 5_000_000;
  const maxFiles = opts.maxFiles ?? 1000;

  async function readDoc(file: string): Promise<LoadedDoc> {
    const docId = toDocId(file);
    const text = await readFile(file, "utf8");
    return { docId, text, metadata: { source: docId } };
  }

  async function walk(dir: string, found: string[]): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name)) continue;
        await walk(full, found);
      } else if (entry.isFile()) {
        if (!extensions.has(extname(entry.name).toLowerCase())) continue;
        if ((await stat(full)).size > maxFileBytes) continue;
        found.push(full);
        if (found.length > maxFiles) {
          throw new Error(
            `Too many files (more than ${maxFiles}) under "${dir}". ` +
              `Ingest a narrower folder or raise maxFiles.`,
          );
        }
      }
      // Anything else (symbolic links, sockets...) is skipped on purpose.
    }
  }

  return {
    async load(path: string): Promise<LoadedDoc[]> {
      const info = await stat(path);

      if (info.isDirectory()) {
        const files: string[] = [];
        await walk(path, files);
        const docs: LoadedDoc[] = [];
        for (const file of files) docs.push(await readDoc(file));
        return docs;
      }

      if (!extensions.has(extname(path).toLowerCase())) {
        throw new Error(
          `Unsupported file type "${extname(path) || "(none)"}" for "${path}". ` +
            `Supported: ${[...extensions].join(", ")}.`,
        );
      }
      if (info.size > maxFileBytes) {
        throw new Error(`File too large (over ${maxFileBytes} bytes): "${path}".`);
      }
      return [await readDoc(path)];
    },
  };
}
