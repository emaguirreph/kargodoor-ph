// Small copy icon on every customer message box in the admin (Em, 2026-12-19).
// Message boxes are the textareas with an id and no name (form fields always have a name).
(() => {
  const copyIcon = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const doneIcon = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

  const addStyle = () => {
    const style = document.createElement("style");
    style.textContent = ".k-copy-wrap{position:relative;display:block}"
      + ".k-copy-wrap>textarea{padding-right:46px}"
      + ".k-copy-icon{position:absolute;top:8px;right:8px;z-index:1;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;min-height:0;margin:0;padding:0;border:1px solid var(--k-line,#c6dce9);border-radius:8px;background:#fff;color:var(--k-blue,#0753ad);cursor:pointer;box-shadow:0 1px 3px rgba(0,40,120,.12)}"
      + ".k-copy-icon:hover{background:var(--k-surface-2,#eef3fb)}"
      + ".k-copy-icon[data-copied]{color:#fff;background:#1a9b4b;border-color:#1a9b4b}";
    document.head.appendChild(style);
  };

  const copy = async (button, source) => {
    const value = source.value;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(value);
    } catch {
      source.focus();
      source.select();
      source.setSelectionRange(0, value.length);
      if (!document.execCommand("copy")) return;
    }
    button.innerHTML = doneIcon;
    button.setAttribute("data-copied", "");
    button.setAttribute("aria-label", "Copied");
    window.setTimeout(() => {
      button.innerHTML = copyIcon;
      button.removeAttribute("data-copied");
      button.setAttribute("aria-label", "Copy message");
    }, 1600);
  };

  const init = () => {
    const boxes = document.querySelectorAll("textarea[id]:not([name])");
    if (!boxes.length) return;
    addStyle();
    boxes.forEach((source) => {
      if (source.parentElement?.classList.contains("k-copy-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "k-copy-wrap";
      source.parentNode.insertBefore(wrap, source);
      wrap.appendChild(source);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "k-copy-icon";
      button.title = "Copy message";
      button.setAttribute("aria-label", "Copy message");
      button.innerHTML = copyIcon;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        void copy(button, source);
      });
      wrap.appendChild(button);
    });
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
