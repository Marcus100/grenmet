---
colors:
  background: "#ffffff"
  foreground: "#111111"
  muted: "#5c5c5c"
  surface: "#f5f5f5"
  line: "#e3e3e3"
  accent: "#0a66ff"
  link: "#0a57d6"
  dark-background: "#0d0d0f"
  dark-foreground: "#ffffff"
  dark-muted: "#c9c9c9"
  dark-accent: "#4d94ff"
---

# Barrels Grenada

Brand "Plain with a mark" (owner decision, 3 Dec 2026, issue #2475). A white
ground, ink text, one blue for the main action, and nothing else: app icons
carry the colour and the brand stays quiet. Light is the default; dark follows
the device (`prefers-color-scheme`), with no switch.

**Colour.** Tokens are `--barrels-*` in `apps/web/barrels/brand.css`. Light:
ground `#ffffff`, ink `#111111`, muted text `#5c5c5c`, mist surface `#f5f5f5`,
line `#e3e3e3`, blue `#0a66ff` for the main action, link text `#0a57d6` (the
blue is too light for small text on white). Dark: ground `#0d0d0f`, text
`#ffffff`, muted `#c9c9c9`, blue lifts to `#4d94ff`; a label on the lifted blue
is the dark ground, not white (white fails contrast there). Mist and line have
derived dark values. Form field borders use the stronger `--barrels-field-line`
so the field edge meets 3:1. Use the blue for one main action per view; a
second action is an outline button. Status messages keep ink text and carry
tone with a coloured rule; errors are never colour-only.

**Type.** Manrope, self-hosted as one variable file, at weights 400, 500, 600
and 800. Headings are 800 with tight tracking (`--barrels-tracking-heading`).
Sizes and line heights are the shared UI scale.

**Logo.** Mark A, "Bands": three stacked rounded bars in a 48 by 48 box, the
outer two ink and the wider middle one blue. On dark the outer bars are white
and the middle `#4d94ff`; on a blue tile all three are white. The lockup is the
mark, then the word "Barrels" in Manrope 800 at about -0.045em tracking. Files
are in `apps/web/barrels/brand/` (`mark`, `mark-dark`, `mark-white`, `lockup`,
`lockup-dark`, `app-icon`), with `favicon.svg`, `favicon.ico` and
`apple-touch-icon.png` at the site root. The site header draws the mark inline
so it follows the theme. The app icon is a full-bleed blue square with the
white mark inside the maskable safe zone. **Open:** the mark still needs a
careful final redraw and a check that no similar mark is in use in Grenada or
the region; treat the current files as working drafts until then.

**Layout today.** Static company hub: spacious, left-aligned headings; home
(who Barrels is, the client boundary, newsletter sign-up), services, products
(live and coming soon), contact (message form) and a subscription status page.
No animation. Products are listed on the home page and the products page: four
live links to their hosts and four "Coming soon" entries without links. Forms
use plain fields with visible labels, inline messages tied to each field by
`aria-describedby`, and a polite live region for the result. Optional analytics
is consent-controlled: show a compact first-visit cookie card with Read more,
Accept and Deny. Center it on desktop; keep it within the mobile viewport.
Browser opt-out disables analytics without counting as an explicit saved
choice. The footer keeps the author's personal site link.

**Next.** barrels.gd becomes the app store for Grenada. The store layout (your
apps, one featured card, "Available now", "Coming soon", "Put your business on
Barrels"), app pages and the "Work with us" page follow in later slices of
#2475; this document covers the brand foundation only.

Source: `apps/web/barrels/` (`brand.css` for tokens, `style.css` for use). No
GMS palette or assets. Mobile hides the secondary geographic label; keyboard
focus stays visible in the focus blue. Copy is draft until the owner edits it.
