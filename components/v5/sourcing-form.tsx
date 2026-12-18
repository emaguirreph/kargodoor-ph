"use client";

import { useState, type FormEvent } from "react";
import { MessengerLink } from "@/components/messenger-link";
import { trackEvent } from "@/lib/analytics";
import { SOURCING_NEEDS, type SourcingNeed } from "@/lib/sourcing";

const empty = { fullName: "", phone: "", email: "", product: "", need: SOURCING_NEEDS[0] as SourcingNeed, quantity: "", details: "", consent: false };

export function SourcingForm() {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const set = (patch: Partial<typeof empty>) => setForm((current) => ({ ...current, ...patch }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (!form.fullName.trim() || !form.phone.trim() || !form.product.trim()) return setError("Please fill in your name, mobile number, and what you are looking for.");
    if (!form.consent) return setError("Please tick the box so we can contact you.");
    setSending(true);
    try {
      const response = await fetch("/api/leads/sourcing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const body = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error || "We could not send your inquiry.");
      trackEvent("generate_lead");
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not send your inquiry.");
    } finally { setSending(false); }
  };

  if (sent) {
    return (
      <div className="panel sourcing-form" role="status">
        <h3>THANK YOU! WE GOT YOUR INQUIRY.</h3>
        <p>Our team will message you on the number you gave us. If you have photos or links of the product, send them to us on Messenger so we can find it faster.</p>
        <MessengerLink className="btn btn-green" target="_blank" rel="noopener noreferrer" analyticsEvent="contact">
          SEND PHOTOS ON MESSENGER <span className="arr">→</span>
        </MessengerLink>
      </div>
    );
  }

  return (
    <form className="panel sourcing-form" onSubmit={submit} noValidate>
      <h3>CONTACT US FOR A QUOTE</h3>
      <div className="field">
        <label htmlFor="src-product">WHAT ARE YOU LOOKING FOR?*</label>
        <input id="src-product" required maxLength={200} placeholder="Example: Kitchen organizers, LED lights, tumblers" value={form.product} onChange={(e) => set({ product: e.target.value })} />
      </div>
      <div className="row2">
        <div className="field">
          <label htmlFor="src-need">TYPE</label>
          <select id="src-need" value={form.need} onChange={(e) => set({ need: e.target.value as SourcingNeed })}>
            {SOURCING_NEEDS.map((need) => <option key={need}>{need}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="src-qty">QUANTITY <span className="opt">(optional)</span></label>
          <input id="src-qty" maxLength={80} placeholder="Example: 500 pcs" value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="src-details">DETAILS <span className="opt">(optional)</span></label>
        <textarea id="src-details" rows={3} maxLength={1000} placeholder="Size, color, logo or printing, product links, target budget, deadline…" value={form.details} onChange={(e) => set({ details: e.target.value })} />
      </div>
      <div className="row2">
        <div className="field">
          <label htmlFor="src-name">FULL NAME*</label>
          <input id="src-name" required maxLength={160} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="src-phone">MOBILE / VIBER / WHATSAPP*</label>
          <input id="src-phone" required type="tel" maxLength={40} value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="src-email">EMAIL <span className="opt">(optional)</span></label>
        <input id="src-email" type="email" maxLength={254} value={form.email} onChange={(e) => set({ email: e.target.value })} />
      </div>
      <label className="consent">
        <input required type="checkbox" checked={form.consent} onChange={(e) => set({ consent: e.target.checked })} /> I agree to be contacted by KargoDoor PH about my sourcing inquiry.
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <button className="btn btn-green" disabled={sending}>{sending ? "SENDING…" : <>CONTACT US FOR A QUOTE <span className="arr">→</span></>}</button>
      <small className="muted">No payment needed to ask. We reply with options and a quote.</small>
    </form>
  );
}
