"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@barrelsgd/ui/components/ui/dialog";
import { cn } from "@barrelsgd/ui/lib/utils";
import { type ReactNode, useState } from "react";
import { CodeField } from "@/components/code-field";
import { errorBoxClass, primaryButtonClass } from "@/components/form-styles";
import { PasswordField } from "@/components/password-field";
import { SettingsRow, StatusBadge } from "@/components/settings-rows";
import { reportError } from "@/lib/report-error";
import {
  activateMfa,
  beginMfa,
  disableMfa,
  replaceRecoveryCodes,
  sendTwoStepCode,
} from "./actions";
import { QrCode } from "./qr-code";
import { RecoveryCodes } from "./recovery-codes";

const outlineButton =
  "rounded-lg border border-border px-3 py-1.5 font-medium text-foreground text-sm transition hover:bg-muted disabled:opacity-50";
const dangerButton =
  "rounded-lg border border-destructive/30 px-3 py-1.5 font-medium text-destructive text-sm transition hover:bg-destructive/10 disabled:opacity-50";

function readForm(form: HTMLFormElement, key: string): string {
  return String(new FormData(form).get(key) ?? "").trim();
}

/**
 * A current factor, plus the password when the account has one. Email-code
 * accounts have no password to type, so only the code is asked for.
 */
function ConfirmIdentityFields({
  withPassword = true,
  emailCodeProof = false,
  onError,
}: {
  withPassword?: boolean;
  /** An email-code account proves it is them with a code we email. */
  emailCodeProof?: boolean;
  onError: (message: string) => void;
}) {
  return (
    <>
      {withPassword && (
        <PasswordField
          autoComplete="current-password"
          id="confirm_password"
          label="Account password"
          name="password"
        />
      )}
      {emailCodeProof && <EmailCodeProof onError={onError} />}
      <CodeField
        allowRecovery
        id="confirm_code"
        label="Authenticator code"
        name="code"
      />
    </>
  );
}

