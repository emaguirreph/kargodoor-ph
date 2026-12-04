"use client";

// Book a Shipment form in the customer portal (Em, 2026-12-04): item type from our
// list + "What exactly is it?", Declared Gross CBM / Weight with a live estimate
// (admin rate math), the restricted-goods question and the warehouse rule
// (batteries only in Shishi). Every field is required except the packing list and notes.
import { useMemo, useState, useSyncExternalStore } from "react";
import { ItemSelect, ProhibitedList, QuoteRequest } from "@/components/v5/shipping-calculator";
import { cbmFromBox, itemStatus, publicEstimate } from "@/lib/public-pricing";
import { ShrinkOnSubmit } from "./shrink-on-submit";

export const bookPrefillKey = "kd-book-prefill";
const warehouses = ["Guangzhou", "Yiwu", "Shishi", "Hong Kong", "Tongda Air Cargo"] as const;
const restrictedGoods = ["Batteries", "Liquids", "Chemicals", "Medicines", "Branded goods", "Hazardous materials", "Other regulated products", "Machines"];
const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const num = (value: string) => { const n = Number(value.replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };

export type BookPrefill = { service?: string; item?: string; cbm?: string; weight?: string };

const noSubscribe = () => () => {};
/** The calculator's saved details (localStorage), read after hydration; null on the server. */
function useSavedPrefill() {
  const raw = useSyncExternalStore(noSubscribe, () => { try { return localStorage.getItem(bookPrefillKey); } catch { return null; } }, () => null);
  return useMemo(() => { try { return JSON.parse(raw ?? "null") as BookPrefill | null; } catch { return null; } }, [raw]);
}

type FormProps = { prefill: BookPrefill; address: string; firstShipment: boolean; disabled: boolean };

export function BookForm(props: FormProps) {
  const saved = useSavedPrefill();
  // Coming back from the website calculator after signing in: use what they entered there.
  const fromUrl = Boolean(props.prefill.item || props.prefill.cbm || props.prefill.weight);
  const prefill = fromUrl || !saved ? props.prefill : saved;
  return <BookFormFields key={fromUrl || !saved ? "url" : "saved"} {...props} prefill={prefill} />;
}

function BookFormFields({ prefill, address, firstShipment, disabled }: FormProps) {
  const [service, setService] = useState<"sea" | "air">(prefill.service === "air" ? "air" : "sea");
  const [itemType, setItemTypeRaw] = useState(prefill.item ?? "");
  const [cbm, setCbm] = useState(prefill.cbm ?? "");
  const [weight, setWeight] = useState(prefill.weight ?? "");
  const [warehouse, setWarehouse] = useState(prefill.item === "Batteries" ? "Shishi" : "");
  const [restricted, setRestricted] = useState("");
  const [delivery, setDelivery] = useState("pickup");
  const [box, setBox] = useState({ l: "", w: "", h: "", n: "1" });
  const batteries = itemType === "Batteries";
  const setItemType = (value: string) => { setItemTypeRaw(value); if (value === "Batteries") setWarehouse("Shishi"); };

  const status = itemStatus(itemType);
  const estimate = useMemo(() => publicEstimate(service, itemType, num(cbm), num(weight)), [service, itemType, cbm, weight]);
  const boxCbm = cbmFromBox(num(box.l), num(box.w), num(box.h), num(box.n));
  const needsUs = status === "approval" || status === "unlisted" || restricted === "Yes";

  return (
    <form className="pcard pform pbook" method="post" action="/customer/actions/book" encType="multipart/form-data"
      onSubmit={() => { try { localStorage.removeItem(bookPrefillKey); } catch { /* ignore */ } }}>
      <ShrinkOnSubmit />
      <fieldset disabled={disabled}>
        {firstShipment ? <p className="pbook-promo">🎉 <b>First-time client?</b> Special discount up to 5%. Ask us after you book.</p> : null}
        <p className="pmuted"><span className="preq">*</span> Required. Your name, mobile and KDOOR code are added for you.</p>
        <div className="pgrid2 tight">
          <label className="pfield"><span>Sea or air <i className="preq">*</i></span>
            <select name="service" value={service} onChange={(e) => setService(e.target.value === "air" ? "air" : "sea")} required>
              <option value="sea">Sea Freight</option><option value="air">Air Freight</option>
            </select></label>
          <label className="pfield"><span>Item type <i className="preq">*</i></span>
            <ItemSelect id="book-item-type" name="itemType" value={itemType} onChange={setItemType} /></label>
          <label className="pfield"><span>What exactly is it? <i className="preq">*</i></span>
            <input name="item" required minLength={2} maxLength={300} placeholder="e.g. Leather shoulder bags, 3 colors" /></label>
          <label className="pfield"><span>Quantity <i className="preq">*</i></span>
            <input name="quantity" required maxLength={120} placeholder="e.g. 6 cartons, 300 pcs" /></label>
          <label className="pfield"><span>Declared Gross CBM <i className="preq">*</i></span>
            <input name="cbm" required inputMode="decimal" value={cbm} onChange={(e) => setCbm(e.target.value)} placeholder="e.g. 0.25" /></label>
          <label className="pfield"><span>Declared Gross Weight (kg) <i className="preq">*</i></span>
            <input name="weight" required inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="e.g. 45" /></label>
        </div>
        <details className="pbook-box">
          <summary>Don&apos;t know the CBM? Use the box size</summary>
          <div className="pbook-boxrow">
            <label>L (cm)<input inputMode="decimal" value={box.l} onChange={(e) => setBox({ ...box, l: e.target.value })} /></label>
            <label>W (cm)<input inputMode="decimal" value={box.w} onChange={(e) => setBox({ ...box, w: e.target.value })} /></label>
            <label>H (cm)<input inputMode="decimal" value={box.h} onChange={(e) => setBox({ ...box, h: e.target.value })} /></label>
            <label>Boxes<input inputMode="numeric" value={box.n} onChange={(e) => setBox({ ...box, n: e.target.value })} /></label>
            <button type="button" className="pbtn pbtn-blue" disabled={!boxCbm} onClick={() => setCbm(String(boxCbm))}>USE {boxCbm || 0} CBM</button>
          </div>
        </details>

        <div className={`pbook-est${needsUs ? " ask" : ""}`} aria-live="polite">
          {status === "approval" || status === "unlisted" ? (
            <>
              <b>Our team will quote this item.</b> {status === "approval" ? "Our China warehouse must approve it first." : "It is not on our list yet."} Send the booking and we&apos;ll check it, or message us now.
              <QuoteRequest item={itemType} service={service} cbm={num(cbm)} weight={num(weight)} reason={status === "approval" ? "approval" : "unlisted"} />
            </>
          ) : estimate ? (
            <><span>Estimated shipping fee</span><strong>{peso(estimate.amount)}</strong><small>{estimate.packageName} · final bill is based on the size our China warehouse measures</small></>
          ) : <span>Choose your item and enter the CBM and weight to see your estimate.</span>}
        </div>

        <div className="pgrid2 tight">
          <label className="pfield"><span>China warehouse <i className="preq">*</i></span>
            <select name="warehouse" value={warehouse} onChange={(e) => setWarehouse(e.target.value)} required>
              <option value="">Choose the warehouse</option>
              {warehouses.map((w) => <option key={w} value={w} disabled={batteries && w !== "Shishi"}>{w}</option>)}
            </select>
            <small className="pmuted">Choose the warehouse closest to your supplier. Note: only our Shishi warehouse accepts batteries.</small></label>
          <label className="pfield"><span>Supplier name or contact <i className="preq">*</i></span>
            <input name="supplier" required minLength={2} maxLength={300} placeholder="e.g. Supplier Li · WeChat li88" /></label>
          <label className="pfield"><span>Item value (₱) <i className="preq">*</i></span>
            <input name="itemValue" required inputMode="decimal" placeholder="e.g. 25000" /></label>
          <label className="pfield"><span>In the Philippines <i className="preq">*</i></span>
            <select name="deliveryMode" value={delivery} onChange={(e) => setDelivery(e.target.value)} required>
              <option value="pickup">Pickup at Malabon</option><option value="delivery">Deliver to my address</option>
            </select></label>
          {delivery === "delivery" ? <label className="pfield"><span>Delivery address <i className="preq">*</i></span>
            <input name="deliveryAddress" required minLength={8} maxLength={400} defaultValue={address} /></label> : null}
        </div>

        <fieldset className="pbook-restricted">
          <legend>Does your shipment have any of these? <i className="preq">*</i></legend>
          <p>{restrictedGoods.join(" · ")}</p>
          <div className="pbook-yn">
            <label><input type="radio" name="restricted" value="No" required checked={restricted === "No"} onChange={() => setRestricted("No")} /> No</label>
            <label><input type="radio" name="restricted" value="Yes" checked={restricted === "Yes"} onChange={() => setRestricted("Yes")} /> Yes</label>
          </div>
          {restricted === "Yes" ? <p className="pbook-warn">⚠️ The China warehouse may refuse these goods. Please don&apos;t ship yet: send the booking and we&apos;ll check it with the warehouse first, or message us.</p> : null}
        </fieldset>

        <label className="pfield"><span>Product photo (at least 1) <i className="preq">*</i></span>
          <input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple required data-shrink="photo" /></label>
        <label className="pfield"><span>Packing list or supplier invoice (optional)</span>
          <input type="file" name="packing" accept="image/jpeg,image/png,image/webp,application/pdf" data-shrink="doc" /></label>
        <label className="pfield"><span>Notes (optional)</span><textarea name="notes" maxLength={1000} /></label>
        <p className="pmuted">The courier tracking number is added later, once your supplier ships. Final charges are based on the CBM and weight verified by our China warehouse.</p>
        <div className="v5 v5-embed pbook-ban"><ProhibitedList /></div>
        <div className="pbtns"><button className="pbtn pbtn-green" type="submit">SEND BOOKING</button></div>
      </fieldset>
    </form>
  );
}

/** Dashboard card: a booking started in the website calculator before signing in. */
export function ContinueBooking({ href }: { href: string }) {
  const saved = useSavedPrefill();
  if (!saved?.item) return null;
  return (
    <section className="pcard pbook-continue">
      <b>Continue your booking</b>
      <span>{saved.item} · {saved.service === "air" ? "Air" : "Sea"}{saved.cbm ? ` · ${saved.cbm} CBM` : ""}{saved.weight ? ` · ${saved.weight} kg` : ""}</span>
      <a className="pbtn pbtn-green" href={href}>BOOK A SHIPMENT</a>
    </section>
  );
}
