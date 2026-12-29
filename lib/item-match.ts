// Reads the ITEM a website visitor typed and picks the admin rate it falls under, so the
// website cannot quote a phone as ordinary cargo (₱530 instead of ₱980, a client, 2026-12-29).
// Phones, sensitive and prohibited items get no online price at all: see specialHandling below.
// Free text can't be read perfectly: anything not recognised stays on the ordinary rate, and
// the calculators show which rate was used.
import type { AirItem } from "./admin/quotation-pricing";

export type Device = "phone" | "tablet" | "laptop" | "computer";

const DEVICES: [Device, RegExp][] = [
  // Highest rate first: a mix of devices is quoted at the highest one.
  ["laptop", /\b(laptops?|macbooks?|chromebooks?|notebook computers?)\b/],
  ["tablet", /\b(tablets?|ipads?|ipad\d+)\b/],
  ["phone", /\b(phones?|i ?phones? ?\d*|(cell|smart|mobile|android)phones?|cp|selpon|selfon|mobiles?|samsung galaxy|redmi|poco)\b/],
  ["computer", /\b(computers?|desktops?|pc sets?|gaming pc|imacs?)\b/],
];
/** "Phone case", "laptop bag", "computer table": things for or shaped like a device, not the device. */
const NOT_A_DEVICE = /\b(cas(e|es|ing|ings)|covers?|holders?|stands?|straps?|lanyards?|bags?|sleeves?|pouch(es)?|mounts?|grips?|stickers?|skins?|protectors?|tempered|glass|films?|chargers?|charging|cables?|cords?|adapters?|adaptors?|power ?banks?|batter(y|ies)|parts?|spare|accessor(y|ies)|screens?|lcds?|housings?|motherboards?|keyboards?|mouse|earphones?|headphones?|headsets?|earbuds|speakers?|lens(es)?|tripods?|racks?|trays?|tables?|desks?|chairs?|box(es)?|packaging|toys?|dummy|charms?|rings?|wallets?|coolers?|fans?|hubs?|docks?|pads?|organizers?|repair|tools?)\b/;
/** Tablets you swallow or drop in water. */
const NOT_A_TABLET = /\b(cleaning|cleaner|dish ?washer|dishwashing|effervescent|chlorine|toilet|detergent|salt)\b/;

const MEDICINE = /\b(medicines?|medications?|gamot|vitamins?|supplements?|capsules?|collagen|gluta(thione)?|probiotics?|paracetamol)\b/;
const RESTRICTED = /\b(liquids?|powders?|foods?|snacks?|cand(y|ies)|chocolates?|noodles|coffee|tea|sauces?|perfumes?|pabango|lotions?|shampoos?|serums?|creams?|oils?|electronics?|gadgets?|chargers?|cables?|power ?banks?|earphones?|headphones?|headsets?|earbuds|airpods|speakers?|smart ?watch(es)?|cameras?|keyboards?|monitors?|routers?|motherboards?|processors?|graphics cards?|gpus?|cpus?|ssds?|hard drives?|lcds?|computers?|desktops?|pc sets?|gaming pc|imacs?|((phone|laptop|computer|tablet|pc) (spare )?parts))\b/;
/** "Food container", "makeup powder brush", "camera bag": ordinary goods. */
const ORDINARY = /\b(cas(e|es|ing|ings)|covers?|holders?|stands?|straps?|bags?|sleeves?|pouch(es)?|containers?|bottles?|packaging|box(es)?|brush(es)?|organizers?|racks?|trays?|tables?|desks?|chairs?|toys?|mugs?|cups?|stickers?|pads?|tripods?|shirts?)\b/;

const clean = (item: string) => item.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();

function deviceIn(text: string): Device | null {
  if (MEDICINE.test(text)) return null;
  for (const [device, pattern] of DEVICES) if (pattern.test(text) && !(device === "tablet" && NOT_A_TABLET.test(text))) return device;
  return null;
}

/** The phone, tablet, laptop or computer being shipped, or null for anything else. */
export function deviceFor(item: string): Device | null {
  // "iPhone 15 with free case" is a phone: what comes after "with" does not change the item.
  const parts = clean(item).split(/\b(?:with|w\/|including|incl|free)(?=\s|$)/)[0].split(/\s*(?:,|;|\/|\+|&|\band\b|\bat\b)\s*/).filter(Boolean);
  const last = parts.at(-1) ?? "";
  // "Phone and laptop stand" is a stand; "phone and charger" is still a phone.
  if (parts.length === 2 && deviceIn(last) && NOT_A_DEVICE.test(last)) return null;
  const found = parts.filter((part) => !NOT_A_DEVICE.test(part)).map(deviceIn);
  return DEVICES.map(([device]) => device).find((device) => found.includes(device)) ?? null;
}

