import gamePackage from "../../../../../package.json";
import { env } from "cloudflare:workers";
import { feedbackVersion, parseFeedback } from "../../../../../lib/game-feedback";
import { withD1RetryableErrorHandling } from "../../../../../lib/server/d1-overload";
import { readBoundedJson } from "../../../../../lib/server/questionnaires/request";
import { requireResearchParticipant } from "../../../../../lib/server/research-access";
import { isWithinPlayerMutationLimit } from "../../../../../lib/server/request-limits";
import { isSameOriginRequest } from "../../../../../lib/server/request-security";

type Context = { params: Promise<{ submissionId: string }> };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function clientInfo(headers: Headers) {
  const agent = headers.get("user-agent") ?? "";
  const device = /ipad|tablet|android(?!.*mobile)/i.test(agent) ? "tablet"
    : /mobile|iphone/i.test(agent) ? "mobile" : agent ? "desktop" : "unknown";
  const browser = /edg/i.test(agent) ? "Edge" : /opr\/|opera/i.test(agent) ? "Opera"
    : /firefox|fxios/i.test(agent) ? "Firefox"
    : /chrome|chromium|crios/i.test(agent) ? "Chrome" : /safari/i.test(agent) ? "Safari" : "Other";
  return { device, browser };
}

export const GET = withD1RetryableErrorHandling(async (request: Request, context: Context) => {
  const player = await requireResearchParticipant(request);
  if (player instanceof Response) return player;
  const { submissionId } = await context.params;
  const row = await env.DB.prepare(`SELECT f.answers_json FROM submissions s LEFT JOIN game_feedback f ON f.submission_id=s.id
    WHERE s.id=? AND s.user_id=?`).bind(submissionId, player.userId).first<{ answers_json: string | null }>();
  if (!row) return json({ code: "SUBMISSION_NOT_FOUND" }, 404);
  return json({ answers: row.answers_json ? JSON.parse(row.answers_json) : {} });
});

export const PUT = withD1RetryableErrorHandling(async (request: Request, context: Context) => {
  if (!isSameOriginRequest(request)) return json({ code: "CROSS_ORIGIN_REQUEST" }, 403);
  const player = await requireResearchParticipant(request);
  if (player instanceof Response) return player;
  const answers = parseFeedback(await readBoundedJson(request, 16_384));
  if (!answers) return json({ code: "INVALID_FEEDBACK" }, 400);
  if (!(await isWithinPlayerMutationLimit(player.userId, "submission-feedback", 90))) return json({ code: "REQUEST_RATE_LIMITED" }, 429);
  const { submissionId } = await context.params;
  const { device, browser } = clientInfo(request.headers);
  // Use the published game content version. Unversioned seeded cases have no release record.
  const result = await env.DB.prepare(`INSERT INTO game_feedback
    (submission_id,user_id,subgame_id,questionnaire_version,answers_json,device_type,browser_family,game_version)
    SELECT s.id,s.user_id,s.subgame_id,?,?,?,?,
      COALESCE((SELECT cv.version FROM content_versions cv JOIN subgames sg ON sg.id=s.subgame_id
        WHERE cv.content_type='game:'||sg.game_id AND cv.status='published'
        ORDER BY cv.published_at DESC,cv.rowid DESC LIMIT 1), ?)
    FROM submissions s WHERE s.id=? AND s.user_id=? AND s.status='draft'
    ON CONFLICT(submission_id) DO UPDATE SET answers_json=excluded.answers_json,updated_at=CURRENT_TIMESTAMP`)
    .bind(feedbackVersion, JSON.stringify(answers), device, browser, gamePackage.version, submissionId, player.userId).run();
  return result.meta.changes ? json({ answers }) : json({ code: "DRAFT_NOT_FOUND" }, 404);
});
