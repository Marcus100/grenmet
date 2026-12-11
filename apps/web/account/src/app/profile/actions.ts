"use server";

import { isAuthApiError } from "@barrelsgd/auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { updateMyProfile } from "@/lib/account-profile-api";
import { getMyUsernameStatus, setMyUsername } from "@/lib/account-username-api";
import {
  apiFieldErrors,
  isRateLimited,
  isSignedOut,
  NAME_FIELDS,
  type NameFormState,
  PHONE_FIELDS,
  PHONE_HELP,
  type PhoneFormState,
  readField,
  SIGN_IN_AGAIN,
  TOO_MANY_CHANGES,
  type UsernameFormState,
} from "@/lib/profile-form";
import { reportError } from "@/lib/report-error";
import { requireSession } from "@/lib/session";

const NAME_LIMIT = 100;
const PHONE_LIMIT = 40;
const HAS_DIGIT = /\d/u;

/** The home page (heading, checklist) and "Personal info" both show the profile. */
function revalidateProfilePages(): void {
  revalidatePath("/");
  revalidatePath("/profile");
}

/** A one-word name is allowed: only the first name is required. */
function nameProblem(value: string, which: "first" | "last"): string | null {
  if (!value && which === "first") return "Enter your first name.";
  if (value.length > NAME_LIMIT) {
    return `Use ${NAME_LIMIT} characters or fewer.`;
  }
  return null;
}

/**
 * Save the person's own first and last name. The API is the judge of the
 * values; this only refuses an empty or over-long field before calling it.
 * Nothing the person typed is reported.
 */
export async function saveNameAction(
  _previous: NameFormState,
  formData: FormData
): Promise<NameFormState> {
  const values = {
    first_name: readField(formData, "first_name"),
    last_name: readField(formData, "last_name"),
  };
  const first = nameProblem(values.first_name, "first");
  const last = nameProblem(values.last_name, "last");
  if (first || last) {
    return {
      fieldErrors: {
        ...(first ? { first_name: first } : {}),
        ...(last ? { last_name: last } : {}),
      },
      formError: null,
      values,
    };
  }

  const session = await requireSession("/profile/name");
  try {
    await updateMyProfile(session.accessToken, values);
  } catch (error) {
    const fieldErrors = apiFieldErrors(error, NAME_FIELDS);
    if (Object.keys(fieldErrors).length > 0) {
      return { fieldErrors, formError: null, values };
    }
    if (isRateLimited(error)) {
      return { fieldErrors: {}, formError: TOO_MANY_CHANGES, values };
    }
    if (isSignedOut(error)) {
      return { fieldErrors: {}, formError: SIGN_IN_AGAIN, values };
    }
    reportError(error, "account-profile-name");
    return {
      fieldErrors: {},
      formError: "Your name could not be saved. Try again.",
      values,
    };
  }
  revalidateProfilePages();
  // Inside the first-sign-in flow (#3427) go on to the next step; the target is fixed.
  redirect(
    readField(formData, "onboarding")
      ? "/welcome?step=phone"
      : "/profile?saved=name"
  );
}

/**
 * Save or remove the person's own phone number. Blank removes it. The API
 * turns what was typed into the stored form and says what is wrong with it;
 * this only checks the basic shape. The number is never reported.
 */
export async function savePhoneAction(
  _previous: PhoneFormState,
  formData: FormData
): Promise<PhoneFormState> {
  const values = { phone: readField(formData, "phone") };
  if (
    values.phone &&
    (values.phone.length > PHONE_LIMIT || !HAS_DIGIT.test(values.phone))
  ) {
    return { fieldErrors: { phone: PHONE_HELP }, formError: null, values };
  }

  const session = await requireSession("/profile/phone");
  try {
    await updateMyProfile(session.accessToken, {
      phone: values.phone || null,
    });
  } catch (error) {
    const fieldErrors = apiFieldErrors(error, PHONE_FIELDS);
    if (Object.keys(fieldErrors).length > 0) {
      return { fieldErrors, formError: null, values };
    }
    if (isRateLimited(error)) {
      return { fieldErrors: {}, formError: TOO_MANY_CHANGES, values };
    }
    if (isSignedOut(error)) {
      return { fieldErrors: {}, formError: SIGN_IN_AGAIN, values };
    }
    reportError(error, "account-profile-phone");
    return {
      fieldErrors: {},
      formError: "Your phone number could not be saved. Try again.",
      values,
    };
  }
  revalidateProfilePages();
  if (readField(formData, "onboarding")) redirect("/welcome?step=photo");
  redirect(
    values.phone ? "/profile?saved=phone" : "/profile?saved=phone-removed"
  );
}

const USERNAME_LIMIT = 64;
const USERNAME_LOCKED =
  "Your username can't be changed any more. Contact Barrels support if you need it changed.";

/** True when the API says the name is locked, not that the sign-in ended. */
async function isUsernameLocked(accessToken: string): Promise<boolean> {
  try {
    return (await getMyUsernameStatus(accessToken)).state === "locked";
  } catch {
    return false;
  }
}

/**
 * Save the person's own username. The API is the judge of the format, reserved
 * words, clashes and the change limit; its sentences for a refused name (422, 409)
 * are shown beside the field. Nothing the person typed is reported.
 */
export async function saveUsernameAction(
  _previous: UsernameFormState,
  formData: FormData
): Promise<UsernameFormState> {
  const values = { username: readField(formData, "username").toLowerCase() };
  if (!values.username || values.username.length > USERNAME_LIMIT) {
    return {
      fieldErrors: { username: "Enter a username." },
      formError: null,
      values,
    };
  }

  const session = await requireSession("/profile/username");
  try {
    await setMyUsername(session.accessToken, { username: values.username });
  } catch (error) {
    if (
      isAuthApiError(error) &&
      (error.status === 422 || error.status === 409)
    ) {
      return {
        fieldErrors: { username: error.detail },
        formError: null,
        values,
      };
    }
    if (isRateLimited(error)) {
      return { fieldErrors: {}, formError: TOO_MANY_CHANGES, values };
    }
    if (isSignedOut(error)) {
      const locked = await isUsernameLocked(session.accessToken);
      return {
        fieldErrors: {},
        formError: locked ? USERNAME_LOCKED : SIGN_IN_AGAIN,
        values,
      };
    }
    reportError(error, "account-profile-username");
    return {
      fieldErrors: {},
      formError: "Your username could not be saved. Try again.",
      values,
    };
  }
  revalidateProfilePages();
  redirect("/profile?saved=username");
}
