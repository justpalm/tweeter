/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { expect, it } from "@jest/globals";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { anything, instance, mock, verify, when } from "@typestrong/ts-mockito";
import { User } from "tweeter-shared";
import { DynamoDBClient } from "../../../tweeter-server/node_modules/@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, ScanCommand, UpdateCommand }
  from "../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import { hash } from "../../../tweeter-server/node_modules/bcryptjs";
import { DynamoUserDAO } from "../../../tweeter-server/src/model/dao/dynamodb/DynamoUserDAO";
import { clearTestRecord, shouldDeleteTestData } from "../../../tweeter-server/test/helpers/liveTestData.cjs";
import { ServerFacade } from "../../src/model/net/ServerFacade";
import { PostStatusPresenter, PostStatusView } from "../../src/presenter/PostStatusPresenter";

// Explicit opt-in only; never part of npm test. Use actual table names/region
// matching ServerFacade's deployed API and AWS credentials with fixture access.
// Run exclusively/sequentially: this suite owns @integration-post-presenter-api.
// DELETE_TEST_DATA=false keeps the owned user, journaled session, and story.
// A lost login response/process exit before journaling can leave an unknown session.
// After separate live-test authorization and environment setup, from tweeter-web:
// $env:RUN_POST_STATUS_INTEGRATION = "true"
// npm run test:integration:presenter
it("logs in, posts through the presenter, displays success, and retrieves every saved detail", async () => {
  assert.equal(process.env.RUN_POST_STATUS_INTEGRATION, "true",
    "Set RUN_POST_STATUS_INTEGRATION=true to authorize this live AWS fixture test");
  const { USER_TABLE_NAME: userTable, AUTH_TOKEN_TABLE_NAME: sessionTable,
    STORY_TABLE_NAME: storyTable, FOLLOW_TABLE_NAME: followTable, AWS_REGION: region } = process.env;
  assert.ok(region?.trim() && [userTable, sessionTable, storyTable, followTable]
    .every(name => name && /^[A-Za-z0-9_.-]{3,255}$/.test(name)),
    "Set USER_TABLE_NAME, AUTH_TOKEN_TABLE_NAME, STORY_TABLE_NAME, FOLLOW_TABLE_NAME, AWS_REGION matching the API");
  const cleanup = shouldDeleteTestData();
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region, retryMode: "adaptive", maxAttempts: 12 }));
  const users = new DynamoUserDAO(userTable!, client);
  const api = new ServerFacade();
  const user = new User("Presenter", "Integration", "@integration-post-presenter-api",
    "https://example.com/integration-post-presenter-api-owned.png");
  const password = "integration-post-presenter-only-password";
  const marker = "integration-post-presenter-api:";
  const profileFixture = { tableName: userTable!, key: { alias: user.alias },
    ownerAttribute: "imageUrl", ownerValue: user.imageUrl };
  const issued = new Set<string>();
  let created = false;

  async function readStory() {
    return client.send(new QueryCommand({ TableName: storyTable!, ConsistentRead: true,
      KeyConditionExpression: "owner_alias = :owner", ExpressionAttributeValues: { ":owner": user.alias } }));
  }

  async function clearSession(token: string) {
    await clearTestRecord(client, { tableName: sessionTable!, key: { token },
      ownerAttribute: "userAlias", ownerValue: user.alias });
  }

  async function resetOwnedFixture() {
    const { Item: stored } = await client.send(new GetCommand({
      TableName: userTable!, Key: profileFixture.key, ConsistentRead: true,
    }));
    assert.ok(!stored || stored.imageUrl === user.imageUrl, "Refuse to reset another owner's profile");
    const tokens: unknown = stored?.presenterTestTokens ?? [];
    assert.ok(Array.isArray(tokens) && tokens.every(token => typeof token === "string" && /^[0-9a-f]{64}$/.test(token)),
      "Invalid presenter session journal");
    // Query again after each page of deletions until the owned partition is empty.
    for (;;) {
      const page = await readStory();
      for (const item of page.Items ?? []) {
        assert.equal(item.status?.user?.alias, user.alias, "Refuse to delete an unowned author");
        assert.ok(item.status?.post?.startsWith(marker), "Refuse to delete an unowned post");
        await client.send(new DeleteCommand({ TableName: storyTable!,
          Key: { owner_alias: user.alias, status_key: item.status_key },
          ConditionExpression: "#s.#u.#a = :author AND begins_with(#s.#p, :marker)",
          ExpressionAttributeNames: { "#s": "status", "#u": "user", "#a": "alias", "#p": "post" },
          ExpressionAttributeValues: { ":author": user.alias, ":marker": marker } }));
      }
      if (!page.Items?.length) break; // Strongly consistent verification of cleanup.
    }
    for (const token of tokens as string[]) await clearSession(token);
    // Keep the journal/profile until status/session cleanup has been verified.
    await clearTestRecord(client, profileFixture);
  }

  try {
    // Refuse to post to any follower feeds: this test owns only its author/story.
    // The reserved fixture must not be used/followed concurrently.
    let after: Record<string, unknown> | undefined;
    do {
      const page = await client.send(new ScanCommand({ TableName: followTable!, ConsistentRead: true,
        FilterExpression: "followee_handle = :author", ExpressionAttributeValues: { ":author": user.alias },
        ExclusiveStartKey: after }));
      assert.equal(page.Items?.length ?? 0, 0, "Presenter fixture must have no followers");
      after = page.LastEvaluatedKey;
    } while (after);
    await resetOwnedFixture();
    assert.equal(await users.createUser(user, await hash(password, 10)), true);
    created = true;
    const [profile, authToken] = await api.login({ alias: user.alias, password });
    issued.add(authToken.token);
    assert.match(authToken.token, /^[0-9a-f]{64}$/);
    try {
      await client.send(new UpdateCommand({ TableName: userTable!, Key: profileFixture.key,
        UpdateExpression: "SET presenterTestTokens = list_append(if_not_exists(presenterTestTokens, :empty), :tokens)",
        ConditionExpression: "imageUrl = :owner",
        ExpressionAttributeValues: { ":empty": [], ":tokens": [authToken.token], ":owner": user.imageUrl } }));
    } catch (error) {
      await clearSession(authToken.token); // Never intentionally retain an unjournaled session.
      throw error;
    }
    expect(profile.dto).toEqual(user.dto);
    const view = mock<PostStatusView>();
    when(view.displayInfoMessage(anything(), anything())).thenReturn("posting-toast");
    const presenter = new PostStatusPresenter(instance(view));
    const post = `${marker}${randomUUID()} Hello from Milestone 4B!\nhttps://example.com/status`;
    await delay(1500); // Pace requests to the existing low-capacity tables.
    await presenter.submitPost(post, profile, authToken);
    verify(view.displayErrorMessage(anything())).never();
    verify(view.displayInfoMessage("Successfully Posted!", 2000)).once();
    verify(view.setPost("")).once();
    verify(view.deleteMessage("posting-toast")).once();
    verify(view.setIsLoading(false)).once();

    await delay(1500);
    const [story, hasMore] = await api.loadMoreStoryItems({ token: authToken.token,
      userAlias: profile.alias, pageSize: 10, lastItem: null });
    expect(hasMore).toBe(false);
    expect(story).toHaveLength(1);
    const saved = story[0];
    expect(saved.post).toBe(post);
    expect(saved.user.dto).toEqual(user.dto); // All stored author fields.
    expect(Number.isSafeInteger(saved.timestamp)).toBe(true);
    expect(saved.timestamp).toBeGreaterThanOrEqual(authToken.timestamp);
    // The backend assigns the posting timestamp; do not equate it to Date.now()
    // from the presenter. Compare every returned DTO field with persisted data.
    const stored = await readStory();
    expect(stored.LastEvaluatedKey).toBeUndefined();
    expect(stored.Items).toHaveLength(1);
    expect(saved.dto).toEqual(stored.Items![0].status);
  } finally {
    try {
      if (cleanup) {
        for (const token of issued) await clearSession(token);
        if (created) await resetOwnedFixture();
      } else if (created) {
        console.log(`KEPT: ${user.alias}, journaled session, and owned story; next run resets them`);
      }
    } finally { client.destroy(); }
  }
}, 120000);
