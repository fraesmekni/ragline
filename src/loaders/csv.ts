import type { DocSection } from "../types";
import type { FileParser } from "./parsers";
import { SkipFileError } from "./skip";
import { decodeBytes } from "./text";

/** Splits CSV text into rows of cells (RFC 4180: quotes, `""` escapes, line breaks in quotes). */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += c;
      }
    } else if (c === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** The delimiter used most often outside quotes on the first line: `,`, `;` or a tab. */
export function detectDelimiter(text: string): string {
  const counts = new Map([
    [",", 0],
    [";", 0],
    ["\t", 0],
  ]);
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && counts.has(c)) counts.set(c, (counts.get(c) as number) + 1);
  }
  let best = ",";
  for (const [d, n] of counts) if (n > (counts.get(best) as number)) best = d;
  return best;
}

function parseTable(bytes: Uint8Array, delimiter?: string) {
  const text = decodeBytes(bytes);
  const rows = parseCsvRows(text, delimiter ?? detectDelimiter(text)).map((r) =>
    r.map((cell) => cell.trim()),
  );
  // The header is the first row with any content.
  const start = rows.findIndex((r) => r.some(Boolean));
  if (start < 0) throw new SkipFileError("empty table");
  const header = rows[start].map((name, i) => name || `Column ${i + 1}`);

  const sections: DocSection[] = [];
  for (let i = start + 1; i < rows.length; i++) {
    const lines = rows[i]
      .map((value, col) =>
        value ? `${header[col] ?? `Column ${col + 1}`}: ${value}` : "",
      )
      .filter(Boolean);
    // `row` is the row number a spreadsheet shows, the header being row 1.
    if (lines.length > 0)
      sections.push({ text: lines.join("\n"), metadata: { row: i + 1 } });
  }
  if (sections.length === 0) throw new SkipFileError("no rows under the header");
  return {
    text: sections.map((s) => s.text).join("\n\n"),
    metadata: { rows: sections.length },
    sections,
  };
}

/**
 * CSV, such as a product list or a spreadsheet export. Each row becomes a
 * section of `Column: value` lines, so every chunk names what its values are,
 * and keeps its row number as `row` (the header is row 1). The delimiter
 * (`,`, `;` or tab) is detected, and Excel's Windows-1252 exports are read too.
 */
export const parseCsv: FileParser = async (bytes) => parseTable(bytes);

/** Tab-separated values, read like CSV. */
export const parseTsv: FileParser = async (bytes) => parseTable(bytes, "\t");
