// Messenger keyword auto-replies (Em, 2026-12-05).
// When a customer types one of these words in a Messenger chat with the KargoDoor PH Page,
// the Page answers once with the text below (English, matched to the website FAQ, Dec 23 2026).
// Edit a reply here and redeploy to change it. The labels stay the same as the Business Suite FAQ
// buttons, because a tap on a button sends that text.
// Rule: never publish a per-CBM sea rate. Bigger sea cargo = "message us for the current sea rate".

export type KeywordRule = {
  id: "track" | "price" | "minimum" | "how_long" | "book" | "how_to_ship" | "warehouse";
  label: string;
  /** Words or phrases, matched on whole words after lower-casing and removing accents/punctuation. */
  keywords: string[];
  /** Extra patterns tried on the normalized text. */
  patterns?: RegExp[];
  /** How Meta's own FAQ answer for this topic starts in Business Suite (a separate copy, Dec 5 2026 texts). */
  metaFaqStart: string;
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
    metaFaqStart: "kargodoorph.com/track (KDSEA- or KDAIR- number)",
    reply: [
      "Hi! You can check it here anytime: kargodoorph.com/track 😊",
      "",
      "Or send us your tracking number and we'll look it up for you.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "price",
    label: "Magkano ang shipping?",
    keywords: ["magkano", "magkno", "mgkano", "magkanu", "presyo", "price", "prices", "pricing", "rate", "rates", "how much", "hm", "hmp", "cost", "singil", "quote", "quotation", "shipping fee"],
    metaFaqStart: "Sea: small boxes from ₱250 Bigger cargo: message us",
    reply: [
      "Hi! It depends on the size and weight, but here's where we start:",
      "• Sea: ₱250 for a small box",
      "• Air: ₱500 per kg",
      "",
      "For bigger cargo, message us for the current sea rate. Customs, duties and taxes are already included, and you only pay when your cargo reaches Malabon.",
      "",
      "What are you planning to ship? A photo plus the size and weight would help us give you a quote. 😊",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "minimum",
    label: "May minimum ba?",
    keywords: ["minimum", "min order", "minimum order", "moq", "kahit isa", "kahit 1", "kahit isang box", "isang box lang", "1 box lang", "1 piece lang", "isang piraso"],
    metaFaqStart: "Wala po! Kahit 1 small box, from ₱250 via sea",
    reply: [
      "No minimum! Even one small box is okay, starting at ₱250 by sea. 😊",
      "",
      "What are you planning to ship?",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "how_long",
    label: "Gaano katagal?",
    keywords: ["how long", "gaano katagal", "gano katagal", "gaano tagal", "gano tagal", "katagal", "ilang araw", "ilang days", "ilang weeks", "ilang linggo", "lead time", "transit time", "how many days", "how many weeks", "kailan darating", "kelan darating", "eta"],
    metaFaqStart: "Hello po! From China to Manila: Sea: 3–5 weeks Air: 5–7 days",
    reply: [
      "Hi! By sea it's usually 3–5 weeks, and by air around 5–7 days.",
      "",
      "It can move a little because of customs, weather or holidays, but we'll keep you posted.",
      "",
      "Are you in a hurry, or is sea okay for you? 😊",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "book",
    label: "Book your own shipment",
    keywords: ["book", "booking", "mag book", "magbook", "how to book", "paano mag book", "pano mag book", "create account", "create an account", "gumawa ng account", "sign up", "signup"],
    metaFaqStart: "1. Create an account with Kargodoorph.com 2. Click Book a shipment",
    reply: [
      "Yes, you can book it yourself! 😊",
      "",
      "Just create an account at kargodoorph.com, click Book a Shipment, and fill in your item details.",
      "",
      "If it's a battery, liquid, food, cosmetics or a branded item, message us first before you buy so we can check if we can ship it.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "how_to_ship",
    label: "Paano mag-ship?",
    keywords: ["how to ship", "how to order", "how does it work", "paano mag ship", "pano mag ship", "paano magship", "pano magship", "paano mag order", "pano mag order", "paano magpadala", "pano magpadala", "paano mag import", "pano mag import", "paano po ang process", "process", "proseso", "steps"],
    metaFaqStart: "Quick Shipment? Create an account at KargoDoorph.com",
    reply: [
      "It's easy, we'll guide you! 😊",
      "",
      "1. Order from your supplier in China",
      "2. Send us a photo of the item, the quantity, size, weight, and where your supplier is",
      "3. We'll give you the warehouse address and your cargo code. Your supplier needs to put the code on every box",
      "4. We ship it to the Philippines and take care of customs",
      "5. Pay when it arrives, then pick it up in Malabon or have it delivered",
      "",
      "Delivery is free if it's 2 CBM or more and within 20 km of our warehouse.",
      "",
      "What are you planning to ship?",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
  {
    id: "warehouse",
    label: "Saan ang warehouse?",
    keywords: ["warehouse", "bodega", "china address", "warehouse address", "saan kayo", "san kayo", "where are you located", "where is your warehouse", "location"],
    metaFaqStart: "China (sea): Guangzhou, Yiwu, Shishi for batteries",
    reply: [
      "Hi! In the Philippines, we're in Malabon. Pickup is 7 AM to 7 PM. 😊",
      "",
      "In China, we have warehouses in Guangzhou, Yiwu and Shishi, plus Fujian for air. We also have Hong Kong and Taiwan.",
      "",
      "Where is your supplier located? We'll tell you which one to use and send the full address with your cargo code.",
      "",
      SIGN_OFF,
    ].join("\n"),
  },
];

/** Same keyword in the same chat is answered at most once in this window. */
export const KEYWORD_WINDOW_HOURS = 24;
/** No keyword replies while a person from KargoDoor answered the chat in the last … hours. */
export const ADMIN_QUIET_HOURS = 6;
/** At most this many keyword replies per chat in KEYWORD_WINDOW_HOURS, all keywords together. */
export const MAX_REPLIES_PER_CHAT = 3;
/** One customer message gets at most this many answers. */
export const MAX_REPLIES_PER_MESSAGE = 2;
/** Wait this long before answering, so Meta's own FAQ answer or a fast staff reply can land first. */
export const REPLY_DELAY_MS = 5000;

/** Tag on every message this code sends; Meta returns it in the echo so we know it is ours. */
export const OWN_METADATA = "kd-keyword-reply";

// The Business Suite FAQ buttons send the question text; Meta answers those itself.
export const FAQ_BUTTON_QUESTIONS = KEYWORD_RULES.map((r) => r.label);

// Business Suite greeting and away messages. These echoes are automatic, not a person replying.
export const GREETING_MARKERS = ["for a quick quote po", "pasend lang po", "offline po kami", "how can we help you today", "babalik kami by"];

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
    for (const answer of [rule.metaFaqStart, rule.reply]) {
      const start = squash(answer).slice(0, 40);
      if (start.length >= 15 && t.includes(start)) return rule.id;
    }
  }
  return null;
}
