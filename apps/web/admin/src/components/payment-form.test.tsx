import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentForm } from "@/components/payment-form";
import type { PaymentFormState } from "@/lib/invoice-form";

const RE_1 = /Nothing was changed/u;
const RE_2 = /Check the payments list on this invoice/u;
const RE_3 = /Retrying/u;
const RE_4 = /start a new payment/u;

const action = vi.hoisted(() => ({ recordPaymentAction: vi.fn() }));

vi.mock("@/app/(console)/invoices/actions", () => action);

const INVOICE_ID = "0b6f9c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b";
const FIRST_KEY = crypto.randomUUID();
const SECOND_KEY = crypto.randomUUID();
const VALUES = {
  amount: "400.00",
  method: "bank_transfer",
  paid_date: "2026-11-30",
  reference: "TT-1",
};

function renderForm(key: string) {
  return render(
    <PaymentForm
      currency="XCD"
      idempotencyKey={key}
      invoiceId={INVOICE_ID}
      outstandingMinor={75_000}
      today="2026-11-30"
    />
  );
}

function keyInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(
    'input[name="idempotency_key"]'
  );
  if (!input) throw new Error("no key input");
  return input;
}

function submit(container: HTMLElement) {
  const form = container.querySelector("form");
  if (!form) throw new Error("no form");
  fireEvent.submit(form);
}

describe("PaymentForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the chosen method after a failed submit, so the retry sends it", async () => {
    action.recordPaymentAction.mockResolvedValue({
      attempt: 1,
      key: FIRST_KEY,
      notice: "failed",
      values: { ...VALUES, method: "cash" },
    });
    const { container } = renderForm(FIRST_KEY);
    const select = container.querySelector<HTMLSelectElement>(
      "select[name=method]"
    );
    if (!select) throw new Error("no method select");
    fireEvent.change(select, { target: { value: "cash" } });

    submit(container);
    await screen.findByText(RE_1);
    const after = container.querySelector<HTMLSelectElement>(
      "select[name=method]"
    );
    expect(after?.value).toBe("cash");
    submit(container);

    await waitFor(() =>
      expect(action.recordPaymentAction).toHaveBeenCalledTimes(2)
    );
    const [, retryData] = action.recordPaymentAction.mock.calls[1] ?? [];
    expect((retryData as FormData).get("method")).toBe("cash");
  });

  it("sends the same key again after a failed submit", async () => {
    action.recordPaymentAction.mockResolvedValue({
      attempt: 1,
      key: FIRST_KEY,
      notice: "failed",
      values: VALUES,
    });
    const { container } = renderForm(FIRST_KEY);

    submit(container);
    await screen.findByText(RE_1);
    submit(container);

    await waitFor(() =>
      expect(action.recordPaymentAction).toHaveBeenCalledTimes(2)
    );
    const [, firstData] = action.recordPaymentAction.mock.calls[0] ?? [];
    const [, retryData] = action.recordPaymentAction.mock.calls[1] ?? [];
    expect((firstData as FormData).get("idempotency_key")).toBe(FIRST_KEY);
    expect((retryData as FormData).get("idempotency_key")).toBe(FIRST_KEY);
    expect(keyInput(container).value).toBe(FIRST_KEY);
  });

  it("tells the operator to check the payments list after an unknown outcome", async () => {
    action.recordPaymentAction.mockResolvedValueOnce({
      attempt: 1,
      key: FIRST_KEY,
      notice: "unknown",
      values: VALUES,
    });
    const { container } = renderForm(FIRST_KEY);

    submit(container);

    expect(await screen.findByText(RE_2)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(RE_3);
  });

  it("starts a new payment with a fresh key and no notice", async () => {
    const fresh = vi.spyOn(crypto, "randomUUID").mockReturnValue(SECOND_KEY);
    action.recordPaymentAction
      .mockResolvedValueOnce({
        attempt: 1,
        key: FIRST_KEY,
        notice: "conflict",
        values: VALUES,
      })
      .mockResolvedValueOnce({
        attempt: 2,
        key: SECOND_KEY,
        values: VALUES,
      });
    const { container } = renderForm(FIRST_KEY);

    submit(container);
    await screen.findByText(RE_4);
    fireEvent.click(
      screen.getByRole("button", { name: "Start a new payment" })
    );

    await waitFor(() => expect(keyInput(container).value).toBe(SECOND_KEY));
    expect(screen.getByRole("alert").textContent).toBe("");
    submit(container);
    await waitFor(() =>
      expect(action.recordPaymentAction).toHaveBeenCalledTimes(2)
    );
    const [, data] = action.recordPaymentAction.mock.calls[1] ?? [];
    expect((data as FormData).get("idempotency_key")).toBe(SECOND_KEY);
    fresh.mockRestore();
  });
});

