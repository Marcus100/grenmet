// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StepUpForm } from "./step-up-form";

const action = vi.hoisted(() => ({ verifyStepUpAction: vi.fn() }));

vi.mock("@/app/(console)/step-up-actions", () => action);

function submit(value: string) {
  const input = screen.getByLabelText("Authenticator code");
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
}

describe("StepUpForm", () => {
  it("submits the six-digit code to the step-up action", async () => {
    action.verifyStepUpAction.mockResolvedValue({ outcome: "verified" });
    render(<StepUpForm />);

    submit("123456");

    await waitFor(() =>
      expect(action.verifyStepUpAction).toHaveBeenCalledTimes(1)
    );
    const formData = action.verifyStepUpAction.mock.calls[0]?.[1] as FormData;
    expect(formData.get("code")).toBe("123456");
  });

  it("shows the success wording after a verified code", async () => {
    action.verifyStepUpAction.mockResolvedValue({ outcome: "verified" });
    render(<StepUpForm />);

    submit("123456");

    expect(
      await screen.findByText("Verified for 10 minutes. Try again.")
    ).toBeInTheDocument();
  });

  it("shows a wrong code as an alert", async () => {
    action.verifyStepUpAction.mockResolvedValue({ outcome: "wrong-code" });
    render(<StepUpForm />);

    submit("654321");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That code is not right or has expired");
  });
});
