import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

// Static export: every NEXT_PUBLIC_* value is read when the site is built (Next.js
// inlines literal process.env reads), so each Cloudflare Pages build sets its own.
export const env = createEnv({
  client: {
    // Canonical public address, for absolute share-preview links and the sitemap.
    NEXT_PUBLIC_SITE_URL: z
      .string()
      .url()
      .optional()
      .default("http://localhost:3002"),
    // FastAPI origin for the feedback form. Chosen at build time by next.config.ts.
    NEXT_PUBLIC_API_URL: z
      .string()
      .url()
      .optional()
      .default("http://localhost:8000"),
    // Cloudflare Turnstile public site key. Unset: no widget, no token sent.
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional().default(""),
    NEXT_PUBLIC_SENTRY_DSN: z.string().optional(),
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: z
      .string()
      .optional()
      .default("development"),
    NEXT_PUBLIC_POSTHOG_KEY: z.string().optional().default(""),
    NEXT_PUBLIC_POSTHOG_HOST: z
      .string()
      .optional()
      .default("https://us.i.posthog.com"),
  },
  runtimeEnv: {
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  },
  skipValidation: process.env.SKIP_ENV_VALIDATION === "true",
});
