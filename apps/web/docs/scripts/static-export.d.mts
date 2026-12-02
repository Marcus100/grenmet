export declare function assertNodeRuntime(
  version: string,
  hasImportMeta: boolean
): void;

export declare const PRODUCTION_API_URL: string;
export declare const STAGING_API_URL: string;

/** The FastAPI origin the browser calls, chosen at build time (see static-export.mjs). */
export declare function apiBaseUrl(
  env: Readonly<Record<string, string | undefined>>
): string;
