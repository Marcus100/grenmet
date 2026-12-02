import { errorBoxClass } from "@/components/form-styles";
import { reauthNotice } from "@/lib/reauth";

/**
 * The `?notice=` alert of a page in `REAUTH_RETURN_PATHS`, for example after
 * `/auth/reauth` could not end every session (#2365). Unknown codes show nothing.
 */
export function ReauthNotice({
  value,
}: {
  readonly value: string | string[] | undefined;
}) {
  const notice = reauthNotice(value);
  return notice ? (
    <div className={`${errorBoxClass} max-w-md`} role="alert">
      {notice}
    </div>
  ) : null;
}
