import { finishMessage, messageFooter } from "./customer-messages";
import { warehouseNames, type WarehouseName, warehouseAddresses, malabonWarehouseAddress, isHongKongWarehouse, hongKongMark } from "../warehouse-addresses";
export { warehouseNames, type WarehouseName, malabonWarehouseAddress } from "../warehouse-addresses";

export type ShippingInstructionCustomer = {
  name?: unknown;
  customerCode?: unknown;
  /** Sea Freight, Air Freight or Full Container. */
  service?: unknown;
  warehouse?: unknown;
  warehouseAddress?: unknown;
  /** Filled from the shipment or quotation so the box label needs no typing. */
  item?: unknown;
  phone?: unknown;
};

export type ShippingInstructionShipment = ShippingInstructionCustomer & {
  warehouse?: unknown;
  warehouseAddress?: unknown;
  supplierCourier?: unknown;
  supplierWaybill?: unknown;
};

export type PortalAccessMessage = ShippingInstructionCustomer & {
  login?: unknown;
  loginLabel?: unknown;
  temporaryPassword?: unknown;
};

const text = (value: unknown, fallback = "") => String(value ?? "").trim() || fallback;

export function warehouseAddress(warehouse: unknown): string {
  const name = text(warehouse);
  return Object.prototype.hasOwnProperty.call(warehouseAddresses, name)
    ? warehouseAddresses[name as WarehouseName]
    : "";
}

const divider = "━━━━━━━━━━━━━━";

/** First name for the short "Hi Juan! 😊" greeting (Em's short messages, 2026-12-19). */
export const firstName = (value: unknown, fallback = "there") => text(value).split(/\s+/)[0] || fallback;

/** Not allowed / needs approval list, in Shipping Instructions (Em, 2026-12-19). */
export const prohibitedItemsLines = [
  "🚫 PROHIBITED / RESTRICTED ITEMS",
  "• Not allowed: firearms, ammunition, explosives, illegal drugs, high-powered laser machines, and other prohibited or restricted goods.",
  "• Needs our approval first: batteries, chemicals, liquids, and other sensitive cargo.",
];

/** Once-shipped ask, Em's wording (2026-12-19). */
const onceShippedLines = [
  "📲 ONCE SHIPPED, PLEASE SEND US THE FOLLOWING TO TRACK YOUR ITEM IN CHINA:",
  "• Courier (e.g. SF Express)",
  "• Tracking/Waybill No.",
  "• Total number of boxes",
  "• Receipt or box photo 📸",
];

/**
 * Supplier rules: the Chinese text unchanged (Em: "leave the Chinese supplier alone"), then a short
 * English part with only the label for this shipment (sea, air or Hong Kong TD), and prohibited items.
 */
export function supplierRequirementsText(code = "KDOOR-XXXX", warehouse?: unknown, service?: unknown, item?: unknown, phone?: unknown): string {
  const known = Boolean(text(service));
  const mark = supplierShippingMark(code, service, warehouse);
  return [
    "📌 SUPPLIER INSTRUCTIONS",
    "",
    "🇨🇳 中文说明（请转发供应商）",
    "1️⃣ 每件货物必须贴好唛头标签，注明客户代号、菲律宾收货人电话及中国寄件人电话，否则仓库不予收货。",
    "2️⃣ 每票货须附装箱单，注明中文品名、材质、数量、重量及寄件人电话。",
    "3️⃣ 包装必须完整无损，易碎品需加固，否则仓库不予接收。",
    "",
    "🇬🇧 ENGLISH",
    "1️⃣ Label EVERY box:",
    mark,
    `Item: ${text(item, "[Product Name]")}`,
    `Recipient: ${text(phone, "[PH Phone Number]")}`,
    ...(!known && !isHongKongWarehouse(warehouse) ? [`(Air freight: AIR ${code})`] : []),
    "",
    "2️⃣ Packing list: product name in Chinese, material, quantity, weight, supplier phone.",
    "",
    "3️⃣ Packaging: secure and undamaged. Fragile items need extra protection.",
    "",
    "⚠️ Boxes with missing labels or damaged packaging will NOT be accepted.",
    "",
    ...prohibitedItemsLines,
  ].join("\n");
}

export const supplierRequirements = supplierRequirementsText();

const shippingMethod = (service: unknown) => {
  const value = text(service);
  if (!value) return "[Confirm shipping method]";
  return /air/i.test(value) ? `${value} ✈️` : `${value} 🚢`;
};

/** Shipping instructions the customer forwards to their supplier (Em's short version, 2026-12-19). */
function shippingInstructionsMessage(details: ShippingInstructionCustomer): string {
  const code = text(details.customerCode, "[account/cargo code]");
  const warehouse = text(details.warehouse, "[Confirm the assigned warehouse]");
  const address = text(details.warehouseAddress || warehouseAddress(warehouse), "[Add warehouse address]");
  return [
    `Hi ${firstName(details.name)}! 😊 Please forward this to your supplier before they ship.`,
    "",
    "📦 YOUR DETAILS",
    `• Account/Cargo Code: ${code}`,
    ...(isHongKongWarehouse(warehouse) ? [`• Shipping Mark: ${hongKongMark(code)}`] : []),
    `• Shipping Method: ${shippingMethod(details.service)}`,
    `• China Warehouse: ${warehouse}`,
    "",
    "📍 CHINA WAREHOUSE ADDRESS",
    address,
    "",
    divider,
    "",
    supplierRequirementsText(code, warehouse, details.service, details.item, details.phone),
    "",
    divider,
    "",
    ...onceShippedLines,
    "",
    messageFooter,
  ].join("\n");
}

