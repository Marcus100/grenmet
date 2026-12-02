import type { Metadata } from "next";
import Link from "next/link";
import { AccountPage } from "@/components/account-page";
import { errorBoxClass, textLinkClass } from "@/components/form-styles";
import { DELETE_PAGE_NOTICES, KEPT, REMOVED } from "@/lib/delete-account";
import { requireSession } from "@/lib/session";
import { DeleteAccountForm } from "./delete-account-form";

export const metadata: Metadata = { title: "Delete my account" };
export const dynamic = "force-dynamic";

function Facts({
  heading,
  items,
}: {
  readonly heading: string;
  readonly items: readonly string[];
}) {
  return (
    <section aria-label={heading} className="space-y-2">
      <h2 className="text-foreground text-base font-semibold">{heading}</h2>
      <ul className="text-muted-foreground list-disc space-y-1.5 pl-5 text-sm leading-6">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Delete my account (#2272): what goes, what stays, then the typed
 * confirmation. The API anonymises the account (ADR-0058 section 7) and
 * refuses while the person is still employed or is a superuser (its reason is
 * shown as written), and asks for a sign-in from the last 10 minutes.
 */
export default async function DeleteAccountPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession("/delete-account");
  // Fixed codes only: an unknown notice shows nothing and is never echoed.
  const noticeParam = (await searchParams).notice;
  const noticeCode = typeof noticeParam === "string" ? noticeParam : "";
  const notice = Object.hasOwn(DELETE_PAGE_NOTICES, noticeCode)
    ? DELETE_PAGE_NOTICES[noticeCode]
    : undefined;
  return (
    <AccountPage
      current="profile"
      description="Deleting your account closes it for good and signs you out everywhere. For your safety, it needs a sign-in from the last 10 minutes."
      title="Delete my account"
    >
      {notice ? (
        <div className={`${errorBoxClass} max-w-md`} role="alert">
          {notice}
        </div>
      ) : null}
      <Facts heading="What is removed" items={REMOVED} />
      <Facts heading="What is kept" items={KEPT} />
      <p className="text-muted-foreground text-sm">
        If you work for an organisation on Barrels, ask its HR team to end your
        employment first: an account cannot be deleted while employment is live.
        Only want fewer emails?{" "}
        <Link className={textLinkClass} href="/notifications">
          Change your notification preferences
        </Link>{" "}
        instead.
      </p>
      <DeleteAccountForm />
    </AccountPage>
  );
}
