import type { FileParser } from "./parsers";
import { SkipFileError } from "./skip";
import { decodeEntities, tidyLines } from "./text";
import { ZipError, ZipReader } from "./zip";

/** The most one part of a Word file may decompress to. */
const MAX_PART_BYTES = 50_000_000;

const utf8 = new TextDecoder();

/** Maps style ids to heading levels, from styles.xml. Ids are localized ("Titre1"), names are not. */
function headingStyles(stylesXml: string | undefined): Map<string, number> {
  const levels = new Map<string, number>();
  if (!stylesXml) return levels;
  for (const [, attrs, body] of stylesXml.matchAll(
    /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g,
  )) {
    const id = /w:styleId="([^"]*)"/.exec(attrs)?.[1];
    const name = /<w:name\s+w:val="([^"]*)"/.exec(body)?.[1]?.toLowerCase();
    if (!id || !name) continue;
    const heading = /^heading (\d)$/.exec(name);
    if (heading) levels.set(id, Math.min(Number(heading[1]), 6));
    else if (name === "title") levels.set(id, 1);
  }
  return levels;
}

interface Paragraph {
  text: string;
  heading?: number;
  list?: boolean;
}

/** Reads word/document.xml into lines: headings, list items, table rows and paragraphs. */
function documentText(xml: string, headings: Map<string, number>): string {
  const blocks: string[] = [];
  const tables: string[][][] = []; // a stack, for tables inside tables
  let paragraph: Paragraph | undefined;
  let inText = false;

  const emit = (line: string, kind: "block" | "line") => {
    const table = tables[tables.length - 1];
    if (table) {
      const row = table[table.length - 1];
      if (row) {
        const last = row.length - 1;
        row[last] = row[last] ? `${row[last]} ${line}` : line;
      }
      return;
    }
    blocks.push(kind === "line" ? `\uE001${line}` : line);
  };

  for (const [token, close, tag, attrs, text] of xml.matchAll(
    /<(\/?)([\w:]+)([^>]*?)\/?>|([^<]+)/g,
  )) {
    if (text !== undefined) {
      if (inText && paragraph) paragraph.text += decodeEntities(text);
      continue;
    }
    const selfClosing = token.endsWith("/>");
    switch (tag) {
      case "w:p":
        if (!close) {
          paragraph = { text: "" };
          if (selfClosing) paragraph = undefined;
        } else if (paragraph) {
          const t = paragraph.text.replace(/[ \t]+/g, " ").trim();
          if (t) {
            if (paragraph.heading) emit(`${"#".repeat(paragraph.heading)} ${t}`, "block");
            else if (paragraph.list) emit(`- ${t}`, "line");
            else emit(t, "block");
          }
          paragraph = undefined;
        }
        break;
      case "w:pStyle": {
        const id = /w:val="([^"]*)"/.exec(attrs)?.[1];
        if (paragraph && id && headings.has(id)) paragraph.heading = headings.get(id);
        break;
      }
      case "w:numPr":
        if (paragraph && !close) paragraph.list = true;
        break;
      case "w:t":
        inText = !close && !selfClosing;
        break;
      case "w:tab":
        if (paragraph && !close) paragraph.text += " ";
        break;
      case "w:br":
      case "w:cr":
        if (paragraph && !close) paragraph.text += "\n";
        break;
      case "w:tbl":
        if (!close) {
          tables.push([]);
        } else {
          const rows = (tables.pop() ?? [])
            .map((cells) => cells.map((c) => c.replace(/\s+/g, " ").trim()))
            .filter((cells) => cells.some(Boolean));
          const lines = rows.map((cells) => `| ${cells.join(" | ")} |`);
          if (lines.length > 0) emit(lines.join("\n"), "block");
        }
        break;
      case "w:tr":
        if (!close) tables[tables.length - 1]?.push([]);
        break;
      case "w:tc":
        if (!close) {
          const table = tables[tables.length - 1];
          table?.[table.length - 1]?.push("");
        }
        break;
    }
  }

  // Blocks are separated by an empty line; consecutive list items by a line break.
  let out = "";
  for (const block of blocks) {
    const isLine = block.startsWith("\uE001");
    const content = isLine ? block.slice(1) : block;
    out += out ? (isLine && out.endsWith("\uE002") ? "\n" : "\n\n") : "";
    out += content + (isLine ? "\uE002" : "");
  }
  return tidyLines(out.replace(/\uE002/g, ""));
}

/**
 * Word documents (.docx). Headings become `#` lines, lists `-` items and
 * tables `| a | b |` rows, so the structure survives. The title comes from
 * the document properties. Old binary .doc files are not supported.
 */
export const parseDocx: FileParser = async (bytes) => {
  let zip: ZipReader;
  let xml: string;
  let styles: string | undefined;
  let core: string | undefined;
  try {
    zip = new ZipReader(bytes, MAX_PART_BYTES);
    const document = zip.read("word/document.xml");
    if (!document) throw new ZipError("no word/document.xml");
    xml = utf8.decode(document);
    const stylesBytes = zip.read("word/styles.xml");
    styles = stylesBytes && utf8.decode(stylesBytes);
    const coreBytes = zip.read("docProps/core.xml");
    core = coreBytes && utf8.decode(coreBytes);
  } catch (err) {
    if (err instanceof ZipError) {
      throw new SkipFileError(`unreadable Word file (${err.message})`);
    }
    throw err;
  }

  const text = documentText(xml, headingStyles(styles));
  if (!text) throw new SkipFileError("no text in the Word file");

  const metadata: Record<string, unknown> = {};
  const title = core && /<dc:title>([\s\S]*?)<\/dc:title>/.exec(core)?.[1];
  if (title && decodeEntities(title).trim())
    metadata.title = decodeEntities(title).trim();
  else {
    const heading = /^# (.+)$/m.exec(text);
    if (heading) metadata.title = heading[1];
  }
  return { text, metadata };
};
