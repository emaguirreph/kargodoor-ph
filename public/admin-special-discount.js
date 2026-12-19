// Edit shipment: Special discount in pesos or %. Shows what the customer pays
// after the discount and the gross margin while the admin types; under 10% it
// shows a red warning and the "Save anyway" tick, which the server requires
// before it saves such a discount. Saving re-checks everything on the server.
(() => {
  const box = document.querySelector("[data-special-discount]");
  const form = box?.closest("form");
  if (!box || !form) return;

  const field = (name) => form.querySelector(`[name="${name}"]`);
  const mode = field("discount_mode");
  const value = field("discount_value");
  const hint = box.querySelector("[data-discount-hint]");
  const warning = box.querySelector("[data-discount-warning]");
  const confirm = box.querySelector("[data-discount-confirm]");
  const tick = confirm?.querySelector("input");
  const transferFee = (Number(box.dataset.transferFee) || 0) / 100;
  const pesoFormat = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
  const peso = (amount) => pesoFormat.format(amount);
  const amountOf = (name) => {
    const raw = String(field(name)?.value ?? "").replace(/[₱,\s]/g, "");
    return raw === "" ? null : Number(raw);
  };

  const update = () => {
    if (value) value.placeholder = mode?.value === "percent" ? "e.g. 10" : "e.g. 1200";
    const typed = Number(String(value?.value ?? "").replace(/[₱,%\s]/g, ""));
    const gross = amountOf("shipping_charge");
    const niHao = amountOf("nihao_cost");
    const extra = amountOf("additional_fee") || 0;
    let text = "";
    let low = false;
    if (typed > 0 && gross !== null && Number.isFinite(gross) && Number.isFinite(typed)) {
      const base = Math.max(gross - Math.min(transferFee, gross), 0);
      const off = mode?.value === "percent" ? Math.round((base * typed) / 100) : Math.round(typed * 100) / 100;
      if (off > base) {
        text = `${peso(off)} is more than the ${peso(base)} base fee (the ₱30 transfer fee is never discounted). `;
        low = false;
      } else {
        const net = gross - off;
        text = `Customer pays ${peso(net)} freight after ${peso(off)} off. `;
        if (niHao !== null && Number.isFinite(niHao) && net + extra > 0) {
          const margin = (net + extra - niHao) / (net + extra);
          const shown = `${(margin * 100).toFixed(1).replace(/\.0$/, "")}%`;
          text += `Gross margin ${shown}. `;
          low = margin < 0.1 - 1e-9;
          if (warning) warning.textContent = `This discount leaves ${shown} gross margin, below the 10% minimum.${margin < 0 ? " You would lose money on this shipment." : ""}`;
        }
      }
    }
    if (hint) {
      if (hint.dataset.initial === undefined) hint.dataset.initial = hint.textContent;
      hint.textContent = text
        ? `${text}Off the base fee, not the ₱30 transfer fee. ${hint.dataset.limit || ""}`
        : hint.dataset.initial;
    }
    if (warning) warning.hidden = !low;
    if (confirm) confirm.hidden = !low;
    if (!low && tick) tick.checked = false;
  };

  for (const name of ["discount_mode", "discount_value", "shipping_charge", "nihao_cost", "additional_fee"]) {
    const element = field(name);
    if (!element) continue;
    element.addEventListener("input", update);
    element.addEventListener("change", update);
  }
  // The KargoDoor charge and Ni Hao cost boxes can be filled in from the rates after the page loads.
  setInterval(update, 1500);
  update();
})();
