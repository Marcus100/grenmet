import { Badge } from "@barrelsgd/ui/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@barrelsgd/ui/components/ui/table";
import Link from "next/link";
import { listRoles, ROLE_LIST_SIZE } from "@/lib/roles-api";
import { unreadable } from "@/lib/roles-errors";

/** Every role with its permission count and holder count. Empty and error states shown. */
export async function RolesSection({ accessToken }: { accessToken: string }) {
  let page: Awaited<ReturnType<typeof listRoles>>;
  try {
    page = await listRoles(accessToken);
  } catch (error) {
    return (
      <p className="text-destructive text-sm" role="alert">
        {unreadable(error, "admin-roles")}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        {page.count} {page.count === 1 ? "role" : "roles"}
        {page.count > page.data.length
          ? `. Showing the first ${ROLE_LIST_SIZE}.`
          : "."}
      </p>
      {page.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No roles yet. Create the first role above.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Permissions</TableHead>
                <TableHead className="text-right">Holders</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.data.map((role) => (
                <TableRow key={role.id}>
                  <TableCell className="font-medium">
                    <Link className="underline" href={`/roles/${role.id}`}>
                      {role.name}
                    </Link>
                    {role.holder_count === 0 ? (
                      <Badge className="ml-2" variant="outline">
                        No holders
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {role.description || "No description"}
                  </TableCell>
                  <TableCell className="text-right">
                    {role.permission_keys.length}
                  </TableCell>
                  <TableCell className="text-right">
                    {role.holder_count}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
