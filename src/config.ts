import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(parsed) ? parsed : fallback;
};

/** Extra request fields switch long "thinking" off or down: Genie's steps are small and people are waiting. */
const PROVIDERS: Record<string, { url: string; key: string; extra?: (model: string) => Record<string, unknown> }> = {
  openrouter: { url: "https://openrouter.ai/api/v1", key: "OPENROUTER_API_KEY", extra: () => ({ reasoning: { enabled: false }, provider: { sort: "throughput" } }) },
  nvidia: { url: "https://integrate.api.nvidia.com/v1", key: "NVIDIA_API_KEY", extra: () => ({ chat_template_kwargs: { enable_thinking: false } }) },
  groq: { url: "https://api.groq.com/openai/v1", key: "GROQ_API_KEY", extra: (model) => ({ reasoning_effort: model.startsWith("qwen/") ? "none" : "low" }) },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai", key: "GEMINI_API_KEY", extra: () => ({ reasoning_effort: "low" }) },
  orcarouter: { url: "https://api.orcarouter.ai/v1", key: "ORCAROUTER_API_KEY" },
  custom: { url: "", key: "LLM_API_KEY" },
};

export interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** USD per million tokens. Used only when the provider does not report the cost itself. */
  priceIn: number;
  priceOut: number;
  extra?: Record<string, unknown>;
}

/** "openrouter:qwen/qwen4-35b-a3b" to a config. Null when the provider is unknown or its key is missing. */
export function modelConfig(spec: string): LlmConfig | null {
  const cut = spec.indexOf(":");
  const provider = spec.slice(0, cut).trim().toLowerCase();
  const model = spec.slice(cut + 1).trim();
  const known = PROVIDERS[provider];
  const apiKey = known && (env[known.key]?.trim() || (env.LLM_PROVIDER?.trim().toLowerCase() === provider ? env.LLM_API_KEY?.trim() : ""));
  const baseUrl = (provider === "custom" ? env.LLM_BASE_URL?.trim() : "") || known?.url;
  if (!known || !model || !apiKey || !baseUrl) {
    console.warn(`Skipping model "${spec}": ${known ? `${known.key} or the address is missing` : "unknown provider"}.`);
    return null;
  }
  return { provider, baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model, priceIn: num(env.LLM_PRICE_IN, 0), priceOut: num(env.LLM_PRICE_OUT, 0), extra: known.extra?.(model) };
}

/** Models in the order they are tried. Empty means the rules engine. */
function llmChain(): LlmConfig[] {
  const specs = env.LLM_MODELS?.split(",") ?? (env.LLM_PROVIDER && env.LLM_MODEL ? [`${env.LLM_PROVIDER}:${env.LLM_MODEL}`] : []);
  return specs.filter((s) => s.trim()).map(modelConfig).filter((c) => c !== null);
}

function stageSeconds(): [number, number, number, number] {
  const parts = (env.SIM_STAGE_SECONDS ?? "").split(",").map(Number);
  return parts.length === 4 && parts.every((p) => p > 0) ? (parts as [number, number, number, number]) : [45, 45, 60, 60];
}

export const config = {
  port: num(env.PORT, 8080),
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${num(env.PORT, 8080)}`).replace(/\/$/, ""),
  production: env.NODE_ENV === "production",
  databaseUrl: env.DATABASE_URL || null,
  pgliteDir: env.PGLITE_DIR || ".data/pg",
  dataDir: env.DATA_DIR || "data",
  llm: llmChain(),
  simStageSeconds: stageSeconds(),
  confirmationTtlSeconds: num(env.CONFIRMATION_TTL_SECONDS, 600),
  /** Orders above this always need a second, separate confirmation. */
  highValueThreshold: 2000,
  sessionTtlDays: 30,
  mcpTokenTtlDays: 90,
};
