import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createFileLoader,
  createRAG,
  parseCsv,
  parseDocx,
  parseHtml,
  parseTsv,
} from "../src/index";
import { detectDelimiter, parseCsvRows } from "../src/loaders/csv";
import { htmlToText } from "../src/loaders/html";
import { SkipFileError } from "../src/loaders/parsers";
import { decodeBytes, decodeEntities } from "../src/loaders/text";
import { ZipReader } from "../src/loaders/zip";
import { memoryStore } from "../src/memory";
import type { Embedder, LLM } from "../src/types";
import { makeDocx, makeZip, para, wordTable } from "./helpers/zip";

const bytes = (s: string) => new TextEncoder().encode(s);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

describe("parseDocx", () => {
  it("reads a real Word file (French Word, localized style ids)", async () => {
    const parsed = await parseDocx(fixture("word-fr.docx"), "warranty.docx");
    expect(parsed.text).toBe(
      [
        "# Warranty guide",
        "",
        "All tents carry a 2-year warranty. Café prices in € are final.",
        "",
        "## What is covered",
        "",
        "- Broken poles",
        "- Torn seams",
        "",
        "Prices by model:",
        "",
        "| Model | Price |",
        "| Trailhead 3 | $289 |",
        "| Alpine 2 | $449 |",
        "",
        "Contact support for claims.",
      ].join("\n"),
    );
    expect(parsed.metadata).toEqual({ title: "Warranty guide" });
  });

  it("maps heading styles by name, whatever their id", async () => {
    const docx = makeDocx(
      para("Guide", { style: "Titre" }) +
        para("Part one", { style: "Titre1" }) +
        para("Detail", { style: "berschrift3" }) +
        para("Plain", { style: "Normal" }),
      {
        styles: {
          Titre: "Title",
          Titre1: "heading 1",
          berschrift3: "heading 3",
          Normal: "Normal",
        },
      },
    );
    const { text } = await parseDocx(docx, "a.docx");
    expect(text).toBe("# Guide\n\n# Part one\n\n### Detail\n\nPlain");
  });

  it("keeps list items together and tables as rows", async () => {
    const docx = makeDocx(
      para("Intro") +
        para("one", { list: true }) +
        para("two", { list: true }) +
        wordTable([
          ["SKU", "Price"],
          ["TNT-1", "$1 &amp; up"],
          ["", ""],
        ]) +
        para("three", { list: true }),
    );
    const { text } = await parseDocx(docx, "a.docx");
    expect(text).toBe(
      "Intro\n\n- one\n- two\n\n| SKU | Price |\n| TNT-1 | $1 & up |\n\n- three",
    );
  });

  it("joins runs, keeps tabs and line breaks, and skips deleted text", async () => {
    const docx = makeDocx(
      "<w:p><w:r><w:t>Hel</w:t></w:r><w:r><w:t>lo</w:t><w:tab/><w:t>world</w:t></w:r>" +
        "<w:r><w:br/><w:t>next</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del>" +
        '<w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t xml:space="preserve"> line</w:t></w:r></w:p>',
    );
    const { text } = await parseDocx(docx, "a.docx");
    expect(text).toBe("Hello world\nnext line");
  });

  it("takes the title from the document properties", async () => {
    const docx = makeDocx(para("# not a heading"), { title: "Caf&#233; menu" });
    expect((await parseDocx(docx, "a.docx")).metadata).toEqual({ title: "Café menu" });
  });

  it("skips files that are not Word documents", async () => {
    await expect(parseDocx(bytes("not a zip"), "a.docx")).rejects.toThrow(SkipFileError);
    await expect(parseDocx(makeZip({ "other.xml": "<x/>" }), "a.docx")).rejects.toThrow(
      /unreadable Word file \(no word\/document.xml\)/,
    );
    await expect(parseDocx(makeDocx(para("  ")), "a.docx")).rejects.toThrow(
      /no text in the Word file/,
    );
  });
});

