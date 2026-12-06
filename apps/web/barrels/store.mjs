// Store behaviour for the barrels.gd home page (progressive enhancement; every
// app stays listed without this script).
//
// Search filters every app in the store as you type: the featured strip, the
// shelves and the listings. A group or section with no match is hidden or says
// so. The count line counts the listings only, so each app is counted once.
// A category link in the nav whose group the search has hidden is disabled
// (no href) until the search clears, so it cannot dead-end.
//
// The featured strip gets Previous and Next buttons that scroll it by one card.
// They are added here, so without JavaScript the strip still scrolls by hand.
// Each button is aria-disabled at the end it cannot go past (focus stays on
// it, and its click does nothing), and both are hidden
// when every card fits. Nothing advances on its own, and reduced motion turns
// the smooth scroll off.
const input = document.getElementById("store-search-input");
const status = document.getElementById("store-search-status");
const WHITESPACE = /\s+/u;
const LISTING = "listing";
const sections = [...document.querySelectorAll("[data-store-section]")];
const navLinks = [...document.querySelectorAll("[data-nav-group]")];
// The strip's Previous/Next state, set once the strip exists (below). A search
// changes which cards show, so it must be refreshed without a scroll event.
let refreshStrip = () => undefined;

// Shows the items that match every word, with their slots; returns the counts.
function markItems(section, words) {
  let shown = 0;
  let total = 0;
  for (const item of section.querySelectorAll("[data-search]")) {
    total += 1;
    const match = words.every((word) => item.dataset.search.includes(word));
    item.hidden = !match;
    if (match) shown += 1;
  }
  return { shown, total };
}

// A group with no match is hidden while a search runs.
function hideGroups(section, query) {
  for (const group of section.querySelectorAll(".store-group")) {
    const inGroup = [...group.querySelectorAll("[data-search]")].filter(
      (item) => !item.hidden
    ).length;
    group.hidden = query !== "" && inGroup === 0;
  }
}

// A nav link to a category the search has hidden would go nowhere: disable it
// until the search clears. The original address is kept in data-href.
function syncNavLinks() {
  for (const link of navLinks) {
    link.dataset.href ??= link.getAttribute("href");
    const group = document
      .getElementById(link.dataset.navGroup)
      ?.closest(".store-group");
    if (group?.hidden) {
      link.removeAttribute("href");
      link.setAttribute("aria-disabled", "true");
    } else {
      link.setAttribute("href", link.dataset.href);
      link.removeAttribute("aria-disabled");
    }
  }
}

function filterStore(query) {
  const words = query ? query.split(WHITESPACE) : [];
  let counted = 0;
  for (const section of sections) {
    const { shown, total } = markItems(section, words);
    hideGroups(section, query);
    const noMatch = section.querySelector(".no-match");
    if (noMatch) noMatch.hidden = !(query !== "" && total > 0 && shown === 0);
    if (section.dataset.storeSection === LISTING) counted += shown;
  }
  syncNavLinks();
  return counted;
}

if (input && status) {
  input.addEventListener("input", () => {
    const query = input.value.trim().toLowerCase();
    const shown = filterStore(query);
    refreshStrip();
    status.textContent = query
      ? `${shown} ${shown === 1 ? "app matches" : "apps match"}`
      : "";
  });
}

// Previous and Next for the featured strip.
const strip = document.querySelector("[data-strip]");
const controls = document.querySelector("[data-strip-controls]");
if (strip && controls) {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const step = (direction) => {
    const card = strip.querySelector(".strip-item");
    const gap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0;
    const distance = card
      ? card.getBoundingClientRect().width + gap
      : strip.clientWidth;
    strip.scrollBy({
      left: direction * distance,
      behavior: reduceMotion.matches ? "auto" : "smooth",
    });
  };
  const buttons = [
    ["Previous", "Previous featured app", -1],
    ["Next", "Next featured app", 1],
  ].map(([label, name, direction]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button-link-quiet";
    button.textContent = label;
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-controls", strip.id);
    button.addEventListener("click", () => {
      // An end button ignores the click and keeps keyboard focus (#2746 review).
      if (button.getAttribute("aria-disabled") !== "true") step(direction);
    });
    controls.append(button);
    return button;
  });
  const [previous, next] = buttons;
  // The ends and the overflow: an end the strip cannot scroll past is marked
  // aria-disabled (not disabled, so focus stays on it),
  // and with no overflow at all the controls are hidden.
  const update = () => {
    const overflows = strip.scrollWidth - strip.clientWidth > 1;
    controls.hidden = !overflows;
    previous.setAttribute("aria-disabled", String(strip.scrollLeft <= 1));
    next.setAttribute(
      "aria-disabled",
      String(strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1)
    );
  };
  strip.addEventListener("scroll", update, { passive: true });
  strip.addEventListener("scrollend", update);
  window.addEventListener("resize", update);
  update();
  refreshStrip = update;
}
