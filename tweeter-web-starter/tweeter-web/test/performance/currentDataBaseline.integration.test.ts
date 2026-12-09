/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { it } from "@jest/globals";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { DynamoDBClient } from "../../../tweeter-server/node_modules/@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, DeleteCommand, GetCommand }
  from "../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import type { ScanCommandOutput } from "../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import { ServerFacade } from "../../src/model/net/ServerFacade";

// Explicit invocation only. Uses existing @jp and its real login; no fixture seeding.
// Do not follow/unfollow @jp or run other baseline instances during this run.
// Recovery: same command with BASELINE_CLEANUP_ONLY=true (password not required).
// Recovery journal contains the issued session token until cleanup succeeds.
it("measures the approved current-data API baseline and removes only this run's records", async () => {
  assert.equal(process.env.RUN_CURRENT_DATA_BASELINE, "true", "Explicit baseline opt-in required");
  const cleanupOnly = process.env.BASELINE_CLEANUP_ONLY === "true";
  assert.ok(cleanupOnly || process.env.JP_PASSWORD, "Supply JP_PASSWORD locally using the secure launcher");
  const alias = "@jp";
  const region = "us-east-2";
  const tables = {
    story: "tweeter-server-StoryTable-HX1SFT2TSQH6",
    feed: "tweeter-server-FeedTable-1IV72SB7R717J",
    sessions: "tweeter-server-AuthTokenTable-1SYRKWUL78X2E",
    follows: "follows",
  };
  const journalPath = join(homedir(), ".tweeter-current-data-baseline.json");
  const reportPath = resolve("test/performance/current-data-baseline.results.json");
  type Journal = { marker: string; token?: string; complete: boolean };
  let journal: Journal;
  if (cleanupOnly) {
    journal = JSON.parse(readFileSync(journalPath, "utf8"));
    assert.match(journal.marker, /^m4b-baseline:[0-9a-f-]{36}:$/);
  } else {
    assert.ok(!existsSync(journalPath) || JSON.parse(readFileSync(journalPath, "utf8")).complete === true,
      "Incomplete recovery journal exists; run cleanup-only before starting another baseline");
    journal = { marker: `m4b-baseline:${randomUUID()}:`, complete: false };
  }
  function saveJournal() {
    writeFileSync(journalPath, JSON.stringify(journal), { mode: 0o600 });
  }
  saveJournal();
  const raw = new DynamoDBClient({ region, maxAttempts: 8 });
  const db = DynamoDBDocumentClient.from(raw);
  const api = new ServerFacade();
  const samples: { operation: string; sample: number; phase: string; ms: number;
    success: boolean; returnedItems?: number; hasMore?: boolean }[] = [];
  const report: Record<string, unknown> = {
    startedAt: new Date().toISOString(), alias, region, feedPageSize: 10,
    mode: cleanupOnly ? "cleanup-only" : "measurement", measurementsComplete: false, cleanupVerified: false,
    apiBaseUrl: "https://we8tshfgt5.execute-api.us-east-2.amazonaws.com/prod",
    boundary: "Immediately before ServerFacade invocation through resolution/rejection, including network, backend, JSON decoding and facade mapping; excludes setup/login/pacing/cleanup",
    scenario: "Sequential current-data @jp; six first-page feed reads before six marked posts; page size 10; five-second gaps",
    limitations: ["Initial does not prove cold start; repeats do not prove warm execution",
      "API timing is not browser-visible timing", "Small sample and 20-follower scenario cannot establish 10k-follower performance",
      "No automatic API retries; backend SDK retries remain inside timing", "Relationships must remain stable during the run"],
    samples,
  };
  function saveReport() {
    // Report I/O must never prevent the finally block from cleaning up live records.
    try {
      mkdirSync(resolve("test/performance"), { recursive: true });
      writeFileSync(cleanupOnly ? reportPath.replace('.results.json', '.cleanup.results.json') : reportPath,
        JSON.stringify(report, null, 2) + "\n");
    } catch {
      report.reportWriteFailed = true;
      console.warn("Could not save the timing report; cleanup will still run. Console samples remain available.");
    }
  }
  async function followerCount() {
    let start: Record<string, unknown> | undefined;
    let count = 0;
    let scanned = 0;
    do {
      const page: ScanCommandOutput = await db.send(new ScanCommand({ TableName: tables.follows, ConsistentRead: true,
        FilterExpression: "followee_handle = :a", ExpressionAttributeValues: { ":a": alias },
        Select: "COUNT", ExclusiveStartKey: start }));
      count += page.Count ?? 0;
      scanned += page.ScannedCount ?? 0;
      start = page.LastEvaluatedKey;
      if (start) await delay(1500);
    } while (start);
    return { followers: count, scannedRelationships: scanned };
  }
  async function timed<T>(operation: string, sample: number, call: () => Promise<T>): Promise<T> {
    await delay(5000);
    const start = performance.now();
    let success = false;
    try { const result = await call(); success = true; return result; }
    finally {
      samples.push({ operation, sample, phase: sample === 1 ? "initial" : "repeat",
        ms: performance.now() - start, success });
      saveReport();
      const latest = samples[samples.length - 1];
      console.log(`${operation} ${sample}/6: ${latest.ms.toFixed(1)} ms (${success ? "success" : "failed"})`);
    }
  }
  async function cleanup() {
    const deletedRows: Record<string, number> = {};
    // Scan only for this unpredictable run marker; do not clear whole partitions.
    // Feed scan covers partial delivery and recipients beyond the preflight snapshot.
    for (const table of [tables.story, tables.feed]) {
      console.log(`Checking run-owned ${table === tables.story ? "story" : "feed"} records for cleanup...`);
      deletedRows[table] = 0;
      let start: Record<string, unknown> | undefined;
      do {
        await delay(1500);
        const page: ScanCommandOutput = await db.send(new ScanCommand({ TableName: table, ConsistentRead: true,
          FilterExpression: "begins_with(#s.#p, :marker) AND #s.#u.#a = :author",
          ExpressionAttributeNames: { "#s": "status", "#p": "post", "#u": "user", "#a": "alias" },
          ExpressionAttributeValues: { ":marker": journal.marker, ":author": alias },
          ProjectionExpression: "owner_alias, status_key", ExclusiveStartKey: start }));
        for (const row of page.Items ?? []) {
          await delay(1500);
          await db.send(new DeleteCommand({ TableName: table,
            Key: { owner_alias: row.owner_alias, status_key: row.status_key },
            ConditionExpression: "begins_with(#s.#p, :marker) AND #s.#u.#a = :author",
            ExpressionAttributeNames: { "#s": "status", "#p": "post", "#u": "user", "#a": "alias" },
            ExpressionAttributeValues: { ":marker": journal.marker, ":author": alias } }));
          deletedRows[table]++;
          if (deletedRows[table] % 25 === 0) console.log(`Removed ${deletedRows[table]} run-owned rows from this table...`);
        }
        start = page.LastEvaluatedKey;
      } while (start);
      // Separate full verification pass, strongly consistent; never print post bodies.
      let remaining = 0;
      do {
        await delay(1500);
        const page: ScanCommandOutput = await db.send(new ScanCommand({ TableName: table, ConsistentRead: true,
          FilterExpression: "begins_with(#s.#p, :marker) AND #s.#u.#a = :author",
          ExpressionAttributeNames: { "#s": "status", "#p": "post", "#u": "user", "#a": "alias" },
          ExpressionAttributeValues: { ":marker": journal.marker, ":author": alias },
          Select: "COUNT", ExclusiveStartKey: start }));
        remaining += page.Count ?? 0;
        start = page.LastEvaluatedKey;
      } while (start);
      assert.equal(remaining, 0, "Run-owned status rows remain after cleanup");
      console.log(`Cleanup verified: ${deletedRows[table]} run-owned rows removed from this table`);
    }
    if (journal.token) {
      await delay(1500);
      await db.send(new DeleteCommand({ TableName: tables.sessions, Key: { token: journal.token },
        ConditionExpression: "attribute_not_exists(#t) OR userAlias = :a",
        ExpressionAttributeNames: { "#t": "token" }, ExpressionAttributeValues: { ":a": alias } }));
      const check = await db.send(new GetCommand({ TableName: tables.sessions,
        Key: { token: journal.token }, ConsistentRead: true, ProjectionExpression: "userAlias" }));
      assert.equal(check.Item, undefined, "Run session remains after cleanup");
      delete journal.token;
    }
    journal.complete = true;
    saveJournal();
    report.cleanupDeletedRows = deletedRows;
  }
  try {
    if (!cleanupOnly) {
      saveReport();
      report.before = await followerCount();
      assert.equal((report.before as { followers: number }).followers, 20,
        "Approved scenario changed: expected 20 followers");
      const [user, token] = await api.login({ alias, password: process.env.JP_PASSWORD! });
      // Journal before any posts. Login response loss can leave an unknown session.
      journal.token = token.token;
      saveJournal();
      assert.equal(user.alias, alias);
      console.log("Login complete. Measuring six first-page feed calls, then six posts; five-second gaps.");
      for (let i = 1; i <= 6; i++) {
        const [items, hasMore] = await timed("feed", i, () => api.loadMoreFeedItems({
          token: token.token, userAlias: alias, pageSize: 10, lastItem: null }));
        Object.assign(samples[samples.length - 1], { returnedItems: items.length, hasMore });
        saveReport();
      }
      for (let i = 1; i <= 6; i++) {
        await timed("post", i, () => api.postStatus({ token: token.token,
          newStatus: { post: `${journal.marker} sample ${i}`, user: user.dto, timestamp: Date.now() } }));
      }
      report.after = await followerCount();
      report.measurementsComplete = true;
    }
  } catch (error) {
    // Do not serialize arbitrary errors: requests or SDK errors may contain secrets.
    report.measurementsComplete = false;
    report.failure = error instanceof Error ? error.name : "UnknownError";
    throw error;
  } finally {
    report.measurementPhaseEndedAt = new Date().toISOString();
    saveReport();
    try { await cleanup(); report.cleanupVerified = true; }
    catch (error) { report.cleanupVerified = false; throw error; }
    finally {
      report.finishedAt = new Date().toISOString();
      report.summary = ["feed", "post"].map(operation => {
        const all = samples.filter(s => s.operation === operation);
        const repeats = all.filter(s => s.phase === "repeat" && s.success).map(s => s.ms).sort((a,b) => a-b);
        const middle = Math.floor(repeats.length / 2);
        return { operation, attempted: all.length, successful: all.filter(s => s.success).length,
          successfulUnder1000ms: all.filter(s => s.success && s.ms < 1000).length,
          repeatMinMs: repeats[0] ?? null, repeatMaxMs: repeats[repeats.length - 1] ?? null,
          repeatMedianMs: repeats.length ? (repeats.length % 2 ? repeats[middle] : (repeats[middle - 1] + repeats[middle]) / 2) : null };
      });
      // Cleanup-only preserves the original measurement report.
      saveReport();
      console.log(cleanupOnly ? "Baseline cleanup verified" : `Baseline report saved: ${reportPath}`);
      raw.destroy();
    }
  }
}, 900000);
