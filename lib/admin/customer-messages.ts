/**
 * Copy-ready customer messages for Messenger, Viber and SMS. Plain text only:
 * Messenger shows **markdown** as literal asterisks, so section titles use an
 * emoji instead of bold.
 */

/** Sign-off at the end of every customer message (Em, 2026-11-02). */
export const messageFooter = "💚💙 KargoDoor PH";

/** Older per-message sign-offs, replaced by messageFooter. */
const legacySignOff = /^Thank you for (trusting|choosing|supporting) KargoDoor ?PH(\.com)?! 💚$/;


/** Joins lines, drops empty optional lines and repeated blank lines, and adds the footer. */
export function finishMessage(lines: Array<string | false | null | undefined>): string {
  const kept = lines.filter((line): line is string => typeof line === "string" && !legacySignOff.test(line));
  const body = kept.filter((line, index) => line !== "" || (index > 0 && kept[index - 1] !== ""));
  while (body.length && body[body.length - 1] === "") body.pop();
  return `${body.join("\n")}\n\n${messageFooter}`;
}

export type ShipmentMessageInput = {
  customerName?: unknown;
  tracking?: unknown;
  cargoCode?: unknown;
  /** Cargo item or description, for the rider message. */
  item?: unknown;
  /** Boxes/pieces and gross dimensions text: shown only, never priced. */
  quantity?: unknown;
  grossDimensions?: unknown;
  service?: unknown;
  warehouse?: unknown;
  received?: unknown;
  departure?: unknown;
  /** Air Freight flight date (the shipment's departure date). */
  flightDate?: unknown;
  eta?: unknown;
  arrival?: unknown;
  delivered?: unknown;
  paymentStatus?: unknown;
  declaredCbm?: unknown;
  declaredWeight?: unknown;
  verifiedCbm?: unknown;
  verifiedWeight?: unknown;
  /** Centavos, as stored on the shipment. */
  shippingCharge?: unknown;
  deliveryCharge?: unknown;
  /** Current shipment status and invoice number, for the Payment Received message. */
  status?: unknown;
  invoiceNumber?: unknown;
};


/** ₱1,529 when whole, ₱1,529.50 otherwise. */
const wholePeso = (centavos: number) => {
  const value = centavos / 100;
  const digits = Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
};

/** "2026-12-01" → "Dec 1, 2026"; anything else is shown as typed. */
const shortDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** Bank and GCash details, same as the customer portal. */
export const paymentInstructions = [
  "💳 HOW TO PAY",
  "UnionBank of the Philippines",
  "Account Name: KargoDoor Cargo Forwarding",
  "Account No.: 002170017106",
  "",
  "GCash: 0919 932 3077",
  "Account Name: EMMARUTH AGUIRRE",
  "",
  "Please send us a screenshot of your payment so we can confirm it right away.",
];

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

type ShipmentDetails = Pick<ShipmentMessageInput,
  "tracking" | "item" | "quantity" | "grossDimensions" | "declaredCbm" | "declaredWeight" | "verifiedCbm" | "verifiedWeight" | "warehouse" | "status">;

/**
 * The "SHIPMENT DETAILS" block. Sizes say "Declared …" until the China warehouse
 * measures, then "Verified …". Blank fields are left out.
 */
function shipmentDetailLines(input: ShipmentDetails): string[] {
  const tracking = text(input.tracking);
  const item = text(input.item);
  const quantity = text(input.quantity);
  const grossDimensions = text(input.grossDimensions);
  const verifiedCbm = text(input.verifiedCbm);
  const verifiedWeight = text(input.verifiedWeight);
  const volume = verifiedCbm || text(input.declaredCbm);
  const grossWeight = verifiedWeight || text(input.declaredWeight);
  const sizeLabel = verifiedCbm || verifiedWeight ? "Verified" : "Declared";
  return [
    "📦 SHIPMENT DETAILS",
    tracking && `• Tracking No.: ${tracking}`,
    item && `• Item: ${item}`,
    quantity && `• Quantity: ${quantity} ${quantity === "1" ? "pc" : "pcs"}`,
    grossDimensions && `• Declared Gross Dimensions: ${grossDimensions}`,
    volume && `• ${sizeLabel} Gross Volume (CBM): ${volume}`,
    grossWeight && `• ${sizeLabel} Weight (kg): ${grossWeight}`,
  ].filter((line): line is string => Boolean(line));
}

