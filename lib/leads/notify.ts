/** Emails a new calculator lead to KargoDoor through the Cloudflare send_email binding. Never throws. */
export type SendEmailBinding = { send(message: unknown): Promise<void> };
type EmailMessageClass = new (from: string, to: string, raw: string) => unknown;

export type LeadAlert = {
  leadCode: string;
  fullName: string;
  phone: string;
  email: string;
  service: "Sea Freight" | "Air Freight";
  cbm: number;
  weightKg: number;
  estimate: string;
  tier?: string;
  item?: string;
};

const FROM = "leads@kargodoorph.com";
const TO = "kargodoorph@gmail.com";

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
const encodeHeader = (value: string) =>
  /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;

export function leadAlertMessage(lead: LeadAlert, now = new Date()) {
  return alertMessage(`New calculator lead ${lead.leadCode}: ${lead.fullName}`, [
    `A customer just used the shipping calculator on kargodoorph.com.`,
    ``,
    `Lead: ${lead.leadCode}`,
    `Name: ${oneLine(lead.fullName)}`,
    `Phone: ${oneLine(lead.phone)}`,
    `Email: ${oneLine(lead.email) || "—"}`,
    `Item: ${oneLine(lead.item ?? "") || "—"}`,
    `Service: ${lead.service}`,
    `CBM: ${lead.cbm}`,
    `Weight: ${lead.weightKg} kg`,
    `Estimate: ${lead.estimate}${lead.tier ? ` (${lead.tier})` : ""}`,
    ``,
    `Open Leads in admin: https://kargodoorph.com/admin/leads`,
  ], now);
}

export type BookingAlert = { bookingRef: string; fullName: string; phone: string; service: string; item: string; quantity: string; size: string; warehouse: string; estimate: string };

export function bookingAlertMessage(booking: BookingAlert, now = new Date()) {
  return alertMessage(`New shipment booking ${booking.bookingRef}: ${booking.fullName}`, [
    `A customer booked a shipment in the chat assistant on kargodoorph.com.`,
    ``,
    `Booking: ${booking.bookingRef}`,
    `Name: ${oneLine(booking.fullName)}`,
    `Phone: ${oneLine(booking.phone)}`,
    `Service: ${booking.service}`,
    `Item: ${oneLine(booking.item)} (${oneLine(booking.quantity)})`,
    `Size: ${booking.size}`,
    `Warehouse: ${booking.warehouse}`,
    `Website estimate: ${booking.estimate}`,
    ``,
    `Review it in admin: https://kargodoorph.com/admin/bookings`,
  ], now);
}

export type SourcingAlert = { leadCode: string; fullName: string; phone: string; email: string; product: string; need: string; quantity: string; details: string };

export function sourcingAlertMessage(lead: SourcingAlert, now = new Date()) {
  return alertMessage(`New sourcing inquiry ${lead.leadCode}: ${lead.fullName}`, [
    `A customer asked for a China sourcing quote on kargodoorph.com/sourcing.`,
    ``,
    `Lead: ${lead.leadCode}`,
    `Name: ${oneLine(lead.fullName)}`,
    `Phone: ${oneLine(lead.phone)}`,
    `Email: ${oneLine(lead.email) || "—"}`,
    `Looking for: ${oneLine(lead.product)}`,
    `Type: ${oneLine(lead.need)}`,
    `Quantity: ${oneLine(lead.quantity) || "—"}`,
    `Details: ${oneLine(lead.details) || "—"}`,
    ``,
    `Open Leads in admin: https://kargodoorph.com/admin/leads`,
  ], now);
}

export async function sendSourcingAlert(binding: SendEmailBinding | undefined, lead: SourcingAlert) {
  await sendAlert(binding, sourcingAlertMessage(lead));
}

export type GuideAlert = { leadCode: string; fullName: string; phone: string; email: string; item: string; timing: string };

export function guideAlertMessage(lead: GuideAlert, now = new Date()) {
  return alertMessage(`New guide lead ${lead.leadCode}: ${lead.fullName} (${lead.timing})`, [
    `Someone asked for the free Landed Cost Guide on kargodoorph.com/landed-cost-guide.`,
    ``,
    `Lead: ${lead.leadCode}`,
    `Name: ${oneLine(lead.fullName)}`,
    `Phone: ${oneLine(lead.phone)}`,
    `Email: ${oneLine(lead.email)}`,
    `Wants to import: ${oneLine(lead.item)}`,
    `Plans to ship: ${lead.timing}`,
    ``,
    `Open Leads in admin: https://kargodoorph.com/admin/leads`,
  ], now);
}

export async function sendGuideAlert(binding: SendEmailBinding | undefined, lead: GuideAlert) {
  await sendAlert(binding, guideAlertMessage(lead));
}

export type SignupAlert = { fullName: string; mobile: string; email: string; address: string; shipsWhat: string; heardFrom: string; referralCode: string };

export function signupAlertMessage(signup: SignupAlert, now = new Date()) {
  return alertMessage(`New customer sign-up: ${signup.fullName}`, [
    `Someone signed up for a KargoDoor account on kargodoorph.com/customer/signup.`,
    ``,
    `Name: ${oneLine(signup.fullName)}`,
    `Mobile: ${oneLine(signup.mobile)}`,
    `Email: ${oneLine(signup.email)}`,
    `Address: ${oneLine(signup.address)}`,
    `Plans to ship: ${oneLine(signup.shipsWhat) || "—"}`,
    `Heard from: ${oneLine(signup.heardFrom) || "—"}`,
    `Referral code: ${oneLine(signup.referralCode) || "—"}`,
    ``,
    `Approve or reject it in admin: https://kargodoorph.com/admin/customers?signups=1`,
  ], now);
}

export async function sendSignupAlert(binding: SendEmailBinding | undefined, signup: SignupAlert) {
  await sendAlert(binding, signupAlertMessage(signup));
}

function alertMessage(subjectText: string, lines: string[], now: Date) {
  const subject = encodeHeader(oneLine(subjectText));
  const body = lines.join("\r\n");
  return [
    `From: KargoDoor Website <${FROM}>`,
    `To: ${TO}`,
    `Subject: ${subject}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@kargodoorph.com>`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(body, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
}

export async function sendLeadAlert(binding: SendEmailBinding | undefined, lead: LeadAlert) {
  await sendAlert(binding, leadAlertMessage(lead));
}

export async function sendBookingAlert(binding: SendEmailBinding | undefined, booking: BookingAlert) {
  await sendAlert(binding, bookingAlertMessage(booking));
}

/** For the Friday report and website alerts. Unlike the alerts above it throws, so the caller can try again. */
export async function sendTeamEmail(binding: SendEmailBinding | undefined, subject: string, lines: string[]) {
  const EmailMessage = (globalThis as { __kdEmailMessage?: EmailMessageClass }).__kdEmailMessage;
  if (!binding || !EmailMessage) throw new Error("The LEAD_EMAIL binding is not available.");
  await binding.send(new EmailMessage(FROM, TO, alertMessage(subject, lines, new Date())));
}

async function sendAlert(binding: SendEmailBinding | undefined, raw: string) {
  const EmailMessage = (globalThis as { __kdEmailMessage?: EmailMessageClass }).__kdEmailMessage;
  if (!binding || !EmailMessage) return;
  try {
    await binding.send(new EmailMessage(FROM, TO, raw));
  } catch (error) {
    console.error("Alert email failed", error);
  }
}
