import { assertServes, optionsFrom } from "./deployed-release.mjs";

/** Stops the run, untested, when staging does not serve STAGING_SHA (#3063). */
export default async function globalSetup(config) {
  const { sha, ...options } = optionsFrom(config);
  await assertServes(sha, options);
}