/**
 * Payment Received (Fully Paid), the same on the invoice and shipment pages
 * (Em, 2026-12-23): also says where the cargo comes from and where it is now.
 */
function paymentReceivedLines(input: ShipmentDetails & { customerName?: unknown; invoiceNumber?: unknown }): string[] {
  const name = text(input.customerName) || "there";
  const invoiceNumber = text(input.invoiceNumber);
  const warehouse = text(input.warehouse);
  const status = text(input.status);
  return [
    `Hi ${name.split(/\s+/)[0] || "there"}! 😊 We received your full payment. Your invoice${invoiceNumber ? ` ${invoiceNumber}` : ""} is fully paid! ✅`,
    "",
    ...shipmentDetailLines(input),
    ...(warehouse ? [`• Origin Warehouse: ${warehouse}`] : []),
    ...(status ? [`• Current Status: ${status}`] : []),
    "",
    // Nothing is left to arrange once the cargo is delivered.
    status === "Delivered" ? "" : "We'll arrange your pickup or delivery next.",
  ];
}

/** The notification tab for a shipment status; air shipments in transit open Air Transit. */
export function notificationKeyFor(status: unknown, service: unknown): string | undefined {
  const key = notificationKeyForStatus[String(status ?? "")];
  return key === "sea-transit" && /air/i.test(String(service ?? "")) ? "air-transit" : key;
}

/** Which notification tab matches each shipment status, so the page opens on the right one. */
export const notificationKeyForStatus: Record<string, string> = {
  "Awaiting Supplier Dispatch": "awaiting-supplier-dispatch",
  "Pending Warehouse Receipt": "awaiting-supplier-dispatch",
  "China Warehouse": "china-warehouse",
  "Received at Warehouse": "china-warehouse",
  "China Port": "china-port",
  "Sea Transit": "sea-transit",
  "Air Transit": "air-transit",
  "In Transit": "sea-transit",
  "Manila Port": "manila-port",
  "Arrived in Philippines": "manila-port",
  Gatepass: "gatepass",
  "Malabon Warehouse": "malabon-warehouse",
  Delivered: "delivered",
};