/** Email a 6-digit code, then ask for it. Used where there is no password to type. */
function EmailCodeProof({ onError }: { onError: (message: string) => void }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setSending(true);
    onError("");
    try {
      await sendTwoStepCode();
      setSent(true);
    } catch (error) {
      reportError(error, "auth-two-step-code");
      onError("We could not send a code. Wait a minute and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-3">
      {sent && (
        <p className="text-muted-foreground text-sm" role="status">
          We sent a 6-digit code to your email address. Enter it below.
        </p>
      )}
      <button
        className={outlineButton}
        disabled={sending}
        onClick={send}
        type="button"
      >
        {sent ? "Send a new code" : "Email me a code"}
      </button>
      {sent && (
        <CodeField
          id="confirm_email_code"
          label="Code we emailed you"
          name="email_code"
        />
      )}
    </div>
  );
}

type SetupStep =
  | {
      kind: "scan";
      secret: string;
      uri: string;
      /** A privileged account also confirms with a code emailed to it. */
      emailCodeRequired: boolean;
    }
  | { kind: "codes" }
  | { kind: "done"; codes: string[] };

function SaveCodesWarning() {
  return (
    <p
      className="border-destructive/30 bg-destructive/5 text-foreground rounded-lg border p-3 text-sm"
      role="note"
    >
      <strong className="font-medium">Save these codes offline now.</strong>{" "}
      This is the only time we show them.
    </p>
  );
}

function SetupDialog({
  hasPassword,
  onEnabled,
  onOpenChange,
  step,
  setStep,
}: {
  hasPassword: boolean;
  onEnabled: (codes: number) => void;
  onOpenChange: (open: boolean) => void;
  setStep: (step: SetupStep) => void;
  step: SetupStep | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(task: () => Promise<void>, failure: string) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (error) {
      reportError(error, "auth-two-step");
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        // The codes are shown once: only "I've saved my codes" may close them.
        if (!open && step?.kind === "done") return;
        onOpenChange(open);
      }}
      open={step !== null}
    >
      <DialogContent className="sm:max-w-md">
        {step?.kind === "scan" && (
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              const code = readForm(event.currentTarget, "code");
              const emailCode = step.emailCodeRequired
                ? readForm(event.currentTarget, "email_code")
                : undefined;
              run(async () => {
                await activateMfa(code, emailCode);
                onEnabled(0);
                setStep({ kind: "codes" });
              }, "That code was not accepted. Try the current code from your app. After five wrong codes, set up two-step verification again.");
            }}
          >
            <DialogHeader>
              <DialogTitle>Set up your authenticator</DialogTitle>
              <DialogDescription>
                Step 1 of 2. Scan this with Google Authenticator, Microsoft
                Authenticator, 1Password or a similar app.
              </DialogDescription>
            </DialogHeader>
            <div className="flex justify-center">
              <QrCode value={step.uri} />
            </div>
            <details className="text-muted-foreground text-sm">
              <summary className="cursor-pointer">Can't scan it?</summary>
              <p className="mt-2">Enter this key in your app instead:</p>
              <code className="border-border bg-muted text-foreground mt-1 block rounded-lg border p-3 break-all">
                {step.secret}
              </code>
            </details>
            {error && (
              <div className={errorBoxClass} role="alert">
                {error}
              </div>
            )}
            {step.emailCodeRequired && (
              <>
                <p className="text-muted-foreground text-sm">
                  Because this is a staff account, we also emailed a 6-digit
                  code to your account address. Enter it too.
                </p>
                <CodeField
                  id="setup_email_code"
                  label="Code we emailed you"
                  name="email_code"
                />
              </>
            )}
            <CodeField id="setup_code" label="6-digit code" name="code" />
            <button
              className={primaryButtonClass}
              disabled={busy}
              type="submit"
            >
              {busy ? "Checking…" : "Turn on"}
            </button>
          </form>
        )}

        {step?.kind === "codes" && (
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              run(async () => {
                const result = await replaceRecoveryCodes(
                  hasPassword ? readForm(form, "password") : undefined,
                  readForm(form, "code")
                );
                onEnabled(result.codes.length);
                setStep({ kind: "done", codes: result.codes });
              }, "Check your password and use a new code from your app.");
            }}
          >
            <DialogHeader>
              <DialogTitle>Two-step verification is on</DialogTitle>
              <DialogDescription>
                Step 2 of 2. Create recovery codes so you can still sign in if
                you lose your phone. Wait for your app to show a new code.
              </DialogDescription>
            </DialogHeader>
            {error && (
              <div className={errorBoxClass} role="alert">
                {error}
              </div>
            )}
            {hasPassword && (
              <PasswordField
                autoComplete="current-password"
                id="codes_password"
                label="Account password"
                name="password"
              />
            )}
            <CodeField id="codes_code" label="New 6-digit code" name="code" />
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <button
                className={primaryButtonClass}
                disabled={busy}
                type="submit"
              >
                {busy ? "Creating…" : "Create recovery codes"}
              </button>
              <button
                className={cn(outlineButton, "w-full py-3")}
                onClick={() => onOpenChange(false)}
                type="button"
              >
                Skip for now
              </button>
            </div>
          </form>
        )}

        {step?.kind === "done" && (
          <div className="space-y-5">
            <DialogHeader>
              <DialogTitle>Save your recovery codes</DialogTitle>
              <DialogDescription>You won't see these again.</DialogDescription>
            </DialogHeader>
            <SaveCodesWarning />
            <RecoveryCodes codes={step.codes} />
            <button
              className={primaryButtonClass}
              onClick={() => onOpenChange(false)}
              type="button"
            >
              I've saved my codes
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmDialog({
  children,
  description,
  onConfirm,
  onOpenChange,
  open,
  submitLabel,
  title,
  destructive = false,
  withPassword = true,
  emailCodeProof = false,
}: {
  children?: ReactNode;
  description: string;
  destructive?: boolean;
  emailCodeProof?: boolean;
  onConfirm: (
    password: string,
    code: string,
    emailCode: string
  ) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  submitLabel: string;
  title: string;
  withPassword?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-md">
        {children ?? (
          <form
            className="space-y-5"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              setBusy(true);
              setError("");
              try {
                await onConfirm(
                  readForm(form, "password"),
                  readForm(form, "code"),
                  readForm(form, "email_code")
                );
              } catch {
                setError(
                  emailCodeProof
                    ? "Check the emailed code and your authenticator or recovery code."
                    : "Check your password and your authenticator or recovery code."
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </DialogHeader>
            {error && (
              <div className={errorBoxClass} role="alert">
                {error}
              </div>
            )}
            <ConfirmIdentityFields
              emailCodeProof={emailCodeProof}
              onError={setError}
              withPassword={withPassword}
            />
            <button
              className={
                destructive
                  ? "bg-destructive hover:bg-destructive/90 w-full rounded-lg px-5 py-3 text-sm font-medium text-white transition disabled:opacity-60"
                  : primaryButtonClass
              }
              disabled={busy}
              type="submit"
            >
              {busy ? "Confirming…" : submitLabel}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TwoStepSettings({
  enabled: initiallyEnabled,
  hasPassword = true,
  recoveryCodesRemaining,
  storageReady = true,
  privileged = false,
}: {
  enabled: boolean;
  /** False for an email-code account: its recovery codes need no password. */
  hasPassword?: boolean;
  recoveryCodesRemaining: number;
  storageReady?: boolean;
  privileged?: boolean;
}) {
  const [enabled, setEnabled] = useState(initiallyEnabled);
  const [remaining, setRemaining] = useState(recoveryCodesRemaining);
  const [setup, setSetup] = useState<SetupStep | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"replace" | "disable" | null>(null);
  const [newCodes, setNewCodes] = useState<string[]>([]);

  const setupDialog = (
    <SetupDialog
      hasPassword={hasPassword}
      onEnabled={(codes) => {
        setEnabled(true);
        setRemaining(codes);
      }}
      onOpenChange={(open) => {
        if (!open) {
          setSetup(null);
        }
      }}
      setStep={setSetup}
      step={setup}
    />
  );

  if (!enabled) {
    return (
      <>
        <SettingsRow
          action={
            <button
              className={outlineButton}
              disabled={starting || !storageReady}
              onClick={async () => {
                setStarting(true);
                setStartError(null);
                try {
                  const result = await beginMfa();
                  setSetup({
                    kind: "scan",
                    secret: result.secret,
                    uri: result.provisioning_uri,
                    emailCodeRequired: result.email_code_required === true,
                  });
                } catch {
                  setStartError(
                    "Unable to start authenticator setup. If you have tried several times, wait 30 minutes or try again tomorrow."
                  );
                } finally {
                  setStarting(false);
                }
              }}
              type="button"
            >
              Set up
            </button>
          }
          description="Ask for a code from your phone each time you sign in. Administrators should turn this on."
          title="Authenticator app"
        >
          <StatusBadge tone="off">Off</StatusBadge>
          {startError ? (
            <p className="text-destructive text-sm" role="alert">
              {startError}
            </p>
          ) : null}
        </SettingsRow>
        {setupDialog}
      </>
    );
  }

  return (
    <>
      <SettingsRow
        action={
          <button
            className={dangerButton}
            onClick={() => setDialog("disable")}
            type="button"
          >
            Turn off
          </button>
        }
        description={
          privileged
            ? "Privileged staff tools require a two-step sign-in. Turning this off blocks those tools until you enrol and sign in again."
            : "A code from your phone is required each time you sign in."
        }
        title="Authenticator app"
      >
        <StatusBadge tone="on">On</StatusBadge>
      </SettingsRow>
      {setupDialog}
      <SettingsRow
        action={
          <button
            className={outlineButton}
            onClick={() => {
              setNewCodes([]);
              setDialog("replace");
            }}
            type="button"
          >
            {remaining > 0 ? "Re-generate" : "Create"}
          </button>
        }
        description={
          remaining > 0
            ? `${remaining} unused ${remaining === 1 ? "code" : "codes"} left. Replacing them cancels the old ones.`
            : "None yet. Create codes so you can sign in if you lose your phone."
        }
        title="Recovery codes"
      />

      <ConfirmDialog
        description="Confirm it's you. Your old recovery codes stop working."
        onConfirm={async (password, code) => {
          const result = await replaceRecoveryCodes(
            hasPassword ? password : undefined,
            code
          );
          setNewCodes(result.codes);
          setRemaining(result.codes.length);
        }}
        onOpenChange={(open) => {
          // Shown once: the codes stay until "I've saved my codes".
          if (!open && newCodes.length > 0) return;
          setDialog(open ? "replace" : null);
        }}
        open={dialog === "replace"}
        submitLabel="Create new codes"
        title="New recovery codes"
        withPassword={hasPassword}
      >
        {newCodes.length > 0 ? (
          <div className="space-y-5">
            <DialogHeader>
              <DialogTitle>Save your recovery codes</DialogTitle>
              <DialogDescription>You won't see these again.</DialogDescription>
            </DialogHeader>
            <SaveCodesWarning />
            <RecoveryCodes codes={newCodes} />
            <button
              className={primaryButtonClass}
              onClick={() => {
                setNewCodes([]);
                setDialog(null);
              }}
              type="button"
            >
              I've saved my codes
            </button>
          </div>
        ) : undefined}
      </ConfirmDialog>

      <ConfirmDialog
        description={
          hasPassword
            ? "Your account will be protected by your password only, and your recovery codes stop working."
            : "Your account will be protected by your email codes only, and your recovery codes stop working."
        }
        destructive
        emailCodeProof={!hasPassword}
        onConfirm={async (password, code, emailCode) => {
          await disableMfa(
            hasPassword ? password : undefined,
            code,
            hasPassword ? undefined : emailCode
          );
          setEnabled(false);
          setRemaining(0);
          setDialog(null);
        }}
        onOpenChange={(open) => setDialog(open ? "disable" : null)}
        open={dialog === "disable"}
        submitLabel="Turn off two-step verification"
        title="Turn off two-step verification?"
        withPassword={hasPassword}
      />
    </>
  );
}
