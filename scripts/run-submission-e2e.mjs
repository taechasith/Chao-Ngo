/* global fetch */
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import process from "node:process";
import { setTimeout } from "node:timers/promises";

const fixture = await mkdtemp(join(tmpdir(), "chao-submission-e2e-"));
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const server = createServer();
await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
const port = server.address().port;
await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
const origin = `http://127.0.0.1:${port}`;
const secret = randomBytes(32).toString("hex");
const env = { ...process.env, WRANGLER_SEND_METRICS: "false",
  WRANGLER_REGISTRY_PATH: join(fixture, "registry"), WRANGLER_LOG_PATH: join(fixture, "wrangler.log") };

function run(file, args, options = {}) {
  const result = spawnSync(process.execPath, [file, ...args], { env, stdio: "inherit", ...options });
  if (result.status !== 0) throw new Error(`Local QA command failed (${result.status ?? result.signal ?? "unknown"})`);
}

let dev;
try {
  const cookies = {};
  const now = Date.now();
  const notice = await readFile("lib/server/research-consent-copy.ts", "utf8");
  const consent = /const consentVersion = "([\w.-]+)"/.exec(notice)?.[1];
  const dataNotice = /const dataNoticeVersion = "([\w.-]+)"/.exec(notice)?.[1];
  if (!consent || !dataNotice) throw new Error("Cannot resolve test consent versions.");
  const sql = ["UPDATE app_metadata SET value='true' WHERE key='research_collection_enabled';"];
  for (const scenario of ["with-ai", "without-ai"]) {
    const id = `submission-qa-${scenario}`;
    const token = randomUUID();
    sql.push(
      `INSERT INTO "user"(id,name,email,emailVerified,createdAt,updatedAt) VALUES ('${id}','Submission QA','${id}@example.test',1,${now},${now});`,
      `INSERT INTO session(id,token,userId,expiresAt,createdAt,updatedAt) VALUES ('${id}','${token}','${id}',${now + 3600000},${now},${now});`,
      `INSERT INTO questionnaire_sessions(id,user_id,questionnaire_id,completed_at) SELECT '${id}-pretest','${id}',id,CURRENT_TIMESTAMP FROM questionnaires WHERE questionnaire_key='pretest:subgame-ka-fintech' AND published=1;`,
      `INSERT INTO consent_records(id,user_id,consent_version,data_notice_version,research_participation,ai_chat_upload_consent) VALUES ('${id}','${id}','${consent}','${dataNotice}',1,0);`,
    );
    cookies[scenario] = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
  }
  const seed = join(fixture, "seed.sql");
  const cookieFile = join(fixture, "cookies.json");
  const envFile = join(fixture, "qa.env");
  await Promise.all([
    writeFile(seed, sql.join("\n"), { mode: 0o600 }),
    writeFile(cookieFile, JSON.stringify(cookies), { mode: 0o600 }),
    writeFile(envFile, `BETTER_AUTH_SECRET=${secret}\nBETTER_AUTH_URL=${origin}\n`, { mode: 0o600 }),
  ]);
  run(wrangler, ["d1", "migrations", "apply", "DB", "--local", "--persist-to", fixture]);
  run(wrangler, ["d1", "execute", "DB", "--local", "--persist-to", fixture, "--file", seed], { stdio: "ignore" });
  dev = spawn(process.execPath, [wrangler, "dev", "--local", "--config", "dist/server/wrangler.json",
    "--persist-to", fixture, "--env-file", envFile, "--ip", "127.0.0.1", "--port", String(port)], { env, stdio: ["ignore", "ignore", "inherit"] });
  let ready = false;
  for (let attempt = 0; attempt < 60 && dev.exitCode === null; attempt++) {
    const health = await fetch(`${origin}/api/health`).catch(() => null);
    if (health?.ok) { ready = true; break; }
    await setTimeout(500);
  }
  if (!ready) throw new Error("Local Worker did not become ready.");
  run("node_modules/@playwright/test/cli.js", ["test", "--output", process.env.CHAO_E2E_OUTPUT ?? "test-results"], {
    env: { ...env, CHAO_E2E_ORIGIN: origin, CHAO_E2E_COOKIES: cookieFile },
  });
} finally {
  if (dev && dev.exitCode === null) {
    const stopped = new Promise(resolve => dev.once("exit", resolve));
    dev.kill();
    await Promise.race([stopped, setTimeout(5000)]);
  }
  await rm(fixture, { recursive: true, force: true });
}
