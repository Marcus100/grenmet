import { type Problem, problemMessage } from "@/lib/problems";
import type { ProductChoice } from "@/lib/shop-api";

interface ProductListProps {
  readonly onRetry: () => void;
  readonly problem: Problem | null;
  /** null while the list is loading. */
  readonly products: ProductChoice[] | null;
}

/** A price in words for people: minor units shown as major units, e.g. "XCD 12.50". */
export function formatPrice(
  amountMinor: number | null,
  currency: string | null
): string {
  if (amountMinor === null || currency === null) {
    return "No price yet";
  }
  return `${currency} ${(amountMinor / 100).toFixed(2)}`;
}

/** The business's products, read only. Selling comes in a later slice. */
export function ProductList({ products, problem, onRetry }: ProductListProps) {
  if (problem) {
    return (
      <section className="flex flex-col gap-4">
        <p
          className="bg-pwa-surface text-pwa-bad rounded-lg p-3 text-base"
          role="alert"
        >
          {problemMessage(problem)}
        </p>
        <button
          className="bg-pwa-accent text-pwa-on-accent min-h-11 rounded-lg px-4 font-semibold"
          onClick={onRetry}
          type="button"
        >
          Try again
        </button>
      </section>
    );
  }
  if (products === null) {
    return (
      <p className="text-pwa-muted text-base" role="status">
        Loading products…
      </p>
    );
  }
  if (products.length === 0) {
    return (
      <p className="bg-pwa-surface rounded-lg p-3 text-base" role="status">
        No products yet.
      </p>
    );
  }
  return (
    <section aria-labelledby="products-title" className="flex flex-col gap-3">
      <h2 className="text-2xl font-semibold tracking-tight" id="products-title">
        Products
      </h2>
      <ul className="divide-pwa-rule flex flex-col divide-y">
        {products.map((product) => (
          <li
            className="flex items-center justify-between gap-3 py-3"
            key={product.id}
          >
            <span className="min-w-0 font-semibold break-words">
              {product.name}
            </span>
            <span className="text-pwa-muted shrink-0 text-sm">
              {formatPrice(product.currentPriceMinor, product.currency)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
