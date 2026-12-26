import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");

const env = process.env;
const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(parsed) ? parsed : fallback;
};

const PROVIDER_URLS: Record<string, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

export interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  priceIn: number;
  priceOut: number;
}

function llmConfig(): LlmConfig | null {
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  if (!provider) return null;
  const baseUrl = env.LLM_BASE_URL?.trim() || PROVIDER_URLS[provider];
  if (!baseUrl || !env.LLM_API_KEY || !env.LLM_MODEL) {
    console.warn("LLM_PROVIDER is set but LLM_API_KEY, LLM_MODEL or the base URL is missing. Using the rules engine.");
    return null;
  }
  return {
    provider,
    baseUrl: baseUrl.replace(/\/$/, ""),
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    priceIn: num(env.LLM_PRICE_IN, 0),
    priceOut: num(env.LLM_PRICE_OUT, 0),
  };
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
  llm: llmConfig(),
  simStageSeconds: stageSeconds(),
  confirmationTtlSeconds: num(env.CONFIRMATION_TTL_SECONDS, 600),
  /** Orders above this always need a second, separate confirmation. */
  highValueThreshold: 2000,
  sessionTtlDays: 30,
  mcpTokenTtlDays: 90,
};
