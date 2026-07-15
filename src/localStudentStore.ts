import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, '..', '.local');
const dataPath = path.join(dataDir, 'students.json');

export interface PersistedStudent {
  id: string;
  name: string;
  region: string;
  city: string;
  grade: string;
  gradeStage: string;
  examGoal: string;
  englishLevel: '基础' | '一般' | '较强';
  targetScore: number;
  dailyStudyMinutes: number;
  textbookVersion: string;
  createdAt: string;
}

function ensureDir(): void {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

export function loadStudents(): PersistedStudent[] {
  try {
    if (!fs.existsSync(dataPath)) return [];
    const raw = fs.readFileSync(dataPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PersistedStudent[]) : [];
  } catch {
    return [];
  }
}

export function saveStudents(students: PersistedStudent[]): void {
  ensureDir();
  fs.writeFileSync(dataPath, JSON.stringify(students, null, 2), 'utf8');
}

export function upsertStudent(student: PersistedStudent): PersistedStudent[] {
  const list = loadStudents();
  const idx = list.findIndex((s) => s.id === student.id);
  if (idx >= 0) list[idx] = student;
  else list.push(student);
  saveStudents(list);
  return list;
}

export function deleteStudent(id: string): PersistedStudent[] {
  const list = loadStudents().filter((s) => s.id !== id);
  saveStudents(list);
  return list;
}
