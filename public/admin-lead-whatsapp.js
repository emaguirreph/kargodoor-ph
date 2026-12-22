// Tapping WhatsApp on a lead marks it Contacted (Em, 2026-12-23). WhatsApp opens right
// away in its own tab; this saves in the background and updates the page it was tapped on.
(() => {
  document.addEventListener("click", async (event) => {
    const link = event.target instanceof Element && event.target.closest("a[data-lead-whatsapp]");
    if (!link) return;
    const id = link.dataset.leadWhatsapp;
    const say = (text) => {
      const row = link.closest(".actions");
      let note = row.parentElement.querySelector(".lead-wa-note");
      if (!note) {
        note = document.createElement("p");
        note.className = "muted lead-wa-note";
        note.setAttribute("role", "status");
        note.style.margin = "0 0 8px";
        row.after(note);
      }
      note.textContent = text;
    };
    try {
      const body = new FormData();
      body.set("csrf", link.dataset.csrf);
      body.set("id", id);
      body.set("action", "whatsapp-opened");
      const response = await fetch("/admin/leads", { method: "POST", body, keepalive: true });
      if (!response.ok) throw new Error(String(response.status));
      const lead = await response.json();
      if (!lead.changed) return;
      // Keep the forms on this page saveable. If someone else changed the lead after this
      // page loaded, leave them alone so saving still warns about it.
      document.querySelectorAll('input[name="revision"]').forEach((field) => {
        const form = field.form;
        if (form.elements.namedItem("id")?.value !== id || field.value !== lead.previous) return;
        field.value = lead.revision;
        const set = (name, value) => { const box = form.elements.namedItem(name); if (box) box.value = value; };
        set("contacted_status", lead.contacted);
        set("contact_method", lead.method);
      });
      say("✓ Marked as Contacted. Didn't send it? Set Contacted back to No.");
    } catch {
      say("WhatsApp opened, but Contacted was not saved. Please set Contacted to Yes yourself.");
    }
  });
})();
