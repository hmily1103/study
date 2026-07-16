import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, '..', '.local');
const dataPath = path.join(dataDir, 'question-bank.json');

export interface BankOption {
  label: string;
  text: string;
}

export interface BankItem {
  id: string;
  stem: string;
  options: BankOption[];
  correctOption: string;
  explanation: string;
  verified?: boolean;
}

export interface QuestionBankEntry {
  id: string;
  title: string;
  questionType: string;
  difficulty: 'basic' | 'medium' | 'advanced';
  knowledgePoints: string[];
  passage: string;
  items: BankItem[];
  rawText: string;
  createdAt: string;
}

function ensureDir(): void {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

export function loadBank(): QuestionBankEntry[] {
  try {
    if (!fs.existsSync(dataPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as QuestionBankEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveBank(list: QuestionBankEntry[]): void {
  ensureDir();
  fs.writeFileSync(dataPath, JSON.stringify(list, null, 2), 'utf8');
}

export function upsertBankEntry(entry: QuestionBankEntry): QuestionBankEntry[] {
  const list = loadBank();
  const idx = list.findIndex((e) => e.id === entry.id);
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  saveBank(list);
  return list;
}

export function deleteBankEntry(id: string): QuestionBankEntry[] {
  const list = loadBank().filter((e) => e.id !== id);
  saveBank(list);
  return list;
}
