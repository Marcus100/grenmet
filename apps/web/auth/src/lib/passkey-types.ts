import type { PasskeyOptionsPublic } from "@barrelsgd/api-client";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

/** The options object the API returns for a passkey ceremony (generated type). */
export type PasskeyOptions = PasskeyOptionsPublic["options"];

/** What the browser returns from a sign-in or a registration ceremony. */
export type PasskeyAssertion = AuthenticationResponseJSON;
export type PasskeyAttestation = RegistrationResponseJSON;

export type PasskeyStartResult =
  | { readonly ok: true; readonly options: PasskeyOptions }
  // "unavailable": the passkeys flag is off for this environment (the API answers 404).
  | { readonly ok: false; readonly reason: "unavailable" | "failed" };

export interface PasskeySignInResult {
  readonly error: string;
  readonly ok: false;
}

export type PasskeyRegisterResult =
  | { readonly ok: true; readonly recoveryCodes: readonly string[] }
  | { readonly ok: false; readonly error: string };

/** Plain-language copy. Nothing here says whether an email address has an account. */
export const PASSKEY_SIGN_IN_FAILED =
  "We couldn’t sign you in with a passkey. Use an email code instead.";
export const PASSKEY_ADD_FAILED =
  "We couldn’t add that passkey. Try again, or skip this for now.";
export const PASSKEY_SIGN_IN_AGAIN =
  "Sign in again with an email code, then add your passkey.";
export const PASSKEY_TOO_MANY_TRIES =
  "Too many tries. Wait a few minutes, then try again.";
export const PASSKEY_UNAVAILABLE = "Passkeys are not available right now.";
