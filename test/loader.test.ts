import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTextLoader } from "../src/loaders/text";

describe("createTextLoader", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ragline-loader-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("loads text and Markdown files recursively, skipping other types", async () => {
    await mkdir(join(dir, "guides", "deep"), { recursive: true });
    await writeFile(join(dir, "a.txt"), "A");
    await writeFile(join(dir, "guides", "b.md"), "B");
    await writeFile(join(dir, "guides", "deep", "c.markdown"), "C");
    await writeFile(join(dir, "image.png"), "not text");

    const docs = await createTextLoader().load(dir);
    expect(docs.map((d) => d.text)).toEqual(["A", "B", "C"]);
    expect(docs[1].docId.endsWith("guides/b.md")).toBe(true);
    expect(docs[1].metadata).toEqual({ source: docs[1].docId });
  });

  it("gives same-named files in different folders different ids", async () => {
    await mkdir(join(dir, "x"));
    await mkdir(join(dir, "y"));
    await writeFile(join(dir, "x", "README.md"), "x");
    await writeFile(join(dir, "y", "README.md"), "y");
    const docs = await createTextLoader().load(dir);
    expect(new Set(docs.map((d) => d.docId)).size).toBe(2);
  });

  it("skips hidden folders and node_modules", async () => {
    await mkdir(join(dir, ".git"));
    await mkdir(join(dir, "node_modules"));
    await writeFile(join(dir, ".git", "x.md"), "hidden");
    await writeFile(join(dir, "node_modules", "y.md"), "dep");
    await writeFile(join(dir, "z.md"), "kept");
    const docs = await createTextLoader().load(dir);
    expect(docs.map((d) => d.text)).toEqual(["kept"]);
  });

  it("skips oversized files in a folder but rejects one passed directly", async () => {
    await writeFile(join(dir, "big.md"), "x".repeat(20));
    await writeFile(join(dir, "small.md"), "ok");
    const loader = createTextLoader({ maxFileBytes: 10 });
    expect((await loader.load(dir)).map((d) => d.text)).toEqual(["ok"]);
    await expect(loader.load(join(dir, "big.md"))).rejects.toThrow(/too large/);
  });

  it("stops when a folder has too many files", async () => {
    for (let i = 0; i < 4; i++) await writeFile(join(dir, `${i}.md`), "x");
    await expect(createTextLoader({ maxFiles: 3 }).load(dir)).rejects.toThrow(
      /Too many files/,
    );
  });

  it("loads a single file and rejects unsupported types", async () => {
    await writeFile(join(dir, "one.md"), "hello");
    await writeFile(join(dir, "data.json"), "{}");
    const loader = createTextLoader();
    expect((await loader.load(join(dir, "one.md")))[0].text).toBe("hello");
    await expect(loader.load(join(dir, "data.json"))).rejects.toThrow(/Unsupported/);
  });

  it("accepts custom extensions", async () => {
    await writeFile(join(dir, "notes.rst"), "rst");
    const docs = await createTextLoader({ extensions: [".RST"] }).load(dir);
    expect(docs.map((d) => d.text)).toEqual(["rst"]);
  });
});
