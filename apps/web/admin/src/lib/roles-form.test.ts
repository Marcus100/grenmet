import { describe, expect, it } from "vitest";
import { parsePeopleQuery, peopleHref } from "@/lib/people-form";
import {
  noticeCodeFor,
  parseRoleFields,
  refusalFor,
  roleNoticeFor,
  SIGN_IN_AGAIN_MESSAGE,
} from "@/lib/roles-form";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("role form", () => {
  it("requires a name and trims what is typed", () => {
    const parsed = parseRoleFields(form({ name: "   ", description: "x" }));
    expect(parsed.ok).toBe(false);
    const ok = parseRoleFields(
      form({ name: " Console staff ", description: "" })
    );
    expect(ok).toMatchObject({ ok: true, value: { name: "Console staff" } });
  });

  it("refuses a name over 100 characters before the API", () => {
    const parsed = parseRoleFields(form({ name: "a".repeat(101) }));
    expect(parsed.ok).toBe(false);
  });

  it("reads no step-up from the detail text: that is the error code's job", () => {
    expect(refusalFor(403, "Needs a code (step_up_required)")).toBe(
      SIGN_IN_AGAIN_MESSAGE
    );
    expect(noticeCodeFor(403, "Needs a code (step_up_required)")).toBe(
      "sign-in-again"
    );
    expect(roleNoticeFor("step-up-required")).toBeNull();
  });

  it("asks for an authenticator when none is enrolled, and sign-in otherwise", () => {
    expect(noticeCodeFor(403, "(superuser_mfa_required)")).toBe(
      "set-up-authenticator"
    );
    expect(noticeCodeFor(403, "Forbidden")).toBe("sign-in-again");
  });

  it("passes the API's own refusal text for a 400, such as a role still held", () => {
    expect(refusalFor(400, "Role is still held by people")).toBe(
      "Role is still held by people"
    );
  });

  it("returns fixed notice codes only, and ignores unknown ones", () => {
    expect(roleNoticeFor("role-deleted")).toBe("Role deleted.");
    expect(roleNoticeFor("<script>")).toBeNull();
    expect(roleNoticeFor(undefined)).toBeNull();
  });
});

describe("people query", () => {
  it("defaults to page 1 and drops an unknown status", () => {
    expect(parsePeopleQuery({ page: "x", status: "root" })).toEqual({
      page: 1,
      search: undefined,
      status: undefined,
    });
  });

  it("keeps the search and status when building the next page link", () => {
    const query = parsePeopleQuery({ page: "2", q: " ada ", status: "active" });
    expect(query.search).toBe("ada");
    expect(peopleHref(query, 3)).toBe("/people?q=ada&status=active&page=3");
  });
});
