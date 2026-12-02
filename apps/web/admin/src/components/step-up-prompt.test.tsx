// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STEP_UP_NOTICE, STEP_UP_PROBLEM_TEXT } from "@/lib/step-up";
import { StepUpPrompt } from "./step-up-prompt";

const router = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/(console)/step-up-actions", () => ({
  verifyStepUpAction: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(
    null,
    "",
    `/flags?notice=${STEP_UP_NOTICE}&page=2`
  );
});

describe("StepUpPrompt", () => {
  it.each([undefined, "payout-recorded", ""])(
    "renders nothing for the notice %j",
    (code) => {
      const { container } = render(<StepUpPrompt code={code} />);
      expect(container).toBeEmptyDOMElement();
    }
  );

  it("shows the problem and the code form, focused, for the step-up notice", () => {
    render(<StepUpPrompt code={STEP_UP_NOTICE} />);
    expect(
      screen.getByText(`Problem: ${STEP_UP_PROBLEM_TEXT}`)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Confirm with your authenticator" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Authenticator code")).toHaveFocus();
  });

  it("Cancel drops only the notice from the address", () => {
    render(<StepUpPrompt code={STEP_UP_NOTICE} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(router.replace).toHaveBeenCalledWith("/flags?page=2", {
      scroll: false,
    });
  });

  it("shows the form again for the next refusal after a Cancel", () => {
    const { rerender } = render(<StepUpPrompt code={STEP_UP_NOTICE} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // The replace drops the notice; a later refusal redirects with it again.
    rerender(<StepUpPrompt code={undefined} />);
    rerender(<StepUpPrompt code={STEP_UP_NOTICE} />);

    expect(screen.getByLabelText("Authenticator code")).toHaveFocus();
  });
});
