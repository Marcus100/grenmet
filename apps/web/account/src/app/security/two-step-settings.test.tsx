// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateMfa,
  beginMfa,
  disableMfa,
  replaceRecoveryCodes,
  sendTwoStepCode,
} from "./actions";
import { TwoStepSettings } from "./two-step-settings";

vi.mock("./actions", () => ({
  activateMfa: vi.fn(),
  beginMfa: vi.fn(),
  disableMfa: vi.fn(),
  replaceRecoveryCodes: vi.fn(),
  sendTwoStepCode: vi.fn(),
}));
vi.mock("./qr-code", () => ({
  QrCode: ({ value }: { value: string }) => <p>QR for {value}</p>,
}));

const EIGHT_LEFT = /8 unused codes left/u;
const PRIVILEGED_DISABLE_WARNING = /Turning this off blocks those tools/u;
const SHOWN_ONCE_NOTICE = /only time we show them/u;

function typeInto(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("TwoStepSettings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("walks through scan, confirm and recovery codes", async () => {
    vi.mocked(beginMfa).mockResolvedValue({
      secret: "SETUP-KEY",
      provisioning_uri: "otpauth://totp/test",
      email_code_required: false,
    });
    vi.mocked(activateMfa).mockResolvedValue({ enabled: true });
    vi.mocked(replaceRecoveryCodes).mockResolvedValue({
      codes: ["CODE-ONE", "CODE-TWO"],
    });
    render(<TwoStepSettings enabled={false} recoveryCodesRemaining={0} />);

    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(
      await screen.findByText("QR for otpauth://totp/test")
    ).toBeInTheDocument();
    expect(screen.getByText("SETUP-KEY")).toBeInTheDocument();

    typeInto("6-digit code", "123456");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() =>
      expect(activateMfa).toHaveBeenCalledWith("123456", undefined)
    );

    expect(
      await screen.findByText("Two-step verification is on")
    ).toBeInTheDocument();
    typeInto("Account password", "secret-password");
    typeInto("New 6-digit code", "654321");
    fireEvent.click(
      screen.getByRole("button", { name: "Create recovery codes" })
    );
    expect(await screen.findByText("CODE-ONE")).toBeInTheDocument();
    expect(replaceRecoveryCodes).toHaveBeenCalledWith(
      "secret-password",
      "654321"
    );
    expect(screen.queryByText("SETUP-KEY")).not.toBeInTheDocument();
  });

  it("asks for the emailed code too when a staff account enrols", async () => {
    vi.mocked(beginMfa).mockResolvedValue({
      secret: "SETUP-KEY",
      provisioning_uri: "otpauth://totp/test",
      email_code_required: true,
    });
    vi.mocked(activateMfa).mockResolvedValue({ enabled: true });
    vi.mocked(replaceRecoveryCodes).mockResolvedValue({ codes: ["CODE-ONE"] });
    render(<TwoStepSettings enabled={false} recoveryCodesRemaining={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await screen.findByText("SETUP-KEY");

    typeInto("6-digit code", "123456");
    typeInto("Code we emailed you", "424242");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() =>
      expect(activateMfa).toHaveBeenCalledWith("123456", "424242")
    );
  });

  it("keeps the scan step open when the code is rejected", async () => {
    vi.mocked(beginMfa).mockResolvedValue({
      secret: "SETUP-KEY",
      provisioning_uri: "otpauth://totp/test",
      email_code_required: false,
    });
    vi.mocked(activateMfa).mockRejectedValue(new Error("bad"));
    render(<TwoStepSettings enabled={false} recoveryCodesRemaining={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    await screen.findByText("SETUP-KEY");
    typeInto("6-digit code", "000000");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That code was not accepted"
    );
    expect(screen.getByText("SETUP-KEY")).toBeInTheDocument();
  });

  it("asks for password and code before turning two-step off", async () => {
    vi.mocked(disableMfa).mockResolvedValue({ enabled: false });
    render(<TwoStepSettings enabled recoveryCodesRemaining={8} />);
    expect(screen.getByText(EIGHT_LEFT)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    typeInto("Account password", "secret-password");
    typeInto("Authenticator code", "123456");
    fireEvent.click(
      screen.getByRole("button", { name: "Turn off two-step verification" })
    );
    await waitFor(() =>
      expect(disableMfa).toHaveBeenCalledWith(
        "secret-password",
        "123456",
        undefined
      )
    );
    expect(
      await screen.findByRole("button", { name: "Set up" })
    ).toBeInTheDocument();
  });
});

it("blocks new enrolment until secure storage is configured", () => {
  render(
    <TwoStepSettings
      enabled={false}
      privileged
      recoveryCodesRemaining={0}
      storageReady={false}
    />
  );
  expect(screen.getByRole("button", { name: "Set up" })).toBeDisabled();
});

it("explains the privileged access consequence of turning MFA off", () => {
  render(<TwoStepSettings enabled privileged recoveryCodesRemaining={8} />);
  expect(screen.getByText(PRIVILEGED_DISABLE_WARNING)).toBeInTheDocument();
});

describe("recovery codes for an email-code account (ADR-0059 rule 3)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks for an authenticator code only, and sends no password", async () => {
    vi.mocked(replaceRecoveryCodes).mockResolvedValue({
      codes: ["CODE-ONE", "CODE-TWO"],
    });
    render(
      <TwoStepSettings enabled hasPassword={false} recoveryCodesRemaining={0} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.queryByLabelText("Account password")).not.toBeInTheDocument();
    typeInto("Authenticator code", "654321");
    fireEvent.click(screen.getByRole("button", { name: "Create new codes" }));
    expect(await screen.findByText("CODE-ONE")).toBeInTheDocument();
    expect(replaceRecoveryCodes).toHaveBeenCalledWith(undefined, "654321");
  });

  it("still asks for the password when the account has one", async () => {
    vi.mocked(replaceRecoveryCodes).mockResolvedValue({ codes: ["CODE-ONE"] });
    render(<TwoStepSettings enabled hasPassword recoveryCodesRemaining={8} />);
    fireEvent.click(screen.getByRole("button", { name: "Re-generate" }));
    typeInto("Account password", "secret-password");
    typeInto("Authenticator code", "654321");
    fireEvent.click(screen.getByRole("button", { name: "Create new codes" }));
    await waitFor(() =>
      expect(replaceRecoveryCodes).toHaveBeenCalledWith(
        "secret-password",
        "654321"
      )
    );
  });

  it("keeps the codes until they are confirmed saved, then drops them", async () => {
    vi.mocked(replaceRecoveryCodes).mockResolvedValue({ codes: ["CODE-ONE"] });
    render(
      <TwoStepSettings enabled hasPassword={false} recoveryCodesRemaining={8} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Re-generate" }));
    typeInto("Authenticator code", "654321");
    fireEvent.click(screen.getByRole("button", { name: "Create new codes" }));
    expect(await screen.findByText("CODE-ONE")).toBeInTheDocument();
    expect(screen.getByText(SHOWN_ONCE_NOTICE)).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(screen.getByText("CODE-ONE")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "I've saved my codes" })
    );
    await waitFor(() =>
      expect(screen.queryByText("CODE-ONE")).not.toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole("button", { name: "Re-generate" }));
    expect(screen.queryByText("CODE-ONE")).not.toBeInTheDocument();
  });
});

