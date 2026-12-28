import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileLoader } from "../src/loaders/files";
import { SkipFileError } from "../src/loaders/parsers";
import { makePdf } from "./helpers/pdf";

describe("createFileLoader", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ragline-loader-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("loads text, Markdown and PDF files recursively, skipping other types", async () => {
    await mkdir(join(dir, "guides", "deep"), { recursive: true });
    await writeFile(join(dir, "a.txt"), "A");
    await writeFile(join(dir, "guides", "b.md"), "B");
    await writeFile(join(dir, "guides", "deep", "c.pdf"), makePdf(["C"]));
    await writeFile(join(dir, "image.png"), "not text");

    const { docs, skipped } = await createFileLoader().load(dir);
    expect(docs.map((d) => d.text)).toEqual(["A", "B", "C"]);
    expect(docs[1].docId.endsWith("guides/b.md")).toBe(true);
    expect(docs[0].metadata).toEqual({ source: docs[0].docId });
    expect(skipped).toEqual([]);
  });

  it("gives same-named files in different folders different ids", async () => {
    await mkdir(join(dir, "x"));
    await mkdir(join(dir, "y"));
    await writeFile(join(dir, "x", "README.md"), "x");
    await writeFile(join(dir, "y", "README.md"), "y");
    const { docs } = await createFileLoader().load(dir);
    expect(new Set(docs.map((d) => d.docId)).size).toBe(2);
  });

  it("skips hidden folders and node_modules", async () => {
    await mkdir(join(dir, ".git"));
    await mkdir(join(dir, "node_modules"));
    await writeFile(join(dir, ".git", "x.md"), "hidden");
    await writeFile(join(dir, "node_modules", "y.md"), "dep");
    await writeFile(join(dir, "z.md"), "kept");
    const { docs } = await createFileLoader().load(dir);
    expect(docs.map((d) => d.text)).toEqual(["kept"]);
  });

  it("reports oversized files in a folder but rejects one passed directly", async () => {
    await writeFile(join(dir, "big.md"), "x".repeat(20));
    await writeFile(join(dir, "small.md"), "ok");
    const loader = createFileLoader({ maxFileBytes: 10 });
    const { docs, skipped } = await loader.load(dir);
    expect(docs.map((d) => d.text)).toEqual(["ok"]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].docId.endsWith("big.md")).toBe(true);
    expect(skipped[0].reason).toMatch(/too large/);
    await expect(loader.load(join(dir, "big.md"))).rejects.toThrow(/too large/);
  });

  it("stops when a folder has too many files", async () => {
    for (let i = 0; i < 4; i++) await writeFile(join(dir, `${i}.md`), "x");
    await expect(createFileLoader({ maxFiles: 3 }).load(dir)).rejects.toThrow(
      /Too many files/,
    );
  });

  it("loads a single file and rejects unsupported types", async () => {
    await writeFile(join(dir, "one.md"), "hello");
    await writeFile(join(dir, "data.json"), "{}");
    const loader = createFileLoader();
    expect((await loader.load(join(dir, "one.md"))).docs[0].text).toBe("hello");
    await expect(loader.load(join(dir, "data.json"))).rejects.toThrow(/Unsupported/);
  });

  it("accepts custom parsers, merged with the defaults", async () => {
    await writeFile(join(dir, "page.HTML"), "<p>Hi</p>");
    await writeFile(join(dir, "note.md"), "md");
    const loader = createFileLoader({
      parsers: {
        ".html": async (bytes) => ({
          text: new TextDecoder().decode(bytes).replace(/<[^>]+>/g, ""),
          metadata: { kind: "html" },
        }),
      },
    });
    const { docs } = await loader.load(dir);
    expect(docs.map((d) => d.text)).toEqual(["md", "Hi"]);
    expect(docs[1].metadata).toMatchObject({ kind: "html" });
  });

  it("reports files a parser skips, and fails on other parser errors", async () => {
    await writeFile(join(dir, "a.md"), "fine");
    await writeFile(join(dir, "b.skip"), "x");
    const skipping = createFileLoader({
      parsers: {
        ".skip": async () => {
          throw new SkipFileError("not wanted");
        },
      },
    });
    const { docs, skipped } = await skipping.load(dir);
    expect(docs.map((d) => d.text)).toEqual(["fine"]);
    expect(skipped[0].reason).toBe("not wanted");
    await expect(skipping.load(join(dir, "b.skip"))).rejects.toThrow(
      /Cannot load .*not wanted/,
    );

    const broken = createFileLoader({
      parsers: {
        ".skip": async () => {
          throw new Error("bug");
        },
      },
    });
    await expect(broken.load(dir)).rejects.toThrow("bug");
  });
});

describe("PDF files", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ragline-pdf-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("extracts one section per page with its page number, and the title", async () => {
    const file = join(dir, "handbook.pdf");
    await writeFile(
      file,
      makePdf(["Refunds take 5 days.", "Shipping is free."], "Employee Handbook"),
    );
    const { docs } = await createFileLoader().load(file);
    expect(docs[0].sections).toEqual([
      { text: "Refunds take 5 days.", metadata: { page: 1 } },
      { text: "Shipping is free.", metadata: { page: 2 } },
    ]);
    expect(docs[0].metadata).toMatchObject({ pages: 2, title: "Employee Handbook" });
    expect(docs[0].text).toBe("Refunds take 5 days.\n\nShipping is free.");
  });

  it("drops empty pages but keeps the real page numbers", async () => {
    const file = join(dir, "gaps.pdf");
    await writeFile(file, makePdf(["One", "", "Three"]));
    const { docs } = await createFileLoader().load(file);
    expect(docs[0].sections?.map((s) => s.metadata?.page)).toEqual([1, 3]);
  });

  it("reports scanned PDFs (no text) and broken PDFs in a folder", async () => {
    await writeFile(join(dir, "scan.pdf"), makePdf(["", ""]));
    await writeFile(join(dir, "broken.pdf"), "this is not a pdf");
    await writeFile(join(dir, "ok.pdf"), makePdf(["fine"]));
    const { docs, skipped } = await createFileLoader().load(dir);
    expect(docs.map((d) => d.text)).toEqual(["fine"]);
    const reasons = Object.fromEntries(
      skipped.map((s) => [s.docId.split("/").pop(), s.reason]),
    );
    expect(reasons["scan.pdf"]).toMatch(/no extractable text/);
    expect(reasons["broken.pdf"]).toMatch(/unreadable PDF/);
  });

  it("explains a scanned PDF passed directly", async () => {
    const file = join(dir, "scan.pdf");
    await writeFile(file, makePdf([""]));
    await expect(createFileLoader().load(file)).rejects.toThrow(/scanned PDF/);
  });
});