/** The admin air rate for what was typed. */
export function airItemFor(item: string): AirItem {
  const device = deviceFor(item), text = clean(item);
  if (device === "laptop") return "Laptop Computers";
  if (device === "tablet") return "Tablets";
  if (device === "phone") return "Mobile Phones";
  if (ORDINARY.test(text)) return "Ordinary Items";
  if (MEDICINE.test(text)) return "Medicine and Food Supplements";
  return RESTRICTED.test(text) ? "Liquid, Powder, Food, Computer Parts, Electronics" : "Ordinary Items";
}

/** Devices charged per piece. Desktop computers are per piece by sea, per kilo by air. */
export function pieceDevice(service: "sea" | "air", item: string): Device | null {
  const device = deviceFor(item);
  return service === "air" && device === "computer" ? null : device;
}

/** "2 pcs", "3", "10 units · 1 box" → 2, 3, 10. "1 box" is not a number of pieces → 0. */
export function piecesFromText(quantity: string): number {
  const text = quantity.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
  const match = /(?:^|[^\d.])(\d+)\s*(?:pcs?|pieces?|pirasos?|units?|sets?|(?:cell|smart)?phones?|tablets?|laptops?|computers?)\b/.exec(text) ?? /^\s*(\d+)\s*$/.exec(text);
  return match ? Number(match[1]) : 0;
}

// ---------- items that get no online price ----------

/** Never accepted: the same list as our emails and shipping instructions. */
const PROHIBITED_ITEM = /\b(fakes?|counterfeits?|replicas?|class a|ukay( ukay)?|(used|second ?hand|pre ?loved) (clothes|clothing|shoes|bags)|flammables?|gasoline|petrol|butane|lighters?|explosives?|fireworks?|firecrackers?|paputok|firearms?|pistols?|rifles?|(?<!(glue|massage|water|spray|nail|heat|toy|hot) )guns?|ammunitions?|ammo|bullets?|laser (machines?|cutters?|engravers?)|high powered lasers?|vapes?|vaping|e ?cig(arette)?s?|cigarettes?|yosi|tobacco|drugs?|marijuana|cannabis|weed)\b/;
/** Branded goods need a check that they are originals; a branded bag or box counts too. */
const BRANDED_ITEM = /\b(branded|designer|nike|adidas|jordans?|gucci|louis vuitton|chanel|dior|prada|hermes|rolex)\b/;
/** Needs our team first: batteries, liquids, chemicals, food, medicine, cosmetics, branded goods, machines, device parts. */
const SENSITIVE_ITEM = /\b(batter(y|ies)|power ?banks?|e ?bikes?|e ?scooters?|electric (bikes?|scooters?|tools?)|scooters?|hoverboards?|drones?|liquids?|chemicals?|hazardous|acids?|alcohols?|aerosols?|perfumes?|pabango|colognes?|oils?|paints?|glues?|resins?|inks?|detergents?|powders?(?! coated)|foods?|snacks?|cand(y|ies)|chocolates?|noodles|coffee|tea (leaves|bags?)|sauces?|drinks?|beverages?|milk|medicines?|medications?|gamot|vitamins?|supplements?|capsules?|collagen|gluta(thione)?|probiotics?|paracetamol|cosmetics?|make ?up|lipsticks?|lotions?|skin ?care|serums?|sunscreens?|shampoos?|soaps?|(face|skin|hand|whitening) creams?|creams|machines?|machinery|motors?(?! (parts?|accessor))|engines?|generators?|(motorized|power) tools?|drills?|grinders?|chainsaws?|(phone|laptop|computer|tablet|pc) (spare )?parts|motherboards?|processors?|graphics cards?)\b/g;
/** "Food container", "perfume bottle", "machine cover": the container, not what goes inside. "Bottles of perfume" still counts. */
const THING_FOR_IT = /^(?: [a-z]+){0,2} (cas(e|es|ing|ings)|covers?|holders?|stands?|bags?|pouch(es)?|containers?|bottles?|jars?|packaging|box(es)?|brush(es)?|organizers?|racks?|trays?|tables?|mugs?|cups?|stickers?|dispensers?|molds?|toys?|paintings?)\b/;

export type SpecialHandling = "prohibited" | "sensitive";

/** Phones, sensitive and prohibited items get no online price; the visitor contacts us instead (Em, 2026-12-29). */
export function specialHandling(item: string): SpecialHandling | null {
  const text = clean(item);
  if (PROHIBITED_ITEM.test(text)) return "prohibited";
  return deviceFor(item) || BRANDED_ITEM.test(text) || hasOwn(text, SENSITIVE_ITEM) ? "sensitive" : null;
}

/** True when the text names the thing itself, not a container or cover for it. */
function hasOwn(text: string, pattern: RegExp): boolean {
  return [...text.matchAll(pattern)].some((match) => !THING_FOR_IT.test(text.slice(match.index + match[0].length)));
}

export const specialHandlingText = (kind: SpecialHandling) => kind === "prohibited"
  ? "This item may be on our prohibited list, so we can't give an online estimate. Please contact us before you buy or ship it."
  : "This item needs special handling, so we can't give an online estimate. Please contact us directly for your quote, before you buy or ship it.";
