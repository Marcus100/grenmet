import { Button } from "@barrelsgd/ui/components/ui/button";
import { Input } from "@barrelsgd/ui/components/ui/input";
import { Label } from "@barrelsgd/ui/components/ui/label";
import { grantRoleByEmailAction } from "@/app/(console)/roles/actions";

/**
 * Holders of one role. The API reports how many people hold it but does not list them
 * yet (ADR-0070 section 6), so this shows the count, grants by exact email, and points
 * revokes to the person's page.
 */
export function RoleHolders({
  holderCount,
  roleId,
}: {
  holderCount: number;
  roleId: string;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm">
        {holderCount === 0
          ? "Nobody holds this role yet."
          : `${holderCount} ${holderCount === 1 ? "holder" : "holders"} (plain links and organisation roles).`}
      </p>
      <p className="text-muted-foreground text-sm">
        To revoke, open the person under People and revoke the role there.
      </p>
      <form action={grantRoleByEmailAction} className="space-y-3">
        <input name="role_id" type="hidden" value={roleId} />
        <div className="max-w-md space-y-2">
          <Label htmlFor="grant-email">Grant to a person by email</Label>
          <Input
            autoComplete="off"
            id="grant-email"
            name="email"
            required
            spellCheck={false}
            type="email"
          />
          <p className="text-muted-foreground text-xs">
            The address must match a person exactly. Granting needs a fresh
            authenticator code once step-up is live.
          </p>
        </div>
        <Button type="submit" variant="outline">
          Grant role
        </Button>
      </form>
    </div>
  );
}
