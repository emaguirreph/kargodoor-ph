// Messenger keyword auto-replies (Em, 2026-12-05).
// When a customer types one of these words in a Messenger chat with the KargoDoor PH Page,
// the Page answers once with the text below (English, matched to the website FAQ, Dec 23 2026).
// Edit a reply here and redeploy to change it. The labels stay the same as the Business Suite FAQ
// buttons, because a tap on a button sends that text.
// Em asked for all package rates in the price answer (Dec 23 2026). The per-CBM and per-kg sea rates come
// from the calculator, so they cannot go out of date here. Always say "starts at".

import { seaBulkRate, seaCbmRate, seaKiloRate } from "../rate-examples";

export type KeywordRule = {
  id: "track" | "price" | "minimum" | "how_long" | "book" | "how_to_ship" | "warehouse";
  label: string;
  /** Words or phrases, matched on whole words after lower-casing and removing accents/punctuation. */
  keywords: string[];
  /** Extra patterns tried on the normalized text. */
  patterns?: RegExp[];
  /** How Meta's own FAQ answers for this topic start in Business Suite (a separate copy; every wording used so far). */
  metaFaqStarts: string[];
  reply: string;
};

const SIGN_OFF = "💚💙 KargoDoor PH";

// Order matters: the most specific topics first. One customer message gets at most
// MAX_REPLIES_PER_MESSAGE answers, taken from the top of this list.
export const KEYWORD_RULES: KeywordRule[] = [
  {
    id: "track",
    label: "Track my cargo",
    keywords: ["track", "tracking", "tracking number", "nasaan na", "nasan na", "asan na", "san na", "where is my cargo", "where is my package", "status ng cargo", "status ng shipment", "update sa cargo", "update ng cargo"],
    patterns: [/\bkd(sea|air)\s?\d{3,}/],
    metaFaqStarts: [
      "kargodoorph.com/track (KDSEA- or KDAIR- number)",
      "You can track your cargo: kargodoorph.com/track Or send dito ang tracking number",
    ],
    reply: [
      "Hello po! You can check your cargo anytime at kargodoorph.com/track.",
      "",
      "You can also send us your tracking number here and we'll be happy to check it for you po.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "price",
    label: "Magkano ang shipping?",
    keywords: ["magkano", "magkno", "mgkano", "magkanu", "presyo", "price", "prices", "pricing", "rate", "rates", "how much", "hm", "hmp", "cost", "singil", "quote", "quotation", "shipping fee"],
    metaFaqStarts: [
      "Sea: small boxes from ₱250 Bigger cargo: message us",
      "Sea: small boxes Starts at ₱250 Bigger cargo: Starts at ₱8999 per CBM",
    ],
    reply: [
      "Hello po! Thank you for your interest. Here are our rates:",
      "",
      "SEA (3–5 weeks)",
      "• KD Mini, up to 0.01 CBM: starts at ₱250",
      "• KD Lite, up to 0.05 CBM: starts at ₱750",
      "• KD Plus, up to 0.125 CBM: starts at ₱1,499",
      `• KD Standard, above 0.125 CBM: starts at ${seaCbmRate} per CBM (minimum ₱1,700)`,
      `• 3 CBM and up: starts at ${seaBulkRate} per CBM`,
      `• KD Max, heavy cargo: starts at ${seaKiloRate} per kg`,
      "",
      "AIR (5–7 days)",
      "• Starts at ₱500 per kg",
      "",
      "Customs, duties and taxes are already included. No upfront payment po, you only pay when your cargo arrives in Malabon.",
      "",
      "Get your estimate in about a minute here: kargodoorph.com/rates-calculator",
      "",
      "Or send us your item, gross weight (kg) and gross volume (CBM) or the box size, and we'll gladly prepare your quote po.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "minimum",
    label: "May minimum ba?",
    keywords: ["minimum", "min order", "minimum order", "moq", "kahit isa", "kahit 1", "kahit isang box", "isang box lang", "1 box lang", "1 piece lang", "isang piraso"],
    metaFaqStarts: [
      "Wala po! Kahit 1 small box, from ₱250 via sea",
      "Wala po! Kahit 1 small box, pwede po. Starts at ₱250",
    ],
    reply: [
      "Hello po! We don't have a minimum. Even one small box is welcome, and sea shipping starts at ₱250.",
      "",
      "May we know what item you'd like to ship po?",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "how_long",
    label: "Gaano katagal?",
    keywords: ["how long", "gaano katagal", "gano katagal", "gaano tagal", "gano tagal", "katagal", "ilang araw", "ilang days", "ilang weeks", "ilang linggo", "lead time", "transit time", "how many days", "how many weeks", "kailan darating", "kelan darating", "eta"],
    metaFaqStarts: [
      "Hello po! From China to Manila: Sea: 3–5 weeks Air: 5–7 days",
      "Hello po! From China Warehouse to Manila Warehouse: Sea: 3–5 weeks",
    ],
    reply: [
      "Hello po! From China to Manila, sea takes around 3–5 weeks and air takes around 5–7 days.",
      "",
      "Customs, weather or holidays may sometimes cause a delay, but we'll keep you updated along the way.",
      "",
      "Would you prefer sea or air po?",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "book",
    label: "Book your own shipment",
    keywords: ["book", "booking", "mag book", "magbook", "how to book", "paano mag book", "pano mag book", "create account", "create an account", "gumawa ng account", "sign up", "signup"],
    metaFaqStarts: [
      "1. Create an account with Kargodoorph.com 2. Click Book a shipment",
    ],
    reply: [
      "Hello po! You can book your shipment online:",
      "",
      "1. Create an account at kargodoorph.com",
      "2. Click Book a Shipment",
      "3. Fill in your item details",
      "",
      "If your item is a battery, liquid, food, cosmetics or a branded product, please message us first before buying so we can check if it's allowed. We're happy to help po.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "how_to_ship",
    label: "Paano mag-ship?",
    keywords: ["how to ship", "how to order", "how does it work", "paano mag ship", "pano mag ship", "paano magship", "pano magship", "paano mag order", "pano mag order", "paano magpadala", "pano magpadala", "paano mag import", "pano mag import", "paano po ang process", "process", "proseso", "steps"],
    metaFaqStarts: [
      "Quick Shipment? Create an account at KargoDoorph.com",
    ],
    reply: [
      "Hello po! We'll be happy to help. There are two ways to ship with us:",
      "",
      "OPTION 1: We prepare your quote",
      "1. Send us a photo of your item, the quantity, gross weight (kg), gross volume (CBM) or the box size, and your supplier's location",
      "2. We'll send your quote, the warehouse address and your cargo code",
      "",
      "OPTION 2: Book it yourself",
      "1. Check your estimate at kargodoorph.com/rates-calculator",
      "2. Create an account at kargodoorph.com and click Book a Shipment",
      "",
      "For both, your supplier puts the cargo code on every box and sends it to our warehouse. We ship it to the Philippines and take care of customs. You pay when it arrives in Malabon, then pick it up or have it delivered.",
      "",
      "Please check first if your item is prohibited or sensitive, like batteries, liquids, food, medicine, cosmetics or branded goods. If you're not sure, message us before you buy po.",
      "",
      "Which option would you prefer?",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "warehouse",
    label: "Saan ang warehouse?",
    keywords: ["warehouse", "bodega", "china address", "warehouse address", "saan kayo", "san kayo", "where are you located", "where is your warehouse", "location"],
    metaFaqStarts: [
      "China (sea): Guangzhou, Yiwu, Shishi for batteries",
    ],
    reply: [
      "Hello po! Here are our warehouse locations:",
      "",
      "• Philippines: Malabon (pickup 7 AM–7 PM)",
      "• China: Guangzhou, Yiwu and Shishi, plus Fujian for air",
      "• Hong Kong and Taiwan",
      "",
      "May we know where your supplier is located? We'll recommend the right warehouse and send you the full address with your cargo code.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
];

/** Same keyword in the same chat is answered at most once in this window. */
export const KEYWORD_WINDOW_HOURS = 24;
/** No keyword replies while a person from KargoDoor answered the chat in the last … hours. */
export const ADMIN_QUIET_HOURS = 6;
/** A Page message this soon after the customer's message is a Business Suite automation, not a person.
 * Its texts can be edited in Meta at any time, and may be only a picture, so wording alone is not enough. */
export const AUTOMATION_ECHO_MS = 10_000;
/** At most this many keyword replies per chat in KEYWORD_WINDOW_HOURS, all keywords together. */
export const MAX_REPLIES_PER_CHAT = 3;
/** One customer message gets at most this many answers. */
export const MAX_REPLIES_PER_MESSAGE = 2;
/** Wait this long before answering, so Meta's own FAQ answer or a fast staff reply can land first. */
export const REPLY_DELAY_MS = 5000;

/** Tag on every message this code sends; Meta returns it in the echo so we know it is ours. */
export const OWN_METADATA = "kd-keyword-reply";

// The Business Suite FAQ buttons send the question text; Meta answers those itself.
export const FAQ_BUTTON_QUESTIONS = [...KEYWORD_RULES.map((r) => r.label), "Shipping Rates"];

// Business Suite greeting and away messages. These echoes are automatic, not a person replying.
export const GREETING_MARKERS = ["for a quick quote po", "pasend lang po", "offline po kami", "how can we help you today", "babalik kami by", "shipping overview po", "customer service hours"];

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[-_/]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const compiled = KEYWORD_RULES.map((rule) => ({
  rule,
  res: [
    ...rule.keywords.map((k) => new RegExp(`(?:^| )${escapeRe(normalize(k))}(?: |$)`)),
    ...(rule.patterns ?? []),
  ],
}));

/** Rules whose keywords appear in the text, in KEYWORD_RULES order. */
export function matchRules(text: string): KeywordRule[] {
  const t = normalize(text);
  if (!t) return [];
  return compiled.filter(({ res }) => res.some((re) => re.test(t))).map(({ rule }) => rule);
}

/** Letters and digits only, for comparing texts that Meta may reformat (bullets, line breaks). */
const squash = (s: string) => normalize(s).replace(/ /g, "");

export function isFaqButtonText(text: string): boolean {
  const t = squash(text);
  return !!t && FAQ_BUTTON_QUESTIONS.some((q) => squash(q) === t);
}

export function isGreetingText(text: string): boolean {
  const t = normalize(text);
  return GREETING_MARKERS.some((m) => t.includes(normalize(m)));
}

/** If a Page message is one of the FAQ answers (sent by Meta's FAQ), which rule it answers. */
export function faqAnswerRule(text: string): KeywordRule["id"] | null {
  const t = squash(text);
  if (t.length < 20) return null;
  // Compare the start of each answer, letters and digits only, so Business Suite's one-line
  // layout with bullets matches our line-by-line version.
  for (const rule of KEYWORD_RULES) {
    for (const answer of [...rule.metaFaqStarts, rule.reply]) {
      const start = squash(answer).slice(0, 40);
      if (start.length >= 15 && t.includes(start)) return rule.id;
    }
  }
  return null;
}
