// Lead follow-ups (Em, 2026-12-05): when the message is edited, the Open WhatsApp
// and Text (SMS) buttons send the edited text, not the original.
(() => {
  document.addEventListener("input", (event) => {
    const box = event.target;
    if (!(box instanceof HTMLTextAreaElement) || !box.closest(".followup-card")) return;
    const text = encodeURIComponent(box.value);
    document.querySelectorAll(`[data-followup-source="${CSS.escape(box.id)}"]`).forEach((link) => {
      const href = link.getAttribute("href") || "";
      const key = link.dataset.followupLink === "sms" ? "body" : "text";
      link.setAttribute("href", href.replace(new RegExp(`([?&]${key}=)[^&]*`), `$1${text}`));
    });
  });
})();