/** Welcome message: Account/Cargo Code and customer portal login in one message. */
export function customerWelcomeMessage(customer: PortalAccessMessage): string {
  const code = text(customer.customerCode, "[account/cargo code]");
  const login = text(customer.login, "[email or mobile number]");
  const loginLabel = text(customer.loginLabel, "email or mobile number");
  const password = text(customer.temporaryPassword, "[temporary password]");
  return finishMessage([
    `Hi ${firstName(customer.name)}! 😊 Welcome to KargoDoor PH!`,
    "",
    `🔑 Account/Cargo Code: ${code}`,
    "Your supplier must write this code on every box.",
    "",
    "💻 Customer Portal",
    "Login: https://kargodoorph.com/customer/login",
    `${loginLabel.charAt(0).toUpperCase()}${loginLabel.slice(1)}: ${login}`,
    `Temporary password: ${password}`,
    "Please change your password after you sign in.",
  ]);
}

export function customerShippingInstructions(customer: ShippingInstructionCustomer): string {
  return shippingInstructionsMessage(customer);
}

/** Short message with only the assigned China warehouse address and the cargo code. */
export function customerWarehouseAddressMessage(customer: ShippingInstructionCustomer): string {
  const name = text(customer.name, "there");
  const code = text(customer.customerCode, "[account/cargo code]");
  const warehouse = text(customer.warehouse, "[Confirm the assigned warehouse]");
  const address = text(customer.warehouseAddress || warehouseAddress(warehouse), "[Add warehouse address]");
  return finishMessage([
    `Hi ${name}! 😊`,
    "",
    "Here’s the KargoDoor China warehouse address for your cargo.",
    "",
    "📦 Your Details",
    `Account/Cargo Code: ${code}`,
    `Assigned Warehouse: ${warehouse}`,
    "",
    "📍 Warehouse Address",
    address,
    "",
    "Next Steps:",
    `Please share this address with your supplier and ask them to place ${isHongKongWarehouse(warehouse) ? hongKongMark(code) : code} clearly on every package so we can receive and identify your cargo.`,
    "",
  ]);
}

export function customerPortalAccessMessage(portal: PortalAccessMessage): string {
  return customerWelcomeMessage(portal);
}

/** Every China warehouse with its full address, for the bottom of the shipment page. */
/** Addresses for Nihao: every China warehouse, Hong Kong, then our Malabon warehouse. */
export function nihaoAddressBook(): Array<[string, string]> {
  return [...warehouseAddressBook(), ["Malabon Warehouse", malabonWarehouseAddress]];
}

export function warehouseAddressBook(): Array<[WarehouseName, string]> {
  return warehouseNames.map((warehouse) => [warehouse, warehouseAddress(warehouse)]);
}

export function shipmentShippingInstructions(shipment: ShippingInstructionShipment): string {
  return shippingInstructionsMessage(shipment);
}

export function copyButton(id: string, label = "Copy shipping instructions"): string {
  return `<button type="button" class="copy-shipping-instructions" data-copy-source="${id}">${label}</button>`;
}

export function copyScript(): string {
  return `<script src="/admin-copy.js" defer></script>`;
}

/** Shipping mark on the boxes: AIR KDOOR-XXXX for air, TD KDOOR-XXXX for Hong Kong, otherwise KDOOR-XXXX. */
export function supplierShippingMark(code: string, service: unknown, warehouse: unknown): string {
  if (/air/i.test(text(service))) return `AIR ${code}`;
  if (isHongKongWarehouse(warehouse)) return hongKongMark(code);
  return code;
}

export type SupplierMessageShipment = {
  customerName?: unknown;
  customerCode?: unknown;
  /** Sea Freight, Air Freight or Full Container. */
  service?: unknown;
  warehouse?: unknown;
  item?: unknown;
  clientPhone?: unknown;
};

/**
 * Short message the client forwards to their supplier, filled in from the
 * shipment (Em, 2026-11-11). Missing details show a [bracketed] placeholder.
 * Used by the customer portal only; removed from the admin shipment page (Em, 2026-12-19).
 */
export function supplierShipmentMessage(shipment: SupplierMessageShipment): string {
  const name = text(shipment.customerName, "there");
  const service = text(shipment.service);
  const type = !service ? "[Choose Sea or Air on Edit shipment]" : /air/i.test(service) ? "AIR ✈️" : "SEA 🚢";
  const customerCode = text(shipment.customerCode);
  const mark = customerCode ? supplierShippingMark(customerCode, service, shipment.warehouse) : "[Add the customer's KDOOR code]";
  const warehouse = text(shipment.warehouse);
  const address = warehouseAddress(warehouse) || "[Choose the China warehouse on Edit shipment]";
  return [
    `Hi ${name}! 😊`,
    "Please send this to your supplier.",
    "",
    `🚚 SHIPMENT: ${type}`,
    `🏷️ SHIPPING MARK / CARGO CODE: ${mark}`,
    `📦 ITEM: ${text(shipment.item, "[Add the item / product name]")}`,
    `📱 CLIENT PHONE NUMBER: ${text(shipment.clientPhone, "[Add the client's phone number]")}`,
    "",
    "📍 CHINA WAREHOUSE ADDRESS",
    address,
    "",
    "1. Packing List",
    "",
    "Every shipment must include:",
    "• Product description in Chinese",
    "• Material/composition",
    "• Quantity and weight",
    "• Supplier's phone number",
    "",
    "2. Proper Packaging",
    "",
    "All packages must be securely packed and undamaged. Fragile items require additional protection.",
    "⚠️ IMPORTANT: Packages with incomplete labels or damaged packaging will NOT be accepted by the warehouse.",
    "",
    "💚💙 KargoDoor PH",
  ].join("\n");
}

/** Asks the client for the supplier's courier details once shipped (Em's wording, 2026-12-19). */
export function onceShippedMessage(): string {
  return finishMessage(onceShippedLines);
}
