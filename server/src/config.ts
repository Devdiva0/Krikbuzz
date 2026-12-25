import fs from 'node:fs';
import path from 'node:path';

function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export interface Config {
  port: number;
  jwtSecret: string;
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  databaseUrl: string | undefined;
  sqlitePath: string;
  redisUrl: string | undefined;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  aiProvider: string;
  geminiApiKey: string | undefined;
  geminiModel: string;
  groqApiKey: string | undefined;
  groqModel: string;
  openrouterApiKey: string | undefined;
  openrouterModel: string;
  openaiApiKey: string | undefined;
  openaiModel: string;
}

export const DEFAULT_JWT_SECRET = 'krikbuzz-dev-secret-change-in-prod';
export const DEFAULT_ADMIN_PASSWORD = 'Admin@123';

const FORBIDDEN_PROD_SECRETS = new Set([
  DEFAULT_JWT_SECRET,
  DEFAULT_ADMIN_PASSWORD,
  'change-this-in-production-krikbuzz-secret',
  'krikbuzz-prod-secret',
  'secret',
  'changeme',
]);

function isWeakOrPlaceholder(val: string | undefined, minLen: number): boolean {
  if (!val || val.length < minLen) return true;
  const lower = val.toLowerCase();
  if (FORBIDDEN_PROD_SECRETS.has(val) || FORBIDDEN_PROD_SECRETS.has(lower)) return true;
  if (lower.startsWith('change-this') || lower.startsWith('replace-with')) return true;
  return false;
}

export function getConfig(): Config {
  const isProd = process.env.NODE_ENV === 'production';
  const jwtSecret = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
  const adminPassword = process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;

  if (isProd) {
    if (isWeakOrPlaceholder(process.env.JWT_SECRET, 16)) {
      throw new Error(
        '[config] Refusing to start in production with missing, example/placeholder, or short JWT_SECRET (min 16 chars).'
      );
    }
    if (isWeakOrPlaceholder(process.env.ADMIN_PASSWORD, 10)) {
      throw new Error(
        '[config] Refusing to start in production with missing, example/placeholder, or weak ADMIN_PASSWORD (min 10 chars).'
      );
    }
  }

  return {
    port: Number(process.env.PORT || 3001),
    jwtSecret,
    adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
    adminPassword,
    adminName: process.env.ADMIN_NAME || 'Match Referee',
    databaseUrl: process.env.DATABASE_URL || undefined,
    sqlitePath: process.env.SQLITE_PATH || './data/krikbuzz.db',
    redisUrl: process.env.REDIS_URL || undefined,
    simulatorEnabled: process.env.SIMULATOR_ENABLED !== 'false',
    simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2500)),
    aiProvider: process.env.AI_PROVIDER || 'auto',
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    groqApiKey: process.env.GROQ_API_KEY || undefined,
    groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
    openrouterApiKey: process.env.OPENROUTER_API_KEY || undefined,
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-3.5-flash-lite',
    openaiApiKey: process.env.OPENAI_API_KEY || undefined,
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  };
}
