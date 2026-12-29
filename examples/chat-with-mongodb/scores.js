// Shows how relevant each source is to a question, to help choose `minScore`.
// Usage: pnpm scores "Which tent should I buy for winter camping?"
// Prints document ids and scores only.
import { rag } from "./rag.js";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.log('Usage: pnpm scores "your question"');
  process.exit(1);
}

// minScore 0 and a high topK: show everything, including what the demo hides.
const { sources } = await rag.query(question, { topK: 10, minScore: 0, stream: true });
console.log(`\n${question}\n`);
for (const s of sources) {
  const page = s.metadata?.page ? ` (page ${s.metadata.page})` : "";
  console.log(`  ${s.score.toFixed(3)}  ${s.docId}${page}`);
}
console.log();
process.exit(0);
