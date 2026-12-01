ALTER TABLE submissions ADD COLUMN ai_used INTEGER CHECK (ai_used IN (0, 1));
ALTER TABLE submissions ADD COLUMN ai_research_consent_version TEXT;
ALTER TABLE submissions ADD COLUMN ai_research_consented_at TEXT;

CREATE TABLE game_feedback (
  submission_id TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  subgame_id TEXT NOT NULL REFERENCES subgames(id),
  questionnaire_version TEXT NOT NULL,
  answers_json TEXT NOT NULL CHECK (json_valid(answers_json)),
  device_type TEXT NOT NULL,
  browser_family TEXT NOT NULL,
  game_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX game_feedback_case_idx ON game_feedback (subgame_id, updated_at DESC);

CREATE TABLE submission_issue_log (
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  issue TEXT NOT NULL CHECK (issue IN ('upload', 'submission')),
  error_code TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (submission_id, issue, error_code)
);
