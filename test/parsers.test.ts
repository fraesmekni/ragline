import { describe, expect, it } from "vitest";
import { parseMarkdown, parseText } from "../src/loaders/parsers";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("parseText", () => {
  it("decodes UTF-8 and drops a byte-order mark", async () => {
    expect(await parseText(bytes("\uFEFFcafé ✓"), "a.txt")).toEqual({ text: "café ✓" });
  });
});

describe("parseMarkdown", () => {
  it("moves front matter into metadata", async () => {
    const md = [
      "---",
      "title: Refund policy",
      'author: "Fares"',
      "tags: [billing, 'support']",
      "version: 2",
      "draft: false",
      "nested:",
      "---",
      "# Heading",
      "",
      "Body text.",
    ].join("\n");
    const parsed = await parseMarkdown(bytes(md), "a.md");
    expect(parsed.metadata).toEqual({
      title: "Refund policy",
      author: "Fares",
      tags: ["billing", "support"],
      version: 2,
      draft: false,
    });
    expect(parsed.text).toBe("# Heading\n\nBody text.");
  });

  it("uses the first heading as the title when there is no front matter", async () => {
    const parsed = await parseMarkdown(
      bytes("Intro\n\n# Getting started ##\n\nText"),
      "a.md",
    );
    expect(parsed.metadata).toEqual({ title: "Getting started" });
    expect(parsed.text).toBe("Intro\n\n# Getting started ##\n\nText");
  });

  it("handles Windows line endings and files without a title", async () => {
    const parsed = await parseMarkdown(
      bytes("---\r\nk: v\r\n---\r\nline one\r\nline two"),
      "a.md",
    );
    expect(parsed.metadata).toEqual({ k: "v" });
    expect(parsed.text).toBe("line one\nline two");
  });

  it("leaves a horizontal rule that is not front matter alone", async () => {
    const parsed = await parseMarkdown(bytes("Text\n\n---\n\nMore"), "a.md");
    expect(parsed.text).toBe("Text\n\n---\n\nMore");
    expect(parsed.metadata).toEqual({});
  });
});