/** [key, title, message] for every shipment status update, in status order. */
export function shipmentStatusMessages(input: ShipmentMessageInput): Array<[string, string, string]> {
  const name = text(input.customerName) || "there";
  const tracking = text(input.tracking);
  const service = text(input.service);
  const warehouse = text(input.warehouse);
  const received = text(input.received);
  const eta = text(input.eta);
  const declaredCbm = text(input.declaredCbm);
  const verifiedCbm = text(input.verifiedCbm);
  const verifiedWeight = text(input.verifiedWeight);
  const hasVerified = Boolean(verifiedCbm && verifiedWeight);
  const amount = (value: unknown) => (value === null || value === undefined || value === "" ? null : Number(value));
  const shippingCharge = amount(input.shippingCharge);
  const deliveryCharge = amount(input.deliveryCharge) ?? 0;
  const isAir = /air/i.test(service);
  const trackLink = `https://www.kargodoorph.com/track${tracking ? `?tracking=${encodeURIComponent(tracking)}` : ""}`;
  const totalDue = shippingCharge === null ? "To be confirmed" : wholePeso(shippingCharge + deliveryCharge);

  // Em's short versions (2026-12-19): first name, what happened, key details, next step.
  const hi = `Hi ${name.split(/\s+/)[0] || "there"}! 😊`;
  const volume = verifiedCbm || declaredCbm;
  const details = shipmentDetailLines(input);
  // Em (2026-12-20): most clients book a Lalamove to pick up; we offer delivery only from 2 CBM.
  const bigShipment = Number(volume) >= 2;
  const track = `Track: ${trackLink}`;
  const etaLine = eta && `Estimated Arrival Date: ${eta}`;
  const at = warehouse ? `our ${warehouse} warehouse` : "our China warehouse";

  const messages: Array<[string, string, Array<string | false>]> = [
    ["awaiting-supplier-dispatch", "Awaiting Supplier Package", [
      `${hi} Your shipment is all set!`,
      "",
      `We're waiting for your supplier to send it to ${at}. Please send us the courier tracking no. once it ships.`,
      "",
      ...details,
    ]],

    ["china-warehouse", "China Warehouse", [
      `${hi} Good news! Your cargo arrived at ${at}${received ? ` on ${shortDate(received)}` : ""}. 📦`,
      "",
      ...details,
      etaLine,
      "",
      hasVerified
        ? "We'll use the verified volume and weight for your shipping fee."
        : "We'll use the verified volume and weight once the warehouse measures your cargo.",
    ]],

    ["china-port", "China Port", [
      isAir
        ? `${hi} Your shipment cleared China customs and is waiting to board its flight. ✈️`
        : `${hi} Your shipment cleared China customs and is waiting to board the vessel. 🚢`,
      "",
      track,
    ]],

    ["sea-transit", "Sea Transit", [
      `${hi} Your shipment is now sailing to Manila. 🚢`,
      etaLine,
      "",
      track,
    ]],

    ["air-transit", "Air Transit", [
      `${hi} Your shipment is on its flight to Manila. ✈️`,
      etaLine,
      "",
      track,
    ]],

    ["manila-port", "Manila Port", [
      `${hi} Your shipment has arrived in Manila 🇵🇭 and is now in customs clearance.`,
      "",
      track,
    ]],

    ["gatepass", "Gatepass", [
      `${hi} Your shipment cleared customs! 🎉 It's now on its way to our Malabon warehouse.`,
    ]],

    ["malabon-warehouse", "Malabon Warehouse", [
      bigShipment
        ? `${hi} Your shipment arrived at our Malabon warehouse and is ready for delivery or pickup! 📦`
        : `${hi} Your shipment arrived at our Malabon warehouse and is ready for pickup! 📦`,
      "",
      ...details,
      "",
      `💰 Total Due: ${totalDue}`,
      "",
      ...paymentInstructions,
      "",
      ...(bigShipment
        ? [
            "🚚 DELIVERY",
            "Since your shipment is 2 CBM and above, we can deliver it to you.",
            `Reply "Delivery" with your complete address and we'll confirm the schedule, or reply "Pickup" if you'll pick it up.`,
          ]
        : [
            "🛵 PICKUP VIA LALAMOVE",
            "Book a Lalamove to:",
            "Tongda Malabon Warehouse",
            "PIN: FSW COMMERCIAL WAREHOUSE RENTAL",
            "Old 59, New 36 Rivera St Brgy Tañong Malabon City",
            "Open 7:00AM to 7:00PM, Monday to Saturday",
            "",
            "Once booked, send us the rider's name and plate no. so we can notify the warehouse.",
          ]),
    ]],

    ["payment-request", "Payment Instructions Reminder", [
      `${hi} Your shipment is ready for release. Just one more step!`,
      "",
      `💰 Total Due: ${totalDue}`,
      "",
      ...paymentInstructions,
    ]],

    ["payment-received", "Payment Received (Fully Paid)", paymentReceivedLines(input)],

    ["out-for-delivery", "Out for Delivery", [
      `${hi} Your shipment is out for delivery! 🚚`,
      "",
      "Please keep your phone on so our driver can reach you.",
    ]],

    ["delivered", "Delivered", [
      `${hi} Your shipment was delivered. 🎉`,
      "",
      "Any concern with your cargo? Just reply here and we'll help right away.",
    ]],

    ["feedback", "Feedback / Referral", [
      `${hi} Thank you for shipping with KargoDoor PH!`,
      "",
      "⭐ How did we do? Just reply here.",
      "🤝 Know someone who imports from China? We'd love your referral.",
    ]],
  ];

  const finished: Array<[string, string, string]> = messages.map(([key, title, lines]) => [key, title, finishMessage(lines)]);
  const pickupAt = finished.findIndex(([key]) => key === "malabon-warehouse") + 1;
  finished.splice(
    pickupAt,
    0,
    ["pickup-instructions", "Pickup Instructions", pickupInstructionsMessage(text(input.customerName) || "there")],
    ["rider-pickup", "Lalamove Rider Pickup", riderPickupMessage({ cargoCode: text(input.cargoCode), item: text(input.item) })],
  );
  return finished;
}

