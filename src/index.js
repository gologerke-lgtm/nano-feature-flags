const { FeatureFlagStore, computeBucket } = require("./flags");
const { createFlagServer } = require("./server");

module.exports = {
  FeatureFlagStore,
  computeBucket,
  createFlagServer
};
