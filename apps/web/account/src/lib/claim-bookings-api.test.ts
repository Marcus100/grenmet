import { isAuthApiError } from "@barrelsgd/auth";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { getClaimableBookings } from "./claim-bookings-api";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const URL_CLAIMABLE = "http://localhost:8000/api/v1/bookings/me/claimable";
const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "completed",
  starts_at: "2030-01-10T14:00:00Z",
  ends_at: "2030-01-10T15:00:00Z",
  service_name: "Bridal makeup",
  business_name: "Babydoll Beauty Bar",
  business_slug: "babydoll",
};

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("getClaimableBookings", () => {
  it("lists the claimable bookings with the bearer token and the largest page", async () => {
    let seen: Request | undefined;
    server.use(
      http.get(URL_CLAIMABLE, ({ request }) => {
        seen = request;
        return HttpResponse.json({ data: [ROW], count: 1, page: 1, size: 100 });
      })
    );
    const list = await getClaimableBookings("tok-1");
    expect(new URL(seen?.url ?? "").searchParams.get("size")).toBe("100");
    expect(seen?.headers.get("authorization")).toBe("Bearer tok-1");
    expect(list.data[0]?.business_name).toBe("Babydoll Beauty Bar");
  });

  it("throws the status and code of a refusal", async () => {
    server.use(
      http.get(URL_CLAIMABLE, () =>
        HttpResponse.json(
          { detail: "Verify your email.", code: "email_verification_required" },
          { status: 403 }
        )
      )
    );
    const error: unknown = await getClaimableBookings("tok-1").catch(
      (caught: unknown) => caught
    );
    expect(isAuthApiError(error) && error.status).toBe(403);
    expect(isAuthApiError(error) && error.code).toBe(
      "email_verification_required"
    );
  });
});
