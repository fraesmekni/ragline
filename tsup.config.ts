import { defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/openai.ts",
    "src/ollama.ts",
    "src/ai-sdk.ts",
    "src/memory.ts",
    "src/mongodb.ts",
    "src/postgres.ts",
    "src/rerank.ts",
    "src/eval.ts",
  ],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
});
