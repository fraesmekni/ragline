import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import type { Loader, LoadedDoc, LoadResult, SkippedFile } from "../types";
import { defaultParsers, SkipFileError } from "./parsers";
import type { FileParser } from "./parsers";

export interface FileLoaderOptions {
  /**
   * Parsers by file extension. Merged with the defaults, so you can add a type
   * (`{ ".html": myHtmlParser }`) or replace one. Files with other extensions
   * are ignored.
   * @default { ".txt", ".md", ".markdown", ".pdf", ".docx", ".html", ".htm", ".csv", ".tsv" }
   */
  parsers?: Record<string, FileParser>;
  /**
   * Maximum size of one file, in bytes. Larger files in a folder are skipped
   * and reported; a single larger file passed directly is an error.
   * @default 20_000_000 // 20 MB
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
 * Loads text, Markdown, PDF, Word, HTML and CSV files from a file or a
 * folder, subfolders included. Symbolic links are not followed.
 */
export function createFileLoader(opts: FileLoaderOptions = {}): Loader {
  const parsers = new Map<string, FileParser>();
  for (const [ext, parser] of Object.entries({ ...defaultParsers, ...opts.parsers })) {
    parsers.set(ext.toLowerCase(), parser);
  }
  const maxFileBytes = opts.maxFileBytes ?? 20_000_000;
  const maxFiles = opts.maxFiles ?? 1000;

  async function parse(
    bytes: Uint8Array,
    docId: string,
    source: string,
    parser: FileParser,
  ): Promise<LoadedDoc> {
    const parsed = await parser(bytes, docId);
    return {
      docId,
      text: parsed.text,
      metadata: { ...parsed.metadata, source },
      ...(parsed.sections ? { sections: parsed.sections } : {}),
    };
  }

  async function readDoc(file: string, parser: FileParser): Promise<LoadedDoc> {
    const docId = toDocId(file);
    return parse(await readFile(file), docId, docId, parser);
  }

  function parserFor(name: string): FileParser {
    const parser = parsers.get(extname(name).toLowerCase());
    if (!parser) {
      throw new Error(
        `Unsupported file type "${extname(name) || "(none)"}" for "${name}". ` +
          `Supported: ${[...parsers.keys()].join(", ")}.`,
      );
    }
    return parser;
  }

  async function walk(
    dir: string,
    found: string[],
    skipped: SkippedFile[],
  ): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name)) continue;
        await walk(full, found, skipped);
      } else if (entry.isFile()) {
        if (!parsers.has(extname(entry.name).toLowerCase())) continue;
        const { size } = await stat(full);
        if (size > maxFileBytes) {
          skipped.push({
            docId: toDocId(full),
            reason: `too large (${size} bytes, limit ${maxFileBytes})`,
          });
          continue;
        }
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
    async load(path: string): Promise<LoadResult> {
      const info = await stat(path);

      if (info.isDirectory()) {
        const files: string[] = [];
        const skipped: SkippedFile[] = [];
        await walk(path, files, skipped);
        const docs: LoadedDoc[] = [];
        for (const file of files) {
          const parser = parsers.get(extname(file).toLowerCase()) as FileParser;
          try {
            docs.push(await readDoc(file, parser));
          } catch (err) {
            if (!(err instanceof SkipFileError)) throw err;
            skipped.push({ docId: toDocId(file), reason: err.message });
          }
        }
        return { docs, skipped };
      }

      const parser = parserFor(path);
      if (info.size > maxFileBytes) {
        throw new Error(`File too large (over ${maxFileBytes} bytes): "${path}".`);
      }
      try {
        return { docs: [await readDoc(path, parser)], skipped: [] };
      } catch (err) {
        if (err instanceof SkipFileError) {
          throw new Error(`Cannot load "${path}": ${err.message}.`, { cause: err });
        }
        throw err;
      }
    },

    async loadBytes(bytes: Uint8Array, filename: string, docId: string) {
      const parser = parserFor(filename);
      if (bytes.byteLength > maxFileBytes) {
        throw new Error(`File too large (over ${maxFileBytes} bytes): "${filename}".`);
      }
      try {
        return await parse(bytes, docId, filename, parser);
      } catch (err) {
        if (err instanceof SkipFileError) {
          throw new Error(`Cannot load "${filename}": ${err.message}.`, { cause: err });
        }
        throw err;
      }
    },
  };
}
