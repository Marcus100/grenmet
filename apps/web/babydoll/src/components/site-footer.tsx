import Image from "next/image";
import Link from "next/link";
import { BUSINESS, NAV } from "@/data/site";

/**
 * The light footer: logo and name, the Explore links, the copyright and the
 * Barrels credit. The studio's address, its appointment wording and its social
 * links live in the contact band on the home page, so they are not repeated here.
 */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-grid">
        <Link aria-label={`${BUSINESS.name} home`} className="brand" href="/">
          <Image alt="" height={42} src="/logo.jpg" width={42} />
          <span>{BUSINESS.name}</span>
        </Link>
        <div>
          <h2 className="footer-heading">Explore</h2>
          <nav aria-label="Footer" className="footer-links">
            {NAV.slice(1).map((item) => (
              <Link href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="legal">
          <span>© 2026 {BUSINESS.legalName} · Grenada</span>
          <span>
            Website by <a href="https://barrels.gd/">Barrels Grenada</a>
          </span>
        </div>
      </div>
    </footer>
  );
}