describe("ZipReader", () => {
  it("reads stored and deflated entries", () => {
    const zip = new ZipReader(
      makeZip(
        { "a.txt": "stored", "b.txt": "deflated ".repeat(50) },
        { stored: ["a.txt"] },
      ),
      1000,
    );
    expect(new TextDecoder().decode(zip.read("a.txt"))).toBe("stored");
    expect(new TextDecoder().decode(zip.read("b.txt"))).toBe("deflated ".repeat(50));
    expect(zip.read("missing")).toBeUndefined();
    expect(zip.has("a.txt")).toBe(true);
  });

  it("refuses entries larger than the limit, even when their size lies", () => {
    const big = "x".repeat(10_000);
    expect(() => new ZipReader(makeZip({ "a.txt": big }), 1000).read("a.txt")).toThrow(
      /too large once decompressed/,
    );
    const liar = makeZip({ "a.txt": big }, { declaredSize: { "a.txt": 10 } });
    expect(() => new ZipReader(liar, 1000).read("a.txt")).toThrow(/cannot decompress/);
  });

  it("rejects bytes that are not a zip", () => {
    expect(() => new ZipReader(bytes("hello"), 1000)).toThrow(/not a zip archive/);
  });
});

describe("parseHtml", () => {
  it("reads a real Word HTML export (Windows-1252, a <p> in every cell)", async () => {
    const parsed = await parseHtml(fixture("word-export.htm"), "warranty.htm");
    expect(parsed.text).toContain("Café prices in € are final.");
    expect(parsed.text).toContain("## What is covered");
    expect(parsed.text).toMatch(/- Broken poles\n+- Torn seams/);
    expect(parsed.text).toContain(
      "| Model | Price |\n| Trailhead 3 | $289 |\n| Alpine 2 | $449 |",
    );
    expect(parsed.metadata?.title).toBe("Warranty guide");
  });

  it("keeps the content and its structure, without scripts, styles and navigation", async () => {
    const html = `<!doctype html><html lang="fr"><head>
      <title>Shipping &amp; returns</title>
      <meta name="description" content="How we ship">
      <style>body { color: red }</style><script>alert("x")</script></head>
      <body><nav><a href="/">Home</a> | <a href="/faq">FAQ</a></nav>
      <h1>Shipping</h1><p>Free over <b>$75</b>.<br>Express costs $14.95.</p>
      <!-- a comment -->
      <ul><li>Standard: 3&ndash;5 days</li><li>Express: 1 day</li></ul>
      <table><tr><th>Zone</th><th>Days</th></tr><tr><td>EU</td><td>7</td></tr></table>
      <pre>line 1
  indented</pre>
      <footer>© 2026 Shop</footer><script>track()</script></body></html>`;
    const parsed = await parseHtml(bytes(html), "a.html");
    expect(parsed.text).toBe(
      [
        "# Shipping",
        "",
        "Free over $75.",
        "Express costs $14.95.",
        "",
        "- Standard: 3–5 days",
        "- Express: 1 day",
        "",
        "| Zone | Days |",
        "| EU | 7 |",
        "",
        "line 1",
        "  indented",
      ].join("\n"),
    );
    expect(parsed.metadata).toEqual({
      title: "Shipping & returns",
      description: "How we ship",
      lang: "fr",
    });
  });

  it("reads only <main> when the page has one", async () => {
    const html =
      "<body><div>Sidebar ads</div><main><h2>Docs</h2><p>Body</p></main></body>";
    const parsed = await parseHtml(bytes(html), "a.html");
    expect(parsed.text).toBe("## Docs\n\nBody");
    expect(parsed.metadata).toEqual({});
  });

  it("uses the first heading as the title, and the declared charset", async () => {
    const latin1 = new Uint8Array([
      ...bytes('<meta charset="iso-8859-1"><h1>Caf'),
      0xe9,
      ...bytes("</h1>"),
    ]);
    const parsed = await parseHtml(latin1, "a.html");
    expect(parsed.text).toBe("# Café");
    expect(parsed.metadata?.title).toBe("Café");
  });

  it("skips a page without text", async () => {
    await expect(parseHtml(bytes("<script>x()</script>"), "a.html")).rejects.toThrow(
      /no text in the HTML/,
    );
  });

  it("does not let text become a heading or a list by accident", () => {
    expect(htmlToText("<p>&lt;h1&gt;not a tag&lt;/h1&gt;</p><p>§ 12 applies</p>")).toBe(
      "<h1>not a tag</h1>\n\n§ 12 applies",
    );
  });
});

