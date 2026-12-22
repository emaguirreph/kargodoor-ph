// WhatsApp and Send email buttons under each status notification (Em, 2026-12-22):
// both use the message as edited in the box above them.
(() => {
  document.addEventListener("input", (event) => {
    const box = event.target;
    if (!(box instanceof HTMLTextAreaElement) || !box.id) return;
    document.querySelectorAll(`[data-send-link="${CSS.escape(box.id)}"]`).forEach((link) => {
      // Email apps need the line breaks as CRLF.
      const text = link.href.startsWith("mailto:") ? box.value.replace(/\r?\n/g, "\r\n") : box.value;
      link.href = link.href.replace(/([?&](?:text|body)=)[^&]*/, (_, key) => key + encodeURIComponent(text));
    });
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    const box = form.dataset?.sendForm && document.getElementById(form.dataset.sendForm);
    if (!box) return;
    form.elements.namedItem("message").value = box.value;
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = form.target === "_blank" ? "Sent in the new tab" : "Sending…";
  });
})();
