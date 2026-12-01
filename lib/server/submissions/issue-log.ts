import { env } from "cloudflare:workers";

type Issue = "upload" | "submission";
type Code = "PRIVATE_STORAGE_UNAVAILABLE" | "PRIVATE_STORAGE_INTEGRITY_FAILED" | "DATABASE_BUSY";

export async function recordSubmissionIssue(submissionId: string, userId: string, issue: Issue, code: Code) {
  // Store only known error codes, never filenames, answers, exception messages or IP addresses.
  try {
    await env.DB.prepare(`INSERT INTO submission_issue_log (submission_id, issue, error_code)
      SELECT id, ?, ? FROM submissions WHERE id=? AND user_id=? AND status='draft'
      ON CONFLICT(submission_id, issue, error_code) DO UPDATE SET
        occurrences=submission_issue_log.occurrences+1, last_seen_at=CURRENT_TIMESTAMP`)
      .bind(issue, code, submissionId, userId).run();
  } catch {
    console.warn("Submission issue diagnostic unavailable", { issue, code });
  }
}
