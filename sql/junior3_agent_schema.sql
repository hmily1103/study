CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(50),
  grade VARCHAR(20) NOT NULL DEFAULT '初三',
  region VARCHAR(50),
  textbook_version VARCHAR(50),
  math_level VARCHAR(20),
  target_score INT,
  daily_study_minutes INT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE student_subject_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject VARCHAR(20) NOT NULL,
  level VARCHAR(20),
  recent_score DECIMAL(5,2),
  target_score DECIMAL(5,2),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_student_subject_profiles_student_id
  ON student_subject_profiles(student_id);

CREATE TABLE student_strategy_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
  preferred_explanation_style VARCHAR(30) NOT NULL DEFAULT 'guided',
  preferred_difficulty_start VARCHAR(20) NOT NULL DEFAULT 'basic',
  hint_tolerance_level VARCHAR(20) NOT NULL DEFAULT 'medium',
  full_solution_dependency_score INT NOT NULL DEFAULT 0,
  hint_absorption_score INT NOT NULL DEFAULT 0,
  difficulty_readiness_score INT NOT NULL DEFAULT 0,
  practice_confidence_level VARCHAR(20) NOT NULL DEFAULT 'medium',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  session_type VARCHAR(30) NOT NULL,
  source_type VARCHAR(20) NOT NULL,
  current_stage VARCHAR(30) NOT NULL DEFAULT 'created',
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sessions_student_id_status
  ON sessions(student_id, status, updated_at DESC);

CREATE TABLE question_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject VARCHAR(20) NOT NULL DEFAULT '数学',
  original_question_text TEXT,
  original_image_url TEXT,
  normalized_question_text TEXT,
  question_type VARCHAR(50),
  knowledge_points JSONB NOT NULL DEFAULT '[]',
  difficulty VARCHAR(20),
  likely_stuck_points JSONB NOT NULL DEFAULT '[]',
  explanation_stage VARCHAR(20) NOT NULL DEFAULT 'guided',
  explanation_content JSONB NOT NULL,
  answer_reference JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_question_analyses_student_id
  ON question_analyses(student_id, created_at DESC);

CREATE TABLE practice_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_id UUID NOT NULL REFERENCES question_analyses(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  difficulty VARCHAR(20),
  variant_type VARCHAR(30),
  answer_reference JSONB,
  explanation JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_practice_questions_analysis_id
  ON practice_questions(analysis_id);

CREATE TABLE practice_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_question_id UUID NOT NULL REFERENCES practice_questions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  answer_text TEXT,
  result VARCHAR(20) NOT NULL,
  confidence_level VARCHAR(20),
  submitted_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_practice_attempts_student_id
  ON practice_attempts(student_id, submitted_at DESC);

CREATE TABLE wrong_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  analysis_id UUID NOT NULL REFERENCES question_analyses(id) ON DELETE CASCADE,
  primary_knowledge_point VARCHAR(100) NOT NULL,
  error_reason VARCHAR(100),
  retry_result VARCHAR(20),
  is_repeated BOOLEAN NOT NULL DEFAULT FALSE,
  mastery_status VARCHAR(20) NOT NULL DEFAULT 'weak',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_wrong_questions_student_id
  ON wrong_questions(student_id, created_at DESC);

CREATE TABLE weak_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  knowledge_point VARCHAR(100) NOT NULL,
  subject VARCHAR(20) NOT NULL DEFAULT '数学',
  wrong_count INT NOT NULL DEFAULT 0,
  practice_count INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  mastery_level VARCHAR(20) NOT NULL DEFAULT 'low',
  last_wrong_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, subject, knowledge_point)
);

CREATE INDEX idx_weak_points_student_id
  ON weak_points(student_id, mastery_level, wrong_count DESC);

CREATE TABLE daily_feedbacks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  study_date DATE NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_question_count INT NOT NULL DEFAULT 0,
  unresolved_question_count INT NOT NULL DEFAULT 0,
  note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(student_id, study_date)
);

CREATE TABLE explanation_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  analysis_id UUID NOT NULL REFERENCES question_analyses(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  event_type VARCHAR(30) NOT NULL,
  event_value VARCHAR(100),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_explanation_events_student_id
  ON explanation_events(student_id, created_at DESC);

CREATE TABLE strategy_adjustment_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  knowledge_point VARCHAR(100),
  previous_strategy JSONB NOT NULL,
  new_strategy JSONB NOT NULL,
  trigger_reason VARCHAR(200) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_strategy_adjustment_logs_student_id
  ON strategy_adjustment_logs(student_id, created_at DESC);
