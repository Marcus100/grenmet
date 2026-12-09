// Test helper: import first so a test file's repository slug does not follow
// the checkout's remote. Needed by tests that go through the merge hook
// (.claude/hooks/block-dangerous-git.mjs), which names the repository itself.
// Remove once the hook's ALLOWED_REPO follows the move (cutover).
process.env.GRENMET_REPO = "Marcus100/grenmet";
