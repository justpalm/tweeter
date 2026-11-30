const assert = require("node:assert/strict");
const { StatusService } = require("../dist/model/service/StatusService.js");

const now = Date.now();
const sessionOwner = "@signed-in-user";
const requestedUser = "@another-user";
const feedPage = { items: [{ user: { alias: requestedUser }, post: "feed" }], hasMore: false };
const storyPage = { items: [{ user: { alias: requestedUser }, post: "story" }], hasMore: false };
const requestedAliases = [];

const daoFactory = {
  getAuthTokenDAO: () => ({
    getAuthToken: async (token) => ({
      token,
      userAlias: sessionOwner,
      lastActiveTimestamp: now - 1,
    }),
    updateLastActiveTimestamp: async () => true,
  }),
  getUserDAO: () => ({
    getUserByAlias: async (alias) => ({ alias }),
  }),
  getFeedDAO: () => ({
    getFeed: async (alias) => {
      requestedAliases.push(alias);
      return feedPage;
    },
  }),
  getStoryDAO: () => ({
    getStory: async (alias) => {
      requestedAliases.push(alias);
      return storyPage;
    },
  }),
};

async function main() {
  const service = new StatusService(daoFactory, () => now);

  assert.deepEqual(
    await service.loadMoreFeedItems("valid-session", requestedUser, 10, null),
    [feedPage.items, feedPage.hasMore],
  );
  assert.deepEqual(
    await service.loadMoreStoryItems("valid-session", requestedUser, 10, null),
    [storyPage.items, storyPage.hasMore],
  );
  assert.deepEqual(requestedAliases, [requestedUser, requestedUser]);

  console.log("PASS: authenticated users can load another user's feed and story");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
