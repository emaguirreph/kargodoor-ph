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
      "Hi there! 😊 You can check your cargo anytime here: kargodoorph.com/track",
      "",
      "Or just send us your tracking number and we'll gladly check it for you. We'll also message you once your cargo arrives and is ready for release.",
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
      "Hi there! 😊 Thanks for asking. Our rates start at:",
      "• Sea, small boxes: ₱250",
      "• Air: ₱500 per kg",
      "• Bigger cargo: message us for the current sea rate",
      "",
      "Our rates are all-in: freight, customs clearance, duties and taxes are included. No upfront payment, you pay when your cargo arrives in Malabon.",
      "",
      "What are you shipping? Send us a photo, the size and the weight, and we'll prepare your quote.",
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
      "No minimum at all! 😊 Even 1 small box is welcome, starting at ₱250 by sea.",
      "",
      "What would you like to ship?",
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
      "Hi there! 😊 From China to Manila, it usually takes:",
      "• Sea: about 3–5 weeks",
      "• Air: about 5–7 days",
      "",
      "These are estimates. Customs, weather and holidays can affect the schedule, but we'll keep you updated.",
      "",
      "Which one suits you, sea or air?",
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
      "Great, booking is easy! 😊",
      "1. Create your account at kargodoorph.com",
      "2. Click Book a Shipment",
      "3. Fill in your item details",
      "",
      "Shipping batteries, liquids, food, cosmetics or branded items? Please message us before you buy so we can check them first.",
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
      "We'd love to help! 😊 Here's how it works:",
      "1. Order from your supplier in China",
      "2. Send us the item photo, quantity, size, weight and supplier location",
      "3. We'll give you the warehouse address and your cargo code",
      "4. Your supplier puts the code on every box and sends it to our warehouse",
      "5. We ship it to the Philippines and handle customs",
      "6. Pay and pick up in Malabon, or have it delivered",
      "",
      "Delivery is FREE for 2 CBM and up within 20 km of our Malabon warehouse.",
      "",
      "What would you like to ship?",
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
      "Hi there! 😊 Our warehouses are in:",
      "• China: Guangzhou, Yiwu, Shishi, and Fujian for air",
      "• Hong Kong and Taiwan",
      "• Philippines: Malabon, pickup 7 AM–7 PM",
      "",
      "Please message us before your supplier ships. We'll send the right address and your cargo code.",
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
