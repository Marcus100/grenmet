import type { E2eAccount } from "../../../../tests/kit";

// The two accounts of the HR request journey, created by
// apps/api/fastapi/scripts/seed_e2e_hr.py (run by scripts/verification/e2e-api.sh).
// The password is a placeholder that exists only in a throwaway local database.
// Index = the storage-state file the setup project writes (tests/kit).

export const ORIGIN = "http://localhost:3001";
export const REQUESTER_INDEX = 0;
export const APPROVER_INDEX = 1;

const SEEDED_PASSWORD = "e2e-hr-pass-123";

export const ACCOUNTS: readonly E2eAccount[] = [
  { email: "e2e.requester@example.com", password: SEEDED_PASSWORD },
  { email: "e2e.approver@example.com", password: SEEDED_PASSWORD },
];
