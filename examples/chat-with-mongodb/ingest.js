// Makes everything searchable: the files in ./docs and the `products`
// collection. Run it again whenever the data changes: unchanged text is not
// embedded again, so re-running costs almost nothing.
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { DB_NAME, rag } from "./rag.js";

const report = (label, r) =>
  console.log(
    `${label}: ${r.documents} documents, ${r.chunks} chunks ` +
      `(${r.embedded} embedded, ${r.reused} reused from the cache)`,
  );

// 1. Documents: Markdown and PDF files, subfolders included.
const files = await rag.ingest(fileURLToPath(new URL("./docs", import.meta.url)));
report("docs", files);
for (const s of files.skipped) console.log(`  skipped ${s.docId}: ${s.reason}`);

// 2. Data your app already has in MongoDB: one document per product.
const client = new MongoClient(process.env.MONGODB_URI);
try {
  const products = await client.db(DB_NAME).collection("products").find().toArray();
  if (products.length === 0) {
    console.log("products: none found. Run `pnpm seed` first.");
  } else {
    const result = await rag.ingest(
      products.map((p) => ({
        docId: `products/${p.sku}`,
        text: [
          `Product: ${p.name} (SKU ${p.sku})`,
          `Category: ${p.category}`,
          `Price: $${p.price}`,
          `In stock: ${p.inStock ? "yes" : "no"}`,
          "",
          p.description,
        ].join("\n"),
        metadata: { title: p.name, sku: p.sku, price: p.price, inStock: p.inStock },
      })),
    );
    report("products", result);
  }
} finally {
  await client.close();
}

console.log("Done. Start the chat with: pnpm start");
process.exit(0);
