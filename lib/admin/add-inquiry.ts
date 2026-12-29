// "Add inquiry": log a Messenger, WhatsApp, Viber or phone inquiry by hand (Em, 2026-12-23).
// Those chats never reach the website, so without this they are missing from every count.
import type { D1Database } from "@cloudflare/workers-types";
import { randomUUID } from "node:crypto";
import { getEstimate } from "@/lib/shipping-estimate";
import { pieceDevice } from "@/lib/item-match";
import { compactFormCss } from "./compact-list";
import { channelOptions, requireSourceTable, setInquirySource } from "./inquiry-source";
import { isChannel } from "@/lib/inquiry-source";
import { LEAD_SAVE_WITH_FOLLOWUP_SQL, leadSaveWithFollowupBinds } from "./lead-followups";
import { AdminError, type AdminUser } from "./security";
import { esc, hidden } from "./ui";

export const ADDED_BY_TEAM = "Added by team";
/** The leads table needs a size above zero. 0.001 with no estimate means "size not given yet". */
export const sizeNotGiven = (lead: Record<string, unknown>) => Number(lead.cbm) === 0.001 && Number(lead.estimated_rate ?? 0) === 0;

export const addInquiryForm = (path: string, csrf: string) => `${compactFormCss}<div class="compact-form"><section>
  <div class="actions booking-back"><a class="button" href="${esc(path)}">← Back</a></div>
  <h2>Add inquiry</h2><p class="muted">For people who messaged or called us. Only the name and where they came from are needed. No automatic email is sent to them.</p>
  <form method="post" class="grid">${hidden("csrf", csrf)}${hidden("action", "add-inquiry")}
    <label>Name<input name="full_name" required maxlength="160" autocomplete="off"></label>
    <label>Where did they find us?<select name="channel" required>${channelOptions("", "Choose…")}</select></label>
    <label>Mobile<input name="phone" maxlength="40" inputmode="tel" autocomplete="off"></label>
    <label>Email<input name="email" type="email" maxlength="254" autocomplete="off"></label>
    <label class="wide">Item<input name="item" maxlength="200" placeholder="e.g. Phone cases"></label>
    <label>Pieces (phones, tablets, computers)<input name="pieces" type="number" min="1" step="1" placeholder="Charged per piece"></label>
    <label>Service<select name="service"><option>Sea Freight</option><option>Air Freight</option></select></label>
    <label>Have we replied?<select name="contacted"><option value="No">Not yet</option><option value="Yes">Yes</option></select></label>
    <label>CBM<input name="cbm" type="number" min="0" step="any" placeholder="If known"></label>
    <label>Weight (kg)<input name="weight" type="number" min="0" step="any" placeholder="If known"></label>
    <label class="wide">Notes<textarea name="notes" maxlength="2000"></textarea></label>
    <p class="actions"><button>Save inquiry</button></p>
  </form></section></div>`;

const oneLine = (value: string) => value.replace(/[·\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/** Saves the inquiry as a normal lead and returns its id. */
export async function addInquiry(db: D1Database, form: FormData, user: AdminUser, now = new Date().toISOString()): Promise<string> {
  const text = (key: string, max: number) => String(form.get(key) ?? "").trim().slice(0, max);
  const name = text("full_name", 160), channel = text("channel", 60), phone = text("phone", 40), email = text("email", 254).toLowerCase();
  const service = text("service", 20) === "Air Freight" ? "Air Freight" : "Sea Freight";
  if (!name) throw new AdminError("Enter the customer's name.");
  if (!isChannel(channel)) throw new AdminError("Choose where the inquiry came from.");
  if (phone && !/^[+\d() .-]{5,40}$/.test(phone)) throw new AdminError("Enter a valid mobile number, or leave it blank.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AdminError("Enter a valid email address, or leave it blank.");
  const size = (key: string, max: number) => {
    const value = Number(text(key, 20) || 0);
    if (!Number.isFinite(value) || value < 0 || value > max) throw new AdminError("Enter a valid CBM and weight, or leave them blank.");
    return value;
  };
  const cbm = size("cbm", 1_000_000), weight = size("weight", 100_000_000), air = service === "Air Freight";
  // An estimate is saved only when there is enough to work it out.
  const item = oneLine(text("item", 200)), pieces = size("pieces", 1_000_000);
  if (!Number.isInteger(pieces)) throw new AdminError("Pieces must be a whole number.");
  const device = pieceDevice(air ? "air" : "sea", item);
  const known = weight > 0 && (cbm > 0 || air) && (!device || pieces > 0);
  const estimate = known ? getEstimate({ service: air ? "air" : "sea", item, cbm, weight, pieces }) : null;
  const savedCbm = cbm || (known ? Math.max(0.001, Math.round((weight / 167) * 1000) / 1000) : 0.001), savedWeight = weight || 0.001;
  const more = text("notes", 2000);
  const notes = [item && `Item: ${item}`, pieces > 0 && `Qty: ${pieces} pcs`, device && !pieces && `Ask how many ${device}s`, !known && (cbm || weight ? `Size so far: ${[cbm && `${cbm} CBM`, weight && `${weight} kg`].filter(Boolean).join(", ")}` : "Size not given yet"), more].filter(Boolean).join(" · ") || null;
  await requireSourceTable(db);
  const id = randomUUID();
  const next = Number((await db.prepare("SELECT MAX(CAST(substr(lead_code,9) AS INTEGER)) AS n FROM leads WHERE lead_code LIKE 'KD-LEAD-%'").first<{ n: number }>())?.n ?? 0) + 1;
  // Size "so far" is only in the notes: without both numbers there is no honest estimate to show.
  await db.prepare("INSERT INTO leads (id,lead_code,full_name,phone,email,service_type,cbm,weight_kg,density_kg_cbm,estimated_rate,source,contacted_status,sales_status,notes,consent,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, `KD-LEAD-${String(next).padStart(6, "0")}`, name, phone || "Not given", email || null, service, known ? savedCbm : 0.001, known ? savedWeight : 0.001,
      known && !air ? weight / savedCbm : null, estimate ? Math.round(estimate.amount * 100) : 0, ADDED_BY_TEAM, "No", "New", notes, 0, now, now).run();
  await setInquirySource(db, "lead", id, channel);
  await db.prepare("INSERT INTO activity_log (id,admin_user_id,action,entity_type,entity_id,new_value,created_at) VALUES (?,?,'create','leads',?,?,?)")
    .bind(randomUUID(), user.id, id, JSON.stringify({ added_by_hand: true, source: channel }), now).run();
  // Marking it contacted starts the same follow-up reminders as any other lead.
  if (form.get("contacted") === "Yes")
    await db.prepare(LEAD_SAVE_WITH_FOLLOWUP_SQL).bind(...leadSaveWithFollowupBinds({ contactedStatus: "Yes", contactMethod: "Not contacted", salesStatus: "New", leadStatus: "Active", notes, now, id, revision: now })).run();
  return id;
}
