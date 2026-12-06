// Store behaviour for the barrels.gd home page (progressive enhancement; every
// app stays listed without this script).
//
// Search filters every app in the store as you type: the featured strip, the
// shelves and the listings. A group or section with no match is hidden or says
// so. The count line counts the listings only, so each app is counted once.
//
// The featured strip gets Previous and Next buttons that scroll it by one card.
// They are added here, so without JavaScript the strip still scrolls by hand.
// Nothing advances on its own, and reduced motion turns the smooth scroll off.
const input = document.getElementById("store-search-input");
const status = document.getElementById("store-search-status");
const WHITESPACE = /\s+/u;
const LISTING = "listing";
const sections = [...document.querySelectorAll("[data-store-section]")];

function filterStore(query) {
  const words = query ? query.split(WHITESPACE) : [];
  let counted = 0;
  for (const section of sections) {
    let shown = 0;
    let total = 0;
    for (const item of section.querySelectorAll("[data-search]")) {
      total += 1;
      const match = words.every((word) => item.dataset.search.includes(word));
      item.hidden = !match;
      if (match) shown += 1;
    }
    for (const group of section.querySelectorAll(".store-group")) {
      const inGroup = [...group.querySelectorAll("[data-search]")].filter(
        (item) => !item.hidden
      ).length;
      group.hidden = query !== "" && inGroup === 0;
    }
    const noMatch = section.querySelector(".no-match");
    if (noMatch) noMatch.hidden = !(query !== "" && total > 0 && shown === 0);
    if (section.dataset.storeSection === LISTING) counted += shown;
  }
  return counted;
}

if (input && status) {
  input.addEventListener("input", () => {
    const query = input.value.trim().toLowerCase();
    const shown = filterStore(query);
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
  for (const [label, direction] of [
    ["Previous", -1],
    ["Next", 1],
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button-link-quiet";
    button.textContent = label;
    button.setAttribute("aria-controls", strip.id);
    button.addEventListener("click", () => step(direction));
    controls.append(button);
  }
}
