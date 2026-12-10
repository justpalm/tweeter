/** @jest-environment node */
// AI-assisted: see AI-ATTRIBUTION.md
import { expect, it } from "@jest/globals";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { instance, mock, verify } from "@typestrong/ts-mockito";
import { User } from "tweeter-shared";
import { DynamoDBClient } from "../../../tweeter-server/node_modules/@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "../../../tweeter-server/node_modules/@aws-sdk/lib-dynamodb";
import { hash } from "../../../tweeter-server/node_modules/bcryptjs";
import { DynamoUserDAO } from "../../../tweeter-server/src/model/dao/dynamodb/DynamoUserDAO";
import { clearTestRecord, shouldDeleteTestData } from "../../../tweeter-server/test/helpers/liveTestData.cjs";
import { ServerFacade } from "../../src/model/net/ServerFacade";
import { PostStatusPresenter, PostStatusView } from "../../src/presenter/PostStatusPresenter";

// Live AWS test: set RUN_POST_STATUS_INTEGRATION=true and matching region/table names.
// Run: npm run test:integration:presenter. DELETE_TEST_DATA=false retains this run's fixtures.
it("logs in, posts through the presenter, displays success, and finds the status in the story", async () => {
  assert.equal(process.env.RUN_POST_STATUS_INTEGRATION, "true", "Set RUN_POST_STATUS_INTEGRATION=true");
  const { USER_TABLE_NAME: users, AUTH_TOKEN_TABLE_NAME: sessions,
    STORY_TABLE_NAME: stories, AWS_REGION: region } = process.env;
  assert.ok(users && sessions && stories && region, "Set user/session/story table names and AWS_REGION");
  const cleanup = shouldDeleteTestData();
  const id = randomUUID();
  const user = new User("Presenter", "Integration", `@presenter-${id}`, `https://example.com/${id}.png`);
  const password = `presenter-${id}`;
  const post = `Milestone 4B integration test: ${id}`;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
  const api = new ServerFacade();
  let created = false;
  let token: string | undefined;
  try {
    // Provision a unique account so this test can authenticate against the live API.
    created = await new DynamoUserDAO(users, client).createUser(user, await hash(password, 10));
    assert.ok(created, "Temporary user alias already exists");

    // 1. Log in through the real server facade and retain the issued session.
    const [profile, authToken] = await api.login({ alias: user.alias, password });
    token = authToken.token;

    // 2. Post through the presenter; only the view is mocked, so service and API calls are real.
    const view = mock<PostStatusView>();
    await new PostStatusPresenter(instance(view)).submitPost(post, profile, authToken);

    // 3. Verify the presenter displayed the required success message.
    verify(view.displayInfoMessage("Successfully Posted!", 2000)).once();

    // 4. Retrieve the story and verify the posted text, author, and server-generated timestamp.
    const [story] = await api.loadMoreStoryItems({ token, userAlias: user.alias, pageSize: 10, lastItem: null });
    expect(story).toHaveLength(1);
    expect(story[0].dto).toEqual({ post, user: user.dto, timestamp: expect.any(Number) });
    expect(story[0].timestamp).toBeGreaterThanOrEqual(authToken.timestamp); // Server assigns the timestamp.
  } finally {
    try {
      // Remove only this test's records by default; DELETE_TEST_DATA=false retains them for inspection.
      if (cleanup && created) {
        const { Items = [] } = await client.send(new QueryCommand({ TableName: stories,
          ConsistentRead: true, KeyConditionExpression: "owner_alias = :owner",
          ExpressionAttributeValues: { ":owner": user.alias } }));
        for (const row of Items) {
          assert.ok(row.status?.post === post && row.status?.user?.imageUrl === user.imageUrl,
            "Refuse to delete an unowned story entry");
          await clearTestRecord(client, { tableName: stories,
            key: { owner_alias: user.alias, status_key: row.status_key },
            ownerAttribute: "status", ownerValue: row.status });
        }
        if (token) await clearTestRecord(client, { tableName: sessions, key: { token },
          ownerAttribute: "userAlias", ownerValue: user.alias });
        await clearTestRecord(client, { tableName: users, key: { alias: user.alias },
          ownerAttribute: "imageUrl", ownerValue: user.imageUrl });
      } else if (created) {
        console.log(`KEPT: ${user.alias} and its session/story; remove manually when finished`);
      }
    } finally { client.destroy(); }
  }
}, 120000);
