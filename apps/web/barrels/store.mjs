// Store search for the barrels.gd home page: filters the app rows and cards
// as you type. Progressive enhancement; without it every app stays listed.
// During a search a category with no match is hidden, and a section with no
// match at all says so.
const input = document.getElementById("store-search-input");
const status = document.getElementById("store-search-status");
const sections = [...document.querySelectorAll("#available, #coming-soon")];
const WHITESPACE = /\s+/u;

if (input && status) {
  input.addEventListener("input", () => {
    const query = input.value.trim().toLowerCase();
    const words = query.split(WHITESPACE);
    let shown = 0;
    for (const section of sections) {
      let inSection = 0;
      for (const group of section.querySelectorAll(".store-group")) {
        let inGroup = 0;
        for (const item of group.querySelectorAll("[data-search]")) {
          const match = words.every((word) =>
            item.dataset.search.includes(word)
          );
          item.hidden = !match;
          if (match) inGroup += 1;
        }
        group.hidden = query !== "" && inGroup === 0;
        inSection += inGroup;
      }
      const noMatch = section.querySelector(".no-match");
      if (noMatch) noMatch.hidden = query === "" || inSection > 0;
      shown += inSection;
    }
    status.textContent = query
      ? `${shown} ${shown === 1 ? "app matches" : "apps match"}`
      : "";
  });
}
