"use client";

import { InstallHint } from "@barrelsgd/pwa-kit/components/install-hint";
import { markInstallValue } from "@barrelsgd/pwa-kit/lib/install-state";
import { useEffect } from "react";
import { INSTALL_APP_ID } from "@/lib/install-id";

/**
 * Goes under the receipt of a sale that was just recorded, and nowhere else.
 * Being on screen is the moment of value: the first completed sale lets the
 * install hint show, here and under later receipts. It knows nothing about the
 * sale and never touches the till's own storage.
 */
export function InstallAfterSale() {
  useEffect(() => {
    markInstallValue(INSTALL_APP_ID);
  }, []);

  return (
    <InstallHint
      appId={INSTALL_APP_ID}
      benefit="Add Shop Keeper to your home screen to open it in one tap."
      title="Install Shop Keeper"
    />
  );
}
