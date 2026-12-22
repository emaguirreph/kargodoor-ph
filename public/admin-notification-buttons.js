// WhatsApp and Send email buttons under each status notification (Em, 2026-12-22):
// both use the message as edited in the box above them.
(() => {
  document.addEventListener("input", (event) => {
    const box = event.target;
    if (!(box instanceof HTMLTextAreaElement) || !box.id) return;
    const link = document.querySelector(`[data-send-link="${CSS.escape(box.id)}"]`);
    if (link) link.href = link.href.replace(/([?&]text=)[^&]*/, (_, key) => key + encodeURIComponent(box.value));
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    const box = form.dataset?.sendForm && document.getElementById(form.dataset.sendForm);
    if (!box) return;
    form.elements.namedItem("message").value = box.value;
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Sending…";
  });
})();
