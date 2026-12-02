import { describe, expect, it } from "vitest";
import { parsePeopleQuery, peopleHref } from "@/lib/people-form";

describe("parsePeopleQuery edges", () => {
  it("falls back to page 1 for zero, negative, fractional and empty pages", () => {
    expect(parsePeopleQuery({ page: "0" }).page).toBe(1);
    expect(parsePeopleQuery({ page: "-3" }).page).toBe(1);
    expect(parsePeopleQuery({ page: "1.5" }).page).toBe(1);
    expect(parsePeopleQuery({}).page).toBe(1);
  });

  it("keeps a valid page", () => {
    expect(parsePeopleQuery({ page: "4" }).page).toBe(4);
  });

  it("treats a blank search as no search", () => {
    expect(parsePeopleQuery({ q: "   " }).search).toBeUndefined();
  });

  it("cuts a search to 100 characters", () => {
    expect(parsePeopleQuery({ q: "a".repeat(150) }).search).toHaveLength(100);
  });

  it("accepts each known status and drops any other", () => {
    expect(parsePeopleQuery({ status: "inactive" }).status).toBe("inactive");
    expect(parsePeopleQuery({ status: "pending" }).status).toBe("pending");
    expect(parsePeopleQuery({ status: "" }).status).toBeUndefined();
  });
});

describe("peopleHref", () => {
  it("is the bare list for page 1 with no filters", () => {
    expect(peopleHref(parsePeopleQuery({}), 1)).toBe("/people");
  });

  it("keeps the status filter and omits page 1", () => {
    const query = parsePeopleQuery({ status: "active" });
    expect(peopleHref(query, 1)).toBe("/people?status=active");
  });

  it("keeps the search without a status", () => {
    const query = parsePeopleQuery({ q: "ada" });
    expect(peopleHref(query, 2)).toBe("/people?q=ada&page=2");
  });
});
