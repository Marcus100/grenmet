"use client";

import { useEffect, useRef, useState } from "react";
import type { WaitlistActions } from "../lib/waitlist";
import { CODE_LENGTH, TOKEN_LOADING_MESSAGE } from "./use-email-code";

const RESEND_COOLDOWN_SECONDS = 30;
const SIX_DIGITS = /^\d{6}$/u;
const NON_DIGITS = /\D/gu;
const NETWORK_MESSAGE =
  "We couldn't reach the booking service, so nothing was sent. Please try again in a moment.";

export interface WaitlistBinding {
  day: string;
  email: string;
  serviceId: string;
}

/** What a proof is bound to: change any part and the visitor verifies again. */
export function waitlistBindingKey(binding: WaitlistBinding): string | null {
  return binding.serviceId && binding.day && binding.email.trim()
    ? `${binding.serviceId}|${binding.day}|${binding.email.trim().toLowerCase()}`
    : null;
}

interface Verified {
  key: string;
  /** null: the account already vouches for this email (no code is needed). */
  proof: string | null;
}

interface UseWaitlistCodeArgs {
  actions: Pick<WaitlistActions, "confirmCode" | "requestCode">;
  binding: WaitlistBinding;
  /** Shows a message above the form (the form's own error summary). */
  onFormError: (message: string) => void;
  /** A Turnstile token was spent: the host solves a fresh one. */
  onTokenSpent: () => void;
  token: string | null;
  tokenMissing: boolean;
}

/**
 * The emailed-code step for the waitlist. The proof lives in this hook's state
 * only, and only for the exact service, day and email it was issued for.
 */
export function useWaitlistCode({
  actions,
  binding,
  onFormError,
  onTokenSpent,
  token,
  tokenMissing,
}: UseWaitlistCodeArgs) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [verified, setVerified] = useState<Verified | null>(null);
  const verifying = useRef(false);

  const cooling = cooldown > 0;
  useEffect(() => {
    if (!cooling) {
      return;
    }
    const timer = setInterval(
      () => setCooldown((n) => Math.max(0, n - 1)),
      1000
    );
    return () => clearInterval(timer);
  }, [cooling]);

  const key = waitlistBindingKey(binding);
  const isVerified = key !== null && verified?.key === key;
  const stepOpen = key !== null && openFor === key && !isVerified;

  const clearMessages = () => {
    setError(null);
    setNotice(null);
  };

  /** Asks for a code; null when it failed (the failure went to `show`). */
  const send = async (
    forKey: string,
    show: (message: string) => void
  ): Promise<{ required: boolean } | null> => {
    setBusy("send");
    try {
      const outcome = await actions.requestCode({
        day: binding.day,
        email: binding.email.trim(),
        serviceId: binding.serviceId,
        turnstileToken: token ?? "",
      });
      if (!outcome.ok) {
        show(outcome.message);
        return null;
      }
      if (outcome.data.required) {
        setOpenFor(forKey);
        setCooldown(RESEND_COOLDOWN_SECONDS);
      } else {
        setVerified({ key: forKey, proof: null });
      }
      return outcome.data;
    } catch {
      show(NETWORK_MESSAGE);
      return null;
    } finally {
      setBusy(null);
      onTokenSpent();
    }
  };

  const start = async () => {
    if (!key) {
      return;
    }
    if (tokenMissing) {
      onFormError(TOKEN_LOADING_MESSAGE);
      return;
    }
    setCode("");
    clearMessages();
    await send(key, onFormError);
  };

  const resend = async () => {
    if (!key || busy) {
      return;
    }
    clearMessages();
    const sent = await send(key, setError);
    if (sent?.required) {
      setCode("");
      setNotice("We sent you a new code. The earlier one no longer works.");
    }
  };

  const verify = async () => {
    // One check at a time: a second press while the first is out is ignored.
    if (!key || verifying.current) {
      return;
    }
    if (!SIX_DIGITS.test(code)) {
      setError(`Enter the ${CODE_LENGTH}-digit code from the email.`);
      return;
    }
    verifying.current = true;
    setBusy("verify");
    clearMessages();
    try {
      const outcome = await actions.confirmCode({
        code,
        day: binding.day,
        email: binding.email.trim(),
        serviceId: binding.serviceId,
      });
      if (outcome.ok) {
        setVerified({ key, proof: outcome.data.proof });
        setOpenFor(null);
        setCode("");
        return;
      }
      setError(outcome.message);
      if (outcome.code === "code_rejected") {
        setCode("");
      }
    } catch {
      setError(NETWORK_MESSAGE);
    } finally {
      verifying.current = false;
      setBusy(null);
    }
  };

  /** Back to the form; the code box closes. */
  const closeStep = () => {
    setOpenFor(null);
    setCode("");
    clearMessages();
  };

  /** The join refused the proof (used, expired, or the code was never checked). */
  const dropProof = () => {
    setVerified(null);
    setOpenFor(null);
  };

  return {
    busy,
    closeStep,
    code,
    cooldown,
    dropProof,
    error,
    isVerified,
    notice,
    proof: isVerified ? (verified?.proof ?? null) : null,
    resend,
    setCode: (value: string) =>
      setCode(value.replace(NON_DIGITS, "").slice(0, CODE_LENGTH)),
    start,
    stepOpen,
    verify,
  };
}
