CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE question_bank_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject VARCHAR(20) NOT NULL DEFAULT '数学',
  textbook_version VARCHAR(50) NOT NULL,
  grade VARCHAR(20) NOT NULL DEFAULT '初三',
  chapter_code VARCHAR(50) NOT NULL,
  chapter_name VARCHAR(100) NOT NULL,
  topic_code VARCHAR(50) NOT NULL,
  topic_name VARCHAR(100) NOT NULL,
  question_type VARCHAR(100) NOT NULL,
  difficulty VARCHAR(20) NOT NULL,
  question_stem TEXT NOT NULL,
  question_options JSONB NOT NULL DEFAULT '[]',
  standard_answer TEXT NOT NULL,
  solution_steps JSONB NOT NULL,
  teacher_hint TEXT,
  student_hint TEXT,
  common_misconceptions JSONB NOT NULL DEFAULT '[]',
  exam_relevance VARCHAR(30) NOT NULL DEFAULT 'high',
  is_high_frequency BOOLEAN NOT NULL DEFAULT TRUE,
  source VARCHAR(100) NOT NULL DEFAULT 'internal',
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_question_bank_items_lookup
  ON question_bank_items(subject, textbook_version, grade, chapter_code, difficulty);

CREATE TABLE question_bank_knowledge_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES question_bank_items(id) ON DELETE CASCADE,
  knowledge_point_code VARCHAR(50) NOT NULL,
  knowledge_point_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_question_bank_knowledge_points_question_id
  ON question_bank_knowledge_points(question_id);

CREATE INDEX idx_question_bank_knowledge_points_name
  ON question_bank_knowledge_points(knowledge_point_name);

CREATE TABLE question_bank_error_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES question_bank_items(id) ON DELETE CASCADE,
  error_tag_code VARCHAR(50) NOT NULL,
  error_tag_name VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_question_bank_error_tags_question_id
  ON question_bank_error_tags(question_id);

CREATE INDEX idx_question_bank_error_tags_name
  ON question_bank_error_tags(error_tag_name);

CREATE TABLE question_bank_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_group_code VARCHAR(50) NOT NULL,
  question_id UUID NOT NULL REFERENCES question_bank_items(id) ON DELETE CASCADE,
  variant_level VARCHAR(20) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_question_bank_variants_group_code
  ON question_bank_variants(variant_group_code, variant_level);
