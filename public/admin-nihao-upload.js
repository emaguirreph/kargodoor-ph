(() => {
  // Ni Hao export upload: drop the CSV on the box to open the preview, and keep
  // the Confirm button's count in step with the ticks and dropdowns. Ignore hides a
  // row in this preview and leaves it out of the save; Undo brings it back.
  const setup = () => {
    const zone = document.querySelector("[data-nihao-upload]");
    const input = zone?.querySelector('input[type="file"]');
    if (zone && input) {
      const status = zone.querySelector("[data-nihao-upload-status]");
      const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
      const mark = (on) => zone.classList.toggle("is-dragover", on);
      zone.addEventListener("submit", () => { if (status) status.textContent = "Reading the file…"; });
      zone.addEventListener("dragleave", (event) => { if (!zone.contains(event.relatedTarget)) mark(false); });
      zone.addEventListener("drop", (event) => {
        if (!hasFiles(event)) return;
        const files = event.dataTransfer.files;
        if (files.length !== 1) { if (status) status.textContent = "Drop one file only."; return; }
        input.files = files;
        zone.requestSubmit();
      });
      // A file dropped beside the box should not open in the browser.
      window.addEventListener("dragover", (event) => { if (hasFiles(event)) { event.preventDefault(); mark(zone.contains(event.target)); } });
      window.addEventListener("drop", (event) => { if (hasFiles(event)) { event.preventDefault(); mark(false); } });
    }
    const form = document.querySelector("[data-nihao-confirm]");
    const button = form?.querySelector('button[type="submit"]');
    let update = () => {};
    if (form && button) {
      update = () => {
        const n = new FormData(form).getAll("link").filter(Boolean).length + form.querySelectorAll('[name="status"]:checked:not(:disabled)').length;
        button.textContent = n ? `Review ${n} change${n === 1 ? "" : "s"}` : "Nothing to change yet";
        button.disabled = !n;
      };
      form.addEventListener("change", update);
      window.addEventListener("pageshow", update);
      update();
    }
    let tally = () => {};
    const apply = document.querySelector("[data-nihao-apply]");
    const yes = apply?.querySelector('button[type="submit"]');
    if (apply && yes) {
      tally = () => {
        const n = apply.querySelectorAll('[name="apply"]:checked:not(:disabled)').length;
        yes.textContent = n ? `Yes, update ${n} shipment${n === 1 ? "" : "s"}` : "Nothing to save";
        yes.disabled = !n;
      };
      apply.addEventListener("change", tally);
      window.addEventListener("pageshow", tally);
      tally();
    }
    const ignored = document.querySelector("[data-nihao-ignored]");
    if (ignored) {
      const list = ignored.querySelector("ul");
      const refresh = (group) => {
        const n = group.querySelectorAll("tbody tr:not([hidden])").length;
        group.querySelector("[data-nihao-count]").textContent = n;
        const tile = document.querySelector(`.nu-sum a[href="#${group.id}"] b`);
        if (tile) tile.textContent = n;
        group.hidden = !n;
        ignored.querySelector("[data-nihao-count]").textContent = list.children.length;
        ignored.hidden = !list.children.length;
        update();
        tally();
      };
      const setIgnored = (row, on) => {
        row.hidden = on;
        // A disabled tick or dropdown is not sent with the form.
        row.querySelectorAll('[name="link"], [name="status"], [name="apply"]').forEach((field) => { field.disabled = on; });
      };
      document.addEventListener("click", (event) => {
        const ignore = event.target.closest?.("[data-nihao-ignore]");
        if (!ignore) return;
        const row = ignore.closest("tr");
        const group = row.closest("[data-nihao-group]");
        const item = document.createElement("li");
        const name = document.createElement("span");
        const cell = row.querySelector("td[data-label]");
        name.textContent = [cell.querySelector("strong, a"), cell.querySelector("small")].map((part) => part?.textContent).filter(Boolean).join(" · ");
        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "secondary";
        undo.textContent = "Undo";
        undo.setAttribute("aria-label", `Undo ignore for ${cell.querySelector("strong, a").textContent}`);
        undo.addEventListener("click", () => {
          setIgnored(row, false);
          item.remove();
          refresh(group);
          ignore.focus();
        });
        item.append(name, undo);
        list.append(item);
        setIgnored(row, true);
        refresh(group);
        undo.focus({ preventScroll: true });
      });
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();
})();