describe("parseCsv", () => {
  it("reads a real French Excel export (semicolons, Windows-1252)", async () => {
    const parsed = await parseCsv(fixture("excel-fr.csv"), "products.csv");
    expect(parsed.sections?.[0]).toEqual({
      text: "SKU: TNT-TRL3\nName: Trailhead 3 tente\nPrice: 289,50\nNotes: Léger, 3 places",
      metadata: { row: 2 },
    });
    expect(parsed.sections?.[1].text).toContain('Notes: Duvet "800"');
    expect(parsed.sections?.[2].text).toBe("SKU: STV-POC1\nName: Pocket\nPrice: 49");
    expect(parsed.metadata).toEqual({ rows: 3 });
  });

  it("makes one section per row, naming every value", async () => {
    const csv = 'name,price,notes\nTrailhead,289,"light, 3 people"\n\n,,\nPocket,49,\n';
    const parsed = await parseCsv(bytes(csv), "a.csv");
    expect(parsed.sections).toEqual([
      {
        text: "name: Trailhead\nprice: 289\nnotes: light, 3 people",
        metadata: { row: 2 },
      },
      { text: "name: Pocket\nprice: 49", metadata: { row: 5 } },
    ]);
    expect(parsed.text).toBe(
      "name: Trailhead\nprice: 289\nnotes: light, 3 people\n\nname: Pocket\nprice: 49",
    );
  });

  it("names missing headers and extra cells", async () => {
    const parsed = await parseCsv(bytes("a,\n1,2,3"), "a.csv");
    expect(parsed.sections?.[0].text).toBe("a: 1\nColumn 2: 2\nColumn 3: 3");
  });

  it("reads TSV files", async () => {
    const parsed = await parseTsv(bytes("a\tb\n1,5\t2"), "a.tsv");
    expect(parsed.sections?.[0].text).toBe("a: 1,5\nb: 2");
  });

  it("skips empty tables", async () => {
    await expect(parseCsv(bytes("\n\n"), "a.csv")).rejects.toThrow(/empty table/);
    await expect(parseCsv(bytes("a,b\n"), "a.csv")).rejects.toThrow(
      /no rows under the header/,
    );
  });

  it("parses quotes, escaped quotes and line breaks in cells", () => {
    expect(parseCsvRows('a,"b ""c""","d\r\ne"\r\nf,g', ",")).toEqual([
      ["a", 'b "c"', "d\r\ne"],
      ["f", "g"],
    ]);
  });

  it("detects the delimiter from the first line", () => {
    expect(detectDelimiter("a;b;c\n1,5;2;3")).toBe(";");
    expect(detectDelimiter('"x,y";b\n')).toBe(";");
    expect(detectDelimiter("a\tb\n")).toBe("\t");
    expect(detectDelimiter("single")).toBe(",");
  });
});

describe("text helpers", () => {
  it("decodes entities", () => {
    expect(
      decodeEntities(
        "&eacute;&Agrave;&ccedil;&#233;&#xE9;&nbsp;&rsquo;&euro;&bogus;&#0;",
      ),
    ).toBe("éÀçéé ’€&bogus;&#0;");
  });

  it("falls back to Windows-1252 for bytes that are not UTF-8", () => {
    expect(decodeBytes(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x80]))).toBe("café€");
    expect(decodeBytes(bytes("\uFEFFcafé"))).toBe("café");
    expect(decodeBytes(bytes("x"), "no-such-charset")).toBe("x");
  });
});

describe("file loader", () => {
  const embedder: Embedder = { embed: async (texts) => texts.map(() => [1]) };
  const llm: LLM = {
    generate: async () => "ok",
    async *stream() {
      yield "ok";
    },
  };

  it("loads the new types by default, from memory too", async () => {
    const rag = createRAG({ embedder, store: memoryStore(), llm, topK: 10 });
    await rag.ingest({ bytes: fixture("word-fr.docx"), filename: "warranty.docx" });
    const csv = await rag.ingest({
      bytes: fixture("excel-fr.csv"),
      filename: "products.csv",
    });
    expect(csv.chunks).toBe(3);
    await rag.ingest({ bytes: bytes("<h1>Hi</h1>"), filename: "page.HTM" });
    const sources = await rag.retrieve("anything");
    expect(sources.find((s) => s.docId === "products.csv")?.metadata).toMatchObject({
      row: 2,
      rows: 3,
      source: "products.csv",
    });
    expect(sources.map((s) => s.docId)).toContain("warranty.docx");
    expect(sources.map((s) => s.docId)).toContain("page.HTM");
  });

  it("lists the new types when one is unsupported", async () => {
    await expect(
      createFileLoader().loadBytes?.(bytes("x"), "a.xlsx", "a.xlsx"),
    ).rejects.toThrow(/Supported: .*\.docx, \.html, \.htm, \.csv, \.tsv/);
  });
});
