import { assertUnchanged, optionsFrom } from "./deployed-release.mjs";

/** Fails the run as "staging changed" when a deploy landed mid-run (#3063). */
export default async function globalTeardown(config) {
  const { sha, ...options } = optionsFrom(config);
  await assertUnchanged(sha, options);
}