/**
 * Short message for the Lalamove (or other) rider collecting cargo at Malabon.
 * Em's exact wording (2026-11-02), kept under 500 characters, so it has its
 * own "Salamat po!" sign-off instead of the shared footer. Plain text:
 * Messenger shows **bold** markers literally.
 */
export function riderPickupMessage(input: { cargoCode?: string; item?: string }): string {
  return [
    "Hi Rider! Pagdating po sa warehouse:",
    `Account/ Cargo Code: ${input.cargoCode || "[KDOOR code]"}`,
    `Item: ${input.item || "[Item]"}`,
    "",
    "1. Proceed sa Window 1.",
    "2. Fill out Pickup Form (Name, Plate No., Cargo Code, No. of Packages).",
    "3. Submit form with 2 valid government IDs.",
    "4. Wait for your name/queue number bago kunin ang package.",
    "",
    "⚠ Trucks over 16 ft bawal 9 AM–4 PM. Wingvan: 10 PM–2 AM only.",
    "Salamat po! 💚",
  ].join("\n");
}

/**
 * Malabon warehouse pickup steps, worded by Em (2026-11-02). Plain text:
 * Messenger shows **bold** markers literally, so they are left out.
 */
export function pickupInstructionsMessage(customerName: string): string {
  return [
    "📦 KARGODOOR PH – WAREHOUSE PICKUP INSTRUCTIONS",
    "",
    `Hi ${customerName}! 😊`,
    "",
    "Your shipment is ready for pickup! Please follow the instructions below for a smooth release.",
    "",
    "📍 PICKUP LOCATION",
    "Tongda Malabon Warehouse",
    "PIN: FSW COMMERCIAL WAREHOUSE RENTAL",
    "Old 59, New 36 Rivera St Brgy Tañong Malabon City",
    "(Color of Gate- Gray / Nearest Landmark McDonalds Rizal Ave)",
    "",
    "🕒 Warehouse Operational Hours: 7:00AM to 7:00PM, Monday to Saturday",
    "",
    "━━━━━━━━━━━━━━",
    "",
    "📋 PICKUP PROCEDURE",
    "",
    "1️⃣ Proceed to Window 1",
    "Upon arrival, fill out the Pickup Form with:",
    "",
    "• Date",
    "• Representative's Full Name",
    "• Vehicle Plate Number",
    "• Customer/Cargo Code",
    "• Number of Packages",
    "",
    "2️⃣ Submit Your Documents",
    "Submit the completed form to the Front Desk together with two (2) valid government-issued IDs of the pickup representative.",
    "",
    "3️⃣ Wait for Verification",
    "After verification, proceed to the designated waiting area and wait for your name or queue number to be called.",
    "",
    "4️⃣ Cargo Release",
    "When called, proceed to the releasing area to collect your packages.",
    "",
    "━━━━━━━━━━━━━━",
    "",
    "🕒 PICKUP SCHEDULE & VEHICLE RESTRICTIONS",
    "",
    "✅ Recommended Off-Peak Hours",
    "• 7:00 AM – 8:00 AM",
    "• 4:00 PM – 7:00 PM",
    "",
    "🚚 Vehicles Over 16 Feet",
    "Not allowed during peak hours: 9:00 AM – 4:00 PM.",
    "",
    "🚛 Wingvan Trucks",
    "Allowed only from 10:00 PM – 2:00 AM.",
    "",
    "━━━━━━━━━━━━━━",
    "",
    "⚠️ IMPORTANT REMINDERS",
    "",
    "• Shipping charges must be fully settled before cargo release.",
    "• Pickup representatives must bring two valid government-issued IDs.",
    "• Please coordinate your pickup schedule with our team in advance.",
    "",
    messageFooter,
  ].join("\n");
}

