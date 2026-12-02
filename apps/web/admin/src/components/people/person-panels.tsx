import type {
  AdminRolePublic,
  UserRoleAssignmentPublic,
} from "@barrelsgd/api-client";
import { Badge } from "@barrelsgd/ui/components/ui/badge";
import { Button } from "@barrelsgd/ui/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@barrelsgd/ui/components/ui/table";
import Link from "next/link";
import {
  revokeAssignmentAction,
  setPersonRoleAction,
} from "@/app/(console)/people/actions";

// Server-rendered forms: each button posts to a server action that re-checks everything
// in FastAPI and comes back with a fixed notice code. No client state is needed.

/** Written state, never colour alone. `undefined` when the list could not be matched. */
function stateLabel(held: boolean | undefined): string {
  if (held === undefined) return "Unknown";
  return held ? "Held" : "Not held";
}

/** Every console role, held or not. A plain link is granted or revoked; the API is idempotent. */
export function PersonRoles({
  heldNames,
  roles,
  userId,
}: {
  heldNames: ReadonlySet<string> | undefined;
  roles: readonly AdminRolePublic[];
  userId: string;
}) {
  if (roles.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No roles exist yet. Create one on the Roles page first.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Role</TableHead>
            <TableHead>State</TableHead>
            <TableHead className="text-right">Change</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {roles.map((role) => {
            const held = heldNames ? heldNames.has(role.name) : undefined;
            return (
              <TableRow key={role.id}>
                <TableCell className="font-medium">
                  <Link className="underline" href={`/roles/${role.id}`}>
                    {role.name}
                  </Link>
                </TableCell>
                <TableCell>{stateLabel(held)}</TableCell>
                <TableCell className="text-right">
                  {held === undefined ? null : (
                    <form action={setPersonRoleAction} className="inline">
                      <input name="user_id" type="hidden" value={userId} />
                      <input name="role_id" type="hidden" value={role.id} />
                      <Button
                        name="intent"
                        type="submit"
                        value={held ? "revoke" : "grant"}
                        variant={held ? "outline" : "default"}
                      >
                        {held ? `Revoke ${role.name}` : `Grant ${role.name}`}
                      </Button>
                    </form>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** Organisation role assignments held by this person, with revoke. Empty state shown. */
export function PersonAssignments({
  assignments,
  roleNames,
  userId,
}: {
  assignments: readonly UserRoleAssignmentPublic[];
  roleNames: ReadonlyMap<string, string>;
  userId: string;
}) {
  if (assignments.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No organisation roles. Plain console roles are listed above.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Role</TableHead>
            <TableHead>Organisation</TableHead>
            <TableHead>State</TableHead>
            <TableHead className="text-right">Change</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {assignments.map((assignment) => (
            <TableRow key={assignment.id}>
              <TableCell className="font-medium">
                {roleNames.get(assignment.role_id) ?? "Unknown role"}
              </TableCell>
              <TableCell>{assignment.organisation_id}</TableCell>
              <TableCell>
                {assignment.is_effective ? (
                  "Active"
                ) : (
                  <Badge variant="outline">Ended</Badge>
                )}
              </TableCell>
              <TableCell className="text-right">
                <form action={revokeAssignmentAction} className="inline">
                  <input name="user_id" type="hidden" value={userId} />
                  <input
                    name="assignment_id"
                    type="hidden"
                    value={assignment.id}
                  />
                  <Button type="submit" variant="outline">
                    Revoke
                  </Button>
                </form>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
