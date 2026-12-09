/** Header rules for the sign-in page (kept apart from next.config.ts so tests can import them). */
export const signInHeaderRules = [
  {
    source: "/signin",
    headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
  },
];
