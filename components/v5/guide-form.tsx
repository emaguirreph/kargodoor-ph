"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { trackEvent } from "@/lib/analytics";
import { GUIDE_PATH, GUIDE_PDF, GUIDE_TIMING } from "@/lib/landed-cost-guide";

const empty = { fullName: "", phone: "", email: "", item: "", timing: "", website: "", consent: false };

export function GuideForm() {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const done = useRef<HTMLDivElement>(null);
  // The thank-you box is much shorter than the form, so on a phone it would end up above the screen.
  useEffect(() => { if (sent) done.current?.scrollIntoView({ block: "center" }); }, [sent]);
  const set = (patch: Partial<typeof empty>) => setForm((current) => ({ ...current, ...patch }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (!form.fullName.trim() || !form.phone.trim() || !form.email.trim() || !form.item.trim() || !form.timing) return setError("Please fill in all the boxes.");
    if (!form.consent) return setError("Please tick the box so we can send you the guide.");
    setSending(true);
    try {
      const response = await fetch("/api/leads/guide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const body = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error || "We could not save your details.");
      trackEvent("generate_lead");
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not save your details.");
    } finally { setSending(false); }
  };

  if (sent) return (
    <div className="panel sourcing-form" role="status" ref={done}>
      <h3>YOUR GUIDE IS READY</h3>
      <p>Open it now, or save the PDF. We are also sending the link to your email.</p>
      <Link className="btn btn-green" href={GUIDE_PATH}>OPEN THE GUIDE <span className="arr">→</span></Link>
      <a className="btn btn-outline" href={GUIDE_PDF} download>SAVE THE PDF</a>
    </div>
  );

  return (
    <form className="panel sourcing-form" id="get-guide" onSubmit={submit} noValidate>
      <h3>GET THE FREE GUIDE</h3>
      <div className="field">
        <label htmlFor="g-name">FULL NAME</label>
        <input id="g-name" required autoComplete="name" maxLength={160} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} />
      </div>
      <div className="row2">
        <div className="field">
          <label htmlFor="g-phone">MOBILE NUMBER</label>
          <input id="g-phone" required type="tel" autoComplete="tel" maxLength={40} placeholder="09XX XXX XXXX" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="g-email">EMAIL</label>
          <input id="g-email" required type="email" autoComplete="email" maxLength={254} value={form.email} onChange={(e) => set({ email: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="g-item">WHAT DO YOU WANT TO IMPORT?</label>
        <input id="g-item" required maxLength={200} placeholder="Example: bags, tumblers, LED lights" value={form.item} onChange={(e) => set({ item: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="g-when">WHEN DO YOU PLAN TO SHIP?</label>
        <select id="g-when" required value={form.timing} onChange={(e) => set({ timing: e.target.value })}>
          <option value="" disabled>Choose one</option>
          {GUIDE_TIMING.map((value) => <option key={value}>{value}</option>)}
        </select>
      </div>
      <input hidden name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={(e) => set({ website: e.target.value })} />
      <label className="consent">
        <input required type="checkbox" checked={form.consent} onChange={(e) => set({ consent: e.target.checked })} />
        <span>I agree that KargoDoor PH may send me the guide and contact me about shipping. See our <Link href="/privacy-policy">privacy policy</Link>.</span>
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <button className="btn btn-green" disabled={sending}>{sending ? "SENDING…" : <>GET THE FREE GUIDE <span className="arr">→</span></>}</button>
    </form>
  );
}
