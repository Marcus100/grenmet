// Store search for the barrels.gd home page: filters the app rows and cards
// as you type. Progressive enhancement; without it every app stays listed.
const input = document.getElementById("store-search-input");
const status = document.getElementById("store-search-status");
const items = [...document.querySelectorAll("[data-search]")];
const WHITESPACE = /\s+/u;

if (input && status) {
  input.addEventListener("input", () => {
    const words = input.value.trim().toLowerCase().split(WHITESPACE);
    let shown = 0;
    for (const item of items) {
      const match = words.every((word) => item.dataset.search.includes(word));
      item.hidden = !match;
      if (match) shown += 1;
    }
    status.textContent = input.value.trim()
      ? `${shown} ${shown === 1 ? "app matches" : "apps match"}`
      : "";
  });
}
