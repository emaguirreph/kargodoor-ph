"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { MessengerLink } from "@/components/messenger-link";
import { trackEvent } from "@/lib/analytics";
import {
  cbmFromBox, contactMobileDisplay, itemStatus, otherItem, prohibitedItems, publicEstimate, publicItems,
  quoteRequestMessage, smsLink, whatsappLink, type PublicEstimate,
} from "@/lib/public-pricing";

type Service = "sea" | "air";

const peso = (amount: number) => `₱${amount.toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;
const num = (value: string) => (value.trim() === "" ? NaN : Number(value));

/** Item dropdown: item names A to Z (no categories) + "My item is not on the list". */
export function ItemSelect({ id, name, value, onChange, className, placeholder = "Choose your item" }: { id: string; name?: string; value: string; onChange: (value: string) => void; className?: string; placeholder?: string }) {
  const known = !value || value === otherItem || publicItems.includes(value);
  return (
    <select id={id} name={name} className={className} value={value} onChange={(event) => onChange(event.target.value)} required>
      <option value="">{placeholder}</option>
      {!known && <option value={value}>{value}</option>}
      {publicItems.map((name) => <option key={name} value={name}>{name}</option>)}
      <option value={otherItem}>{otherItem}</option>
    </select>
  );
}

/** "Message us for a quote": ready-made message + WhatsApp, text and Messenger buttons. */
export function QuoteRequest({ item, service, cbm, weight, reason }: { item: string; service: Service; cbm?: number; weight?: number; reason: "approval" | "unlisted" }) {
  const [copied, setCopied] = useState("");
  const text = quoteRequestMessage({
    item, service, cbm: cbm && cbm > 0 ? cbm : undefined, weight: weight && weight > 0 ? weight : undefined,
    note: reason === "approval" ? "It needs approval from your China warehouse. Can you check and send me a quote?" : undefined,
  });
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied("Copied"); } catch { setCopied("Select the message above to copy it"); }
  };
  return (
    <div className="kq">
      <p className="kq-why">
        <b>Message us for a quote.</b>{" "}
        {reason === "approval"
          ? "This item needs approval from our China warehouse first, so our team quotes it."
          : "Your item is not on our list. Our China warehouse needs to approve it before we can give you a price."}
      </p>
      <p className="kq-msg">{text}</p>
      <div className="kq-btns">
        <a className="kq-wa" href={whatsappLink(text)} target="_blank" rel="noopener noreferrer" onClick={() => trackEvent("generate_lead")}>Send on WhatsApp</a>
        <a className="kq-sms" href={smsLink(text)}>Send by text</a>
        <MessengerLink className="kq-fb" target="_blank" rel="noopener noreferrer" analyticsEvent="generate_lead" onClick={() => { void copy(); }}>Messenger (paste it)</MessengerLink>
        <button type="button" className="kq-copy" onClick={copy}>{copied === "Copied" ? "Copied" : "Copy message"}</button>
      </div>
      {copied && copied !== "Copied" && <p className="kq-note">{copied}</p>}
      <p className="kq-note">Our number: <b>{contactMobileDisplay}</b>. WhatsApp and text open with the message already typed. Messenger copies it for you to paste.</p>
    </div>
  );
}

export function ProhibitedList() {
  return (
    <div className="kq-ban">
      <b>Not accepted (prohibited):</b>
      <ul>{prohibitedItems.map((item) => <li key={item}>{item}</li>)}</ul>
      <small>These are reported to the proper authorities and are subject to legal proceedings.</small>
    </div>
  );
}

type Prefill = { service?: Service; item?: string; cbm?: string; weight?: string };

/**
 * Shipping calculator used on /rates-calculator and in the customer portal.
 * leadGate: the first estimate on the public site asks for name + email (saved to admin Leads).
 */
export function ShippingCalculator({ leadGate, bookHref, prefill, onCbm }: {
  leadGate: boolean;
  bookHref: string;
  prefill?: Prefill;
  onCbm?: (cbm: number) => void;
}) {
  const [service, setService] = useState<Service>("sea");
  const [item, setItem] = useState("");
  const [mode, setMode] = useState<"box" | "cbm">("box");
  const [box, setBox] = useState({ l: "", w: "", h: "", n: "1" });
  const [cbm, setCbm] = useState("");
  const [weight, setWeight] = useState("");
  const [shown, setShown] = useState<PublicEstimate | null>(null);
  const [asked, setAsked] = useState(false);
  const [error, setError] = useState("");
  const [leadOpen, setLeadOpen] = useState(false);
  const [lead, setLead] = useState({ fullName: "", email: "", phone: "", consent: false });
  const [leadError, setLeadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [leadCaptured, setLeadCaptured] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const autoSubmit = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { setLeadCaptured(sessionStorage.getItem("kd-calculator-lead-captured") === "1"); } catch { /* private mode */ }
      if (!prefill) return;
      if (prefill.service === "air") setService("air");
      if (prefill.item) setItem(prefill.item.slice(0, 120));
      if (prefill.cbm) { setMode("cbm"); setCbm(prefill.cbm); }
      if (prefill.weight) setWeight(prefill.weight);
      autoSubmit.current = Boolean(prefill.item && prefill.weight && (prefill.cbm || prefill.service === "air"));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [prefill]);

  const boxCbm = cbmFromBox(num(box.l), num(box.w), num(box.h), num(box.n) || 1);
  const cbmValue = mode === "box" ? boxCbm : num(cbm);
  const weightValue = num(weight);
  const status = itemStatus(item);
  const sea = service === "sea";
  const density = sea && cbmValue > 0 && weightValue > 0 ? weightValue / cbmValue : null;
  const volumetric = !sea && cbmValue > 0 ? cbmValue * 167 : null;
  const live = useMemo(() => publicEstimate(service, item, cbmValue > 0 ? cbmValue : 0, weightValue), [service, item, cbmValue, weightValue]);

  useEffect(() => {
    if (!autoSubmit.current || !item) return;
    autoSubmit.current = false;
    formRef.current?.requestSubmit();
  }, [item, cbm, weight]);

  const reset = () => { setShown(null); setAsked(false); setError(""); };

  const reveal = (estimate: PublicEstimate) => {
    setShown(estimate);
    if (sea && cbmValue > 0) onCbm?.(Number(cbmValue.toFixed(3)));
  };

  const calculate = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (status === "missing") return setError("Choose the item you are shipping.");
    if (status === "approval" || status === "unlisted") { setShown(null); setAsked(true); return; }
    if (!(weightValue > 0)) return setError("Enter the Declared Gross Weight in kg.");
    if (sea && !(cbmValue > 0)) return setError(mode === "box" ? "Enter the box length, width and height in cm." : "Enter the Declared Gross CBM.");
    if (!sea && cbm.trim() && !(cbmValue >= 0)) return setError("Enter a valid CBM.");
    if (!live) return setError("Please check the size and weight.");
    trackEvent("calculate_shipping");
    setAsked(true);
    if (!leadGate || leadCaptured) reveal(live);
    else { setLeadError(""); setLeadOpen(true); }
  };

  const submitLead = async (event: FormEvent) => {
    event.preventDefault();
    setLeadError("");
    if (lead.fullName.trim().length < 2) return setLeadError("Please enter your full name.");
    if (!/^\S+@\S+\.\S+$/.test(lead.email.trim())) return setLeadError("Please enter a valid email address.");
    if (!lead.consent) return setLeadError("Please tick the box so we can contact you.");
    setSaving(true);
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: lead.fullName.trim(), email: lead.email.trim(), phone: lead.phone.trim(), consent: true, service, cbm: cbmValue > 0 ? cbmValue : 0, weight: weightValue, item }),
      });
      const body = await response.json() as { error?: string; estimate?: PublicEstimate };
      if (!response.ok || !body.estimate) throw new Error(body.error || "We could not save your inquiry.");
      try { sessionStorage.setItem("kd-calculator-lead-captured", "1"); } catch { /* private mode */ }
      setLeadCaptured(true);
      reveal(body.estimate);
      setLeadOpen(false);
    } catch (cause) {
      setLeadError(cause instanceof Error ? cause.message : "We could not save your inquiry.");
    } finally { setSaving(false); }
  };

  const bookParams = new URLSearchParams({ service, item, ...(cbmValue > 0 ? { cbm: String(Number(cbmValue.toFixed(4))) } : {}), ...(weightValue > 0 ? { weight: String(weightValue) } : {}) });
  const needsUs = asked && (status === "approval" || status === "unlisted");

  return (
    <>
      <div className="methods" role="group" aria-label="Select service">
        <button type="button" className="method" aria-pressed={sea} onClick={() => { setService("sea"); reset(); }}>
          <span className="mi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M2 20c2 1 4 1 6 0s4-1 6 0 4 1 6 0M4 17l-1-5h18l-2 5M6 12V6h6v6M12 9h5v3" /></svg></span>
          <span><b>SEA FREIGHT</b><span>Estimated transit time: 3–5 weeks</span></span>
        </button>
        <button type="button" className="method" aria-pressed={!sea} onClick={() => { setService("air"); reset(); }}>
          <span className="mi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M2 14l20-7-6 13-4-5-5 3 1-5z" /></svg></span>
          <span><b>AIR FREIGHT</b><span>Estimated transit time: 5–7 days</span></span>
        </button>
      </div>

      <div className="calc">
        <form className="panel" ref={formRef} onSubmit={calculate} noValidate>
          <h3>SHIPPING CALCULATOR</h3>
          <div className="field">
            <label htmlFor="calc-item">ITEM</label>
            <ItemSelect id="calc-item" className="kq-select" value={item} onChange={(value) => { setItem(value); reset(); }} />
            <small className="kq-hint">Pick the closest match. The wrong item means the wrong price, and the warehouse may refuse it.</small>
          </div>
          <div className="field">
            <span className="kq-lab">SIZE</span>
            <div className="kq-tabs" role="group" aria-label="How do you know the size?">
              <button type="button" aria-pressed={mode === "box"} onClick={() => { setMode("box"); reset(); }}>L × W × H (cm)</button>
              <button type="button" aria-pressed={mode === "cbm"} onClick={() => { setMode("cbm"); reset(); }}>I know the CBM</button>
            </div>
          </div>
          {mode === "box" ? (
            <>
              <div className="kq-three">
                {(["l", "w", "h"] as const).map((key) => (
                  <div className="field" key={key}>
                    <label htmlFor={`calc-${key}`}>{key === "l" ? "LENGTH (CM)" : key === "w" ? "WIDTH (CM)" : "HEIGHT (CM)"}</label>
                    <input id={`calc-${key}`} type="number" min="0" step="any" inputMode="decimal" value={box[key]} onChange={(event) => { setBox({ ...box, [key]: event.target.value }); reset(); }} />
                  </div>
                ))}
              </div>
              <div className="row2">
                <div className="field">
                  <label htmlFor="calc-boxes">NUMBER OF BOXES</label>
                  <input id="calc-boxes" type="number" min="1" step="1" inputMode="numeric" value={box.n} onChange={(event) => { setBox({ ...box, n: event.target.value }); reset(); }} />
                </div>
                <div className="field">
                  <label htmlFor="calc-cbm-out">DECLARED GROSS CBM</label>
                  <input id="calc-cbm-out" readOnly value={boxCbm > 0 ? String(boxCbm) : ""} placeholder="Calculated automatically" />
                </div>
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="calc-cbm">DECLARED GROSS CBM{sea ? "" : " (OPTIONAL FOR AIR)"}</label>
              <input id="calc-cbm" type="number" min="0" step="any" inputMode="decimal" placeholder="0.05" value={cbm} onChange={(event) => { setCbm(event.target.value); reset(); }} />
            </div>
          )}
          <div className="row2">
            <div className="field">
              <label htmlFor="calc-weight">DECLARED GROSS WEIGHT (KG)</label>
              <input id="calc-weight" type="number" min="0" step="any" inputMode="decimal" placeholder="All boxes together" value={weight} onChange={(event) => { setWeight(event.target.value); reset(); }} />
            </div>
            <div className="field">
              <label htmlFor="calc-derived">{sea ? "DENSITY (KG/CBM)" : "VOLUMETRIC WEIGHT (KG)"}</label>
              <input id="calc-derived" type="text" readOnly placeholder={sea ? "Calculated automatically" : "CBM × 167"}
                value={sea ? (density === null ? "" : `${Math.round(density).toLocaleString("en-PH")} kg/CBM`) : (volumetric === null ? "" : `${volumetric.toLocaleString("en-PH", { maximumFractionDigits: 2 })} kg`)} />
            </div>
          </div>
          <p className="helper">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>
            <span>Gross = all boxes together, packaging included. {sea ? "Item, size and weight are required for Sea Freight." : "Air is charged on the higher of actual weight or CBM × 167, rounded up to a whole kg."}</span>
          </p>
          {error && <p className="err" role="alert">{error}</p>}
          <button className="btn btn-blue" type="submit">CALCULATE RATE <span className="arr">→</span></button>
        </form>

        <section className="result" aria-live="polite" aria-labelledby="estimate-title">
          <h2 className="lbl" id="estimate-title">ESTIMATED ALL-IN RATE</h2>
          {needsUs ? (
            <QuoteRequest item={item} service={service} cbm={cbmValue} weight={weightValue} reason={status === "approval" ? "approval" : "unlisted"} />
          ) : shown ? (
            <div className="stack">
              <span className="amt">{peso(shown.amount)}</span>
              <p className="meta"><span>PACKAGE</span><strong>{shown.packageName}</strong></p>
              <p className="meta"><span>DECLARED</span><strong>{cbmValue > 0 ? `${Number(cbmValue.toFixed(4))} CBM · ` : ""}{weightValue} kg</strong></p>
            </div>
          ) : (
            <div className="empty">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5z" /><path d="M3 8l9 5 9-5M12 13v8" /></svg>
              <p>Choose your item and enter the size and weight to see your estimated all-in rate.</p>
            </div>
          )}
          <p className="kq-promo">First-time client? Special discount up to 5%.<small>Our team adds it to your quotation. Message us to claim it.</small></p>
          {!needsUs && (
            <>
              <a className="btn btn-green" href={`${bookHref}?${bookParams}`} onClick={() => {
                // Kept for after sign-up / sign-in: the portal offers "Continue your booking" with these details.
                try { localStorage.setItem("kd-book-prefill", JSON.stringify(Object.fromEntries(bookParams))); } catch { /* storage blocked */ }
              }}>BOOK A SHIPMENT <span className="arr">→</span></a>
              {leadGate && <p className="kq-auth">New client? <Link href="/customer/signup">Sign up</Link> first. Have an account? <Link href="/customer/login">Sign in</Link>.</p>}
            </>
          )}
          <ProhibitedList />
          <p className="kq-fine">Estimate only. Your final cost uses the Verified Gross CBM and Weight measured at our China warehouse.</p>
        </section>
      </div>

      {leadOpen && (
        <div className="backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setLeadOpen(false); }}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="lead-title">
            <button className="x" type="button" aria-label="Close" onClick={() => setLeadOpen(false)}>×</button>
            <h2 id="lead-title">YOUR ESTIMATED RATE IS READY</h2>
            <p>Enter your details to view your shipping estimate.</p>
            <form onSubmit={submitLead} noValidate>
              <div className="field">
                <label htmlFor="lead-name">FULL NAME*</label>
                <input id="lead-name" required autoComplete="name" value={lead.fullName} onChange={(e) => setLead({ ...lead, fullName: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="lead-email">EMAIL*</label>
                <input id="lead-email" required type="email" autoComplete="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="lead-phone">MOBILE / VIBER / WHATSAPP <span className="opt">(optional)</span></label>
                <input id="lead-phone" type="tel" autoComplete="tel" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} />
              </div>
              <label className="consent">
                <input required type="checkbox" checked={lead.consent} onChange={(e) => setLead({ ...lead, consent: e.target.checked })} /> I agree to be contacted by KargoDoor PH regarding my shipping inquiry.
              </label>
              {leadError && <p className="err" role="alert">{leadError}</p>}
              <button className="btn btn-blue" disabled={saving}>{saving ? "SAVING…" : "SHOW MY ESTIMATED RATE"}</button>
              <small>Your information will only be used to assist with your shipping inquiry.</small>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
