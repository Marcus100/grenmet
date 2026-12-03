// The one place this package reads the process environment (issue #2375). A
// shared package has no app env.ts; Next.js inlines NODE_ENV at build time.

/** True in a production build: session and sign-in cookies are then Secure. */
export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}
