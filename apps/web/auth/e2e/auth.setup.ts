import { defineSignInSetup } from "../../../../tests/kit";

// Signs each worker's seeded account in through the API and saves the session
// (tests/kit, ADR-0081). The auth app's session cookie is `auth_session`.
defineSignInSetup({
  origin: "http://localhost:3000",
  cookieName: "auth_session",
});