export type InvoiceMessageInput = {
  customerName?: unknown;
  cargoCode?: unknown;
  invoiceNumber?: unknown;
  tracking?: unknown;
  /** Centavos. */
  shippingFee?: unknown;
  deliveryFee?: unknown;
  /** Special discount already taken off shippingFee (centavos), and its label. */
  discount?: unknown;
  discountLabel?: unknown;
  otherCharge?: unknown;
  otherChargeLabel?: unknown;
  total?: unknown;
  paid?: unknown;
  dueDate?: unknown;
  /** Shipment details for the Payment Received message. */
  item?: unknown;
  quantity?: unknown;
  grossDimensions?: unknown;
  declaredCbm?: unknown;
  declaredWeight?: unknown;
  verifiedCbm?: unknown;
  verifiedWeight?: unknown;
  warehouse?: unknown;
  /** Shipment status, not the invoice status. */
  status?: unknown;
};

/** [key, title, message] for invoice and payment updates. */
export function invoiceMessages(input: InvoiceMessageInput): Array<[string, string, string]> {
  // Em's short versions (2026-12-19).
  const name = text(input.customerName) || "there";
  const hi = `Hi ${name.split(/\s+/)[0] || "there"}! 😊`;
  const invoiceNumber = text(input.invoiceNumber);
  const tracking = text(input.tracking);
  const num = (value: unknown) => Number(value ?? 0) || 0;
  const discount = num(input.discount);
  const deliveryFee = num(input.deliveryFee);
  const otherCharge = num(input.otherCharge);
  const total = num(input.total);
  const paid = num(input.paid);
  const balance = Math.max(total - paid, 0);
  const dueDate = text(input.dueDate);
  // The fee breakdown shows only when there is more than the shipping fee.
  const breakdown = discount > 0 || deliveryFee > 0 || otherCharge > 0
    ? [
        `Shipping Fee: ${wholePeso(num(input.shippingFee) + discount)}`,
        discount > 0 && `${text(input.discountLabel) || "Special discount"}: -${wholePeso(discount)}`,
        deliveryFee > 0 && `Delivery Fee: ${wholePeso(deliveryFee)}`,
        otherCharge > 0 && `${text(input.otherChargeLabel) || "Other Charges"}: ${wholePeso(otherCharge)}`,
      ]
    : [];

  const messages: Array<[string, string, Array<string | false>]> = [
    ["invoice-issued", "Invoice Issued", [
      `${hi} Here’s your invoice${tracking ? ` for shipment ${tracking}` : ""}.`,
      "",
      invoiceNumber && `🧾 Invoice No.: ${invoiceNumber}`,
      ...breakdown,
      `💰 Total Due: ${wholePeso(total)}`,
      dueDate && `Due Date: ${shortDate(dueDate)}`,
      "",
      ...paymentInstructions,
      "",
      "You can also see it in your portal: https://kargodoorph.com/customer/login",
    ]],
    ["payment-reminder", "Payment Reminder", [
      `${hi} Friendly reminder: invoice${invoiceNumber ? ` ${invoiceNumber}` : ""} ${dueDate ? `is due on ${shortDate(dueDate)}` : "is still open"}.`,
      "",
      `💰 Balance: ${wholePeso(balance)}`,
      "",
      ...paymentInstructions,
      "",
      "Already paid? Just send us your receipt.",
    ]],
    ["partial-payment", "Partial Payment Received", [
      `${hi} Thank you! We received your payment of ${wholePeso(paid)}.`,
      "",
      `💰 Remaining Balance: ${wholePeso(balance)}`,
      "",
      "Please settle the balance so we can release your cargo. Payment details are in your invoice.",
    ]],
    ["payment-received", "Payment Received (Fully Paid)", paymentReceivedLines(input)],
  ];

  return messages.map(([key, title, lines]) => [key, title, finishMessage(lines)]);
}
