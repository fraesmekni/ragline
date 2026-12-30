import DefaultTheme from "vitepress/theme";
import type { Theme } from "vitepress";
import "./learn/learn.css";
import AppArchitecture from "./learn/AppArchitecture.vue";
import ChunkPlayground from "./learn/ChunkPlayground.vue";
import EmbeddingMap from "./learn/EmbeddingMap.vue";
import HybridDemo from "./learn/HybridDemo.vue";
import PipelineFlow from "./learn/PipelineFlow.vue";
import PromptDemo from "./learn/PromptDemo.vue";
import RerankDemo from "./learn/RerankDemo.vue";
import TenantDemo from "./learn/TenantDemo.vue";
import WhyRag from "./learn/WhyRag.vue";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("AppArchitecture", AppArchitecture);
    app.component("ChunkPlayground", ChunkPlayground);
    app.component("EmbeddingMap", EmbeddingMap);
    app.component("HybridDemo", HybridDemo);
    app.component("PipelineFlow", PipelineFlow);
    app.component("PromptDemo", PromptDemo);
    app.component("RerankDemo", RerankDemo);
    app.component("TenantDemo", TenantDemo);
    app.component("WhyRag", WhyRag);
  },
} satisfies Theme;
