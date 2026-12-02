import { describe, expect, it } from "vitest";
import {
  collectRoleValues,
  emptyRoleState,
  isUuid,
  nextRoleState,
  noticeCodeFor,
  parseRoleFields,
  ROLE_DESCRIPTION_MAX,
  ROLE_NAME_MAX,
  refusalFor,
  roleNoticeFor,
} from "@/lib/roles-form";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("role field parsing", () => {
  it("refuses an empty name", () => {
    expect(parseRoleFields(form({ name: "" }))).toMatchObject({
      message: "Enter a name for the role.",
      ok: false,
    });
  });

  it("refuses a description over its limit", () => {
    const parsed = parseRoleFields(
      form({ name: "x", description: "d".repeat(ROLE_DESCRIPTION_MAX + 1) })
    );
    expect(parsed).toMatchObject({ ok: false });
    expect(parsed.ok ? "" : parsed.message).toContain(
      `${ROLE_DESCRIPTION_MAX}`
    );
  });

  it("refuses a name over its limit with the limit in the message", () => {
    const parsed = parseRoleFields(
      form({ name: "n".repeat(ROLE_NAME_MAX + 1) })
    );
    expect(parsed.ok ? "" : parsed.message).toContain(`${ROLE_NAME_MAX}`);
  });

  it("refuses a NUL character in either field", () => {
    expect(parseRoleFields(form({ name: "a\u0000b" }))).toMatchObject({
      ok: false,
    });
    expect(
      parseRoleFields(form({ name: "ok", description: "x\u0000" }))
    ).toMatchObject({ ok: false });
  });

  it("reads a missing field as empty", () => {
    expect(collectRoleValues(new FormData())).toEqual({
      description: "",
      name: "",
    });
  });
});

describe("refusal wording", () => {
  it("keeps the API's detail for a 400 only when it has text", () => {
    expect(refusalFor(400, "   ")).toBe("The change was not made. Try again.");
  });

  it("asks to check the fields for a 422", () => {
    expect(refusalFor(422, "")).toBe("Check the fields and try again.");
  });

  it("falls back to the generic message for other statuses", () => {
    expect(refusalFor(500, "")).toBe("The change was not made. Try again.");
  });

  it("gives sign-in-again for a 403 without an MFA code or a step-up", () => {
    expect(noticeCodeFor(403, "Forbidden")).toBe("sign-in-again");
  });

  it("maps a 404 to not-found and any other status to failed", () => {
    expect(noticeCodeFor(404, "")).toBe("not-found");
    expect(noticeCodeFor(500, "")).toBe("failed");
  });

  it("returns null for an absent notice", () => {
    expect(roleNoticeFor(undefined)).toBeNull();
  });
});

describe("form state helpers", () => {
  it("starts with empty values and no message", () => {
    expect(emptyRoleState()).toEqual({
      attempt: 0,
      message: null,
      notice: null,
      stepUp: false,
      values: { description: "", name: "" },
    });
  });

  it("bumps the attempt and keeps the values unless a patch replaces them", () => {
    const first = emptyRoleState({ description: "d", name: "n" });
    const next = nextRoleState(first, { message: "Nope." });
    expect(next).toEqual({
      attempt: 1,
      message: "Nope.",
      notice: null,
      stepUp: false,
      values: { description: "d", name: "n" },
    });
  });
});

describe("isUuid", () => {
  it("accepts a canonical id and rejects anything else", () => {
    expect(isUuid("3f2b8c1e-9a4d-4e7f-8b2a-1c2d3e4f5a6b")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});
