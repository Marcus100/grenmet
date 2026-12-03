import { readPublicEnv } from "@barrelsgd/ui/lib/public-env";
import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { emailRenderSecretSchema } from "@/lib/email-render-secret";

export const env = createEnv({
  server: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    AUTH_API_URL: z.string().url().optional().default("http://localhost:8000"),
    AUTH_APP_URL: z.string().url().optional().default("http://localhost:3000"),
    AUTH_API_V1_STR: z.string().optional().default("/api/v1"),
    // Host-only account session for auth.barrels.gd (ADR-0017): never a Domain.
    AUTH_SESSION_COOKIE_NAME: z.string().optional().default("auth_session"),
    AUTH_ALLOWED_RETURN_HOSTS: z.string().optional().default(""),
    // Shared with the API's TRUSTED_WEB_SECRET: lets the API rate-limit mail sends per visitor.
    TRUSTED_WEB_SECRET: z.string().optional(),
    // Trusted proxies in front of this host (1 on Vercel, 2 behind Cloudflare and Vercel).
    AUTH_VISITOR_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
    // Shared secret that FastAPI must present when calling the /api/email/render endpoint.
    // 32+ characters; shorter or unset means the route refuses every call (503).
    EMAIL_RENDER_SECRET: emailRenderSecretSchema,
    // App directory links on the account pages. Unset in production hides the
    // link; development falls back to the local ports in docs/ports.md.
    // The account app (ADR-0057): old auth account pages redirect here.
    ACCOUNT_APP_URL: z.string().url().optional(),
    // Whether account sign-in is configured (#2307). Not a secret: the deploy
    // compose sets it to "true" only when ACCOUNT_SSO_CLIENT_SECRET is set.
    // Unset or empty: on in development only; "false" or "0" forces it off.
    ACCOUNT_SSO_ENABLED: z.string().optional(),
    ADMIN_APP_URL: z.string().url().optional(),
    BARRELS_ADMIN_APP_URL: z.string().url().optional(),
    MBIA_APP_URL: z.string().url().optional(),
    GMS_APP_URL: z.string().url().optional(),
    DOCS_APP_URL: z.string().url().optional(),
    SIGNAL_APP_URL: z.string().url().optional(),
    EVENTS_APP_URL: z.string().url().optional(),
  },
  client: {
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
    // Cloudflare Turnstile site key for the emailed-code start step (#959).
    // Empty: no widget. Pairs with the API's AUTH_TURNSTILE_SECRET_KEY.
    NEXT_PUBLIC_AUTH_TURNSTILE_SITE_KEY: z.string().optional().default(""),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    AUTH_API_URL: process.env.AUTH_API_URL,
    AUTH_APP_URL: process.env.AUTH_APP_URL,
    AUTH_API_V1_STR: process.env.AUTH_API_V1_STR,
    AUTH_SESSION_COOKIE_NAME: process.env.AUTH_SESSION_COOKIE_NAME,
    AUTH_ALLOWED_RETURN_HOSTS: process.env.AUTH_ALLOWED_RETURN_HOSTS,
    TRUSTED_WEB_SECRET: process.env.TRUSTED_WEB_SECRET,
    AUTH_VISITOR_PROXY_HOPS: process.env.AUTH_VISITOR_PROXY_HOPS,
    EMAIL_RENDER_SECRET: process.env.EMAIL_RENDER_SECRET,
    ACCOUNT_APP_URL: process.env.ACCOUNT_APP_URL,
    ACCOUNT_SSO_ENABLED: process.env.ACCOUNT_SSO_ENABLED,
    ADMIN_APP_URL: process.env.ADMIN_APP_URL,
    BARRELS_ADMIN_APP_URL: process.env.BARRELS_ADMIN_APP_URL,
    MBIA_APP_URL: process.env.MBIA_APP_URL,
    GMS_APP_URL: process.env.GMS_APP_URL,
    DOCS_APP_URL: process.env.DOCS_APP_URL,
    SIGNAL_APP_URL: process.env.SIGNAL_APP_URL,
    EVENTS_APP_URL: process.env.EVENTS_APP_URL,
    NEXT_PUBLIC_SENTRY_DSN: readPublicEnv("NEXT_PUBLIC_SENTRY_DSN"),
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: readPublicEnv(
      "NEXT_PUBLIC_SENTRY_ENVIRONMENT"
    ),
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    NEXT_PUBLIC_AUTH_TURNSTILE_SITE_KEY: readPublicEnv(
      "NEXT_PUBLIC_AUTH_TURNSTILE_SITE_KEY"
    ),
  },
});
