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
  gradeStage: '初中',
  examGoal: '贴合辽宁中考英语要求',
  englishLevel: '一般',
  targetScore: 105,
  dailyStudyMinutes: 45,
  textbookVersion: '辽宁中考英语适配版',
  promptContext:
    '学生来自辽宁锦州，目标是贴合当地中考英语场景训练。后续分析、讲解和出题要优先贴近辽宁地区初中英语常见题型、难度梯度、阅读理解与语法考法，避免偏离本地考试场景。',
};
