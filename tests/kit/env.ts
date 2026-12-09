/**
 * The one place the kit reads the process environment (the lint rule that bans
 * `process.env` allows it in `env.ts`). Everything else takes the environment
 * as an argument, so node can test it without touching the real one.
 */
export const processEnv: Record<string, string | undefined> = process.env;
