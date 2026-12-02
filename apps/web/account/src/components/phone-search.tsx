"use client";

import { Button } from "@barrelsgd/ui/components/ui/button";
import { Search } from "@barrelsgd/ui/lib/icons";
import { useState } from "react";
import { AccountSearch } from "@/components/account-search";

/**
 * The phone's "Search" outlined button. It opens the search box in the same
 * 48 px slot, so nothing around it moves.
 */
export function PhoneSearch() {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-12 flex-1">
      {open ? (
        <AccountSearch />
      ) : (
        <Button
          className="h-12 w-full rounded-full"
          onClick={() => setOpen(true)}
          type="button"
          variant="outline"
        >
          <Search aria-hidden="true" />
          Search
        </Button>
      )}
    </div>
  );
}
