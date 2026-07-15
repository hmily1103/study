import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface LlmRuntimeConfig {
  provider: 'openai' | 'deepseek';
  apiKey: string;
  model: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const configDir = path.join(__dirname, '..', '.local');
const configPath = path.join(configDir, 'llm-config.json');

function ensureConfigDir() {
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }
}

export function loadLlmRuntimeConfig(): LlmRuntimeConfig | null {
  try {
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LlmRuntimeConfig>;
    if (!parsed.apiKey || !parsed.model || !parsed.provider) return null;
    return {
      provider: parsed.provider === 'deepseek' ? 'deepseek' : 'openai',
      apiKey: String(parsed.apiKey),
      model: String(parsed.model),
    };
  } catch {
    return null;
  }
}

export function saveLlmRuntimeConfig(config: LlmRuntimeConfig) {
  ensureConfigDir();
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

export function clearLlmRuntimeConfig() {
  if (fs.existsSync(configPath)) {
    fs.unlinkSync(configPath);
  }
}

export function getMaskedApiKey(apiKey: string | null) {
  if (!apiKey) return null;
  if (apiKey.length <= 8) return '***';
  return `${apiKey.slice(0, 4)}***${apiKey.slice(-4)}`;
}
