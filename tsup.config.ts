import { defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/openai.ts",
    "src/ollama.ts",
    "src/ai-sdk.ts",
    "src/memory.ts",
    "src/mongodb.ts",
  ],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
});
