export interface StudentMemoryProfile {
  name: string;
  region: string;
  city: string;
  gradeStage: string;
  examGoal: string;
  englishLevel: '基础' | '一般' | '较强';
  targetScore: number;
  dailyStudyMinutes: number;
  textbookVersion: string;
  promptContext: string;
}

export const defaultStudentMemory: StudentMemoryProfile = {
  name: '小林',
  region: '辽宁锦州',
  city: '锦州',
  gradeStage: '开学初三',
  examGoal: '贴合辽宁锦州地区中考英语要求',
  englishLevel: '一般',
  targetScore: 105,
  dailyStudyMinutes: 45,
  textbookVersion: '辽宁锦州中考适配英语陪练版',
  promptContext:
    '学生为辽宁锦州地区、开学即将进入初三，目标是贴合当地中考英语要求。后续分析、讲解和出题要优先贴近辽宁地区初中英语常见题型、难度梯度、阅读与语法考法，避免偏离本地中考场景。',
};
