// Phone: a list's filters sit behind one "Filters" button, so the records show first
// (Em, 2026-12-22). The search box and its button stay. Desktop keeps the full row.
(() => {
  const start = () => {
    document.querySelectorAll("form.search").forEach((form) => {
      const controls = [...form.children].filter((el) => el.matches("label, details.filter-checks"));
      if (controls.length < 3) return;
      const search = controls.find((el) => el.querySelector('input[name="q"]'));
      const submit = [...form.children].find((el) => el.matches("button"));
      if (search) search.classList.add("filters-keep");
      if (submit) submit.classList.add("filters-keep");
      const query = new URLSearchParams(location.search);
      const used = new Set(controls.filter((el) => el !== search)
        .flatMap((el) => [...el.querySelectorAll("input[name], select[name]")].map((field) => field.name))
        .filter((name) => query.get(name))).size;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "filters-toggle filters-keep";
      button.setAttribute("aria-expanded", "false");
      const label = (open) => { button.textContent = open ? "Hide filters" : used ? `Filters (${used} on)` : "Filters"; };
      label(false);
      button.addEventListener("click", () => {
        const open = form.classList.toggle("filters-open");
        button.setAttribute("aria-expanded", String(open));
        label(open);
      });
      if (submit) submit.after(button); else form.append(button);
      form.classList.add("has-filters");
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