function dispatchPageshow(persisted: boolean) {
  const event = new Event("pageshow");
  Object.defineProperty(event, "persisted", { value: persisted });
  act(() => {
    window.dispatchEvent(event);
  });
}

describe("PaymentForm restore and focus", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps the key on a restore while an unknown outcome is pending", async () => {
    action.recordPaymentAction.mockResolvedValueOnce({
      attempt: 1,
      key: FIRST_KEY,
      notice: "unknown",
      values: VALUES,
    });
    const { container } = renderForm(FIRST_KEY);
    submit(container);
    await screen.findByText(RE_2);

    dispatchPageshow(true);

    expect(keyInput(container).value).toBe(FIRST_KEY);
    expect(screen.getByRole("alert").textContent).toMatch(RE_2);
  });

  it("keeps the key on a restore while a submit is in flight", async () => {
    let finish: (state: PaymentFormState) => void = () => undefined;
    action.recordPaymentAction.mockReturnValueOnce(
      new Promise<PaymentFormState>((resolve) => {
        finish = resolve;
      })
    );
    const { container } = renderForm(FIRST_KEY);
    submit(container);
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.disabled
      ).toBe(true)
    );

    dispatchPageshow(true);
    expect(keyInput(container).value).toBe(FIRST_KEY);

    // Settle the submit so no transition is left pending for the next test.
    finish({ attempt: 1, key: FIRST_KEY, values: VALUES });
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.disabled
      ).toBe(false)
    );
  });

  it("keeps the key on a restore after a failed submit", async () => {
    action.recordPaymentAction.mockResolvedValueOnce({
      attempt: 1,
      key: FIRST_KEY,
      notice: "failed",
      values: VALUES,
    });
    const { container } = renderForm(FIRST_KEY);
    submit(container);
    await screen.findByText(RE_1);

    dispatchPageshow(true);

    expect(keyInput(container).value).toBe(FIRST_KEY);
  });

  it("resets to a new key on a restore with no outcome pending, without moving focus", async () => {
    const fresh = vi.spyOn(crypto, "randomUUID").mockReturnValue(SECOND_KEY);
    const { container } = renderForm(FIRST_KEY);

    dispatchPageshow(true);

    await waitFor(() => expect(keyInput(container).value).toBe(SECOND_KEY));
    expect(document.activeElement).not.toBe(container.querySelector("select"));
    fresh.mockRestore();
  });

  it("keeps the key when the page is shown without being restored", () => {
    const { container } = renderForm(FIRST_KEY);

    dispatchPageshow(false);

    expect(keyInput(container).value).toBe(FIRST_KEY);
  });

  it("moves focus to the first field after starting a new payment", async () => {
    action.recordPaymentAction.mockResolvedValueOnce({
      attempt: 1,
      key: FIRST_KEY,
      notice: "conflict",
      values: VALUES,
    });
    const { container } = renderForm(FIRST_KEY);
    submit(container);
    await screen.findByText(RE_4);

    fireEvent.click(
      screen.getByRole("button", { name: "Start a new payment" })
    );

    await waitFor(() =>
      expect(document.activeElement).toBe(container.querySelector("select"))
    );
  });
});

describe("PaymentForm while a retry after an unknown outcome is pending", () => {
  beforeEach(() => vi.clearAllMocks());

  it("disables Start a new payment so no new key is minted while the retry runs", async () => {
    const fresh = vi.spyOn(crypto, "randomUUID").mockReturnValue(SECOND_KEY);
    let finish: (state: PaymentFormState) => void = () => undefined;
    action.recordPaymentAction
      .mockResolvedValueOnce({
        attempt: 1,
        key: FIRST_KEY,
        notice: "unknown",
        values: VALUES,
      })
      .mockReturnValueOnce(
        new Promise<PaymentFormState>((resolve) => {
          finish = resolve;
        })
      );
    const { container } = renderForm(FIRST_KEY);
    submit(container);
    await screen.findByText(RE_2);

    // The retry with the same key is now in flight; the old request may still commit.
    submit(container);
    await waitFor(() =>
      expect(
        container.querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.disabled
      ).toBe(true)
    );
    const startNew = screen.getByRole("button", {
      name: "Start a new payment",
    }) as HTMLButtonElement;
    expect(startNew.disabled).toBe(true);
    fireEvent.click(startNew);

    expect(fresh).not.toHaveBeenCalled();
    expect(keyInput(container).value).toBe(FIRST_KEY);

    // Settle the retry so no transition is left pending.
    finish({ attempt: 2, key: FIRST_KEY, notice: "unknown", values: VALUES });
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Start a new payment",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    fresh.mockRestore();
  });
});
