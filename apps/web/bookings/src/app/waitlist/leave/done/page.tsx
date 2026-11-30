import type { Metadata } from "next";

// The outcome of the leave form. It carries no token: the result is in the query.
export const metadata: Metadata = {
  title: "Waitlist",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function LeaveWaitlistDonePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { result } = await searchParams;
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6" id="main-content">
      <h1 className="text-2xl font-semibold">Waitlist</h1>
      <LeaveOutcome result={result} />
    </main>
  );
}

function LeaveOutcome({ result }: { result: string | string[] | undefined }) {
  if (result === "left") {
    return <p role="status">You have left the waitlist.</p>;
  }
  // Expired, unknown, tampered and failed all read the same.
  return (
    <p role="alert">
      This link has expired or is not valid, so nothing was changed. Contact the
      business if you keep getting emails.
    </p>
  );
}
