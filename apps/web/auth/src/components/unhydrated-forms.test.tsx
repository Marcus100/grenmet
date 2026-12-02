// @vitest-environment jsdom
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/code/actions", () => ({ emailCodeAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EmailCodeForm } from "./EmailCodeForm";

// renderToString is the server HTML a browser shows before hydration: a
// native submit there would be a GET carrying the passwords in the URL.
function submitButton(html: string) {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.querySelector<HTMLButtonElement>('button[type="submit"]');
}

describe("pre-hydration submit", () => {
  it("disables the email-code submit button", () => {
    expect(
      submitButton(renderToString(<EmailCodeForm returnTo={null} />))?.disabled
    ).toBe(true);
  });
});
