(() => {
  // Ni Hao export upload: drop the CSV on the box to open the preview, and keep
  // the Confirm button's count in step with the ticks and dropdowns.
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
    if (form && button) {
      const update = () => {
        const n = new FormData(form).getAll("link").filter(Boolean).length;
        button.textContent = n ? `Confirm and save ${n} link${n === 1 ? "" : "s"}` : "Nothing to save yet";
        button.disabled = !n;
      };
      form.addEventListener("change", update);
      window.addEventListener("pageshow", update);
      update();
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup);
  else setup();
})();