describe("turning two-step off for an email-code account (#3080)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("emails a code instead of asking for a password", async () => {
    vi.mocked(sendTwoStepCode).mockResolvedValue(undefined);
    vi.mocked(disableMfa).mockResolvedValue({ enabled: false });
    render(
      <TwoStepSettings enabled hasPassword={false} recoveryCodesRemaining={8} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(screen.queryByLabelText("Account password")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Code we emailed you")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    await waitFor(() => expect(sendTwoStepCode).toHaveBeenCalledTimes(1));
    typeInto("Code we emailed you", "246810");
    typeInto("Authenticator code", "123456");
    fireEvent.click(
      screen.getByRole("button", { name: "Turn off two-step verification" })
    );
    await waitFor(() =>
      expect(disableMfa).toHaveBeenCalledWith(undefined, "123456", "246810")
    );
    expect(
      await screen.findByRole("button", { name: "Set up" })
    ).toBeInTheDocument();
  });

  it("says so when the code could not be sent", async () => {
    vi.mocked(sendTwoStepCode).mockRejectedValue(new Error("limit"));
    render(
      <TwoStepSettings enabled hasPassword={false} recoveryCodesRemaining={8} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not send a code"
    );
    expect(disableMfa).not.toHaveBeenCalled();
  });

  it("keeps asking for the password when the account has one", () => {
    render(<TwoStepSettings enabled hasPassword recoveryCodesRemaining={8} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(screen.getByLabelText("Account password")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Email me a code" })
    ).toBeNull();
  });
});
