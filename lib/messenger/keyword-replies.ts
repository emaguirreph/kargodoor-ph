// Messenger keyword auto-replies (Em, 2026-12-05).
// When a customer types one of these words in a Messenger chat with the KargoDoor PH Page,
// the Page answers once with the FAQ text Em approved (same wording as the live Business
// Suite FAQ buttons, Dec 5 2026). Edit a reply here and redeploy to change it.
// Rule: never publish a per-CBM sea rate. Bigger sea cargo = "message us for the current sea rate".

export type KeywordRule = {
  id: "track" | "price" | "minimum" | "how_long" | "how_to_ship" | "warehouse";
  label: string;
  /** Words or phrases, matched on whole words after lower-casing and removing accents/punctuation. */
  keywords: string[];
  /** Extra patterns tried on the normalized text. */
  patterns?: RegExp[];
  reply: string;
};

// Order matters: the most specific topics first. One customer message gets at most
// MAX_REPLIES_PER_MESSAGE answers, taken from the top of this list.
export const KEYWORD_RULES: KeywordRule[] = [
  {
    id: "track",
    label: "Track my cargo",
    keywords: ["track", "tracking", "tracking number", "nasaan na", "nasan na", "asan na", "san na", "where is my cargo", "where is my package", "status ng cargo", "status ng shipment", "update sa cargo", "update ng cargo"],
    patterns: [/\bkd(sea|air)\s?\d{3,}/],
    reply: [
      "Track my cargo 📦",
      "• kargodoorph.com/track (KDSEA- or KDAIR- number)",
      "• Or send dito ang tracking number, kami na mag-check",
    ].join("\n"),
  },
  {
    id: "price",
    label: "Magkano ang shipping?",
    keywords: ["magkano", "magkno", "mgkano", "magkanu", "presyo", "price", "prices", "pricing", "rate", "rates", "how much", "hm", "hmp", "cost", "singil", "quote", "quotation", "shipping fee"],
    reply: [
      "Magkano ang shipping? 💰",
      "• Sea: small boxes from ₱250",
      "• Bigger cargo: message us for the current sea rate",
      "• Air: ₱500/kg",
      "• No upfront payment, bayad pag dating sa Malabon",
    ].join("\n"),
  },
  {
    id: "minimum",
    label: "May minimum ba?",
    keywords: ["minimum", "min order", "minimum order", "moq", "kahit isa", "kahit 1", "kahit isang box", "isang box lang", "1 box lang", "1 piece lang", "isang piraso"],
    reply: [
      "May minimum ba? 📦",
      "• Wala po! Kahit 1 small box, from ₱250 via sea",
    ].join("\n"),
  },
  {
    id: "how_long",
    label: "Gaano katagal?",
    keywords: ["how long", "gaano katagal", "gano katagal", "gaano tagal", "gano tagal", "katagal", "ilang araw", "ilang days", "ilang weeks", "ilang linggo", "lead time", "transit time", "how many days", "how many weeks", "kailan darating", "kelan darating", "eta"],
    reply: [
      "Gaano katagal? ⏱️",
      "• Sea: 3–5 weeks",
      "• Air: 5–7 days",
      "• From Malabon warehouse: FREE delivery for 2 CBM and up within 20 km",
      "• Small packages via Lalamove, with applicable fees",
    ].join("\n"),
  },
  {
    id: "how_to_ship",
    label: "Paano mag-ship?",
    keywords: ["how to ship", "how to order", "how to book", "how does it work", "paano mag ship", "pano mag ship", "paano magship", "pano magship", "paano mag order", "pano mag order", "paano magpadala", "pano magpadala", "paano mag import", "pano mag import", "paano po ang process", "process", "proseso", "steps"],
    reply: [
      "Paano mag-ship? 🚢",
      "• Send item details, bibigyan namin kayo ng price",
      "• Bibigyan namin kayo ng KDOOR code + China warehouse address",
      "• Si supplier ang magde-deliver sa warehouse namin",
      "• Ship namin to Malabon",
      "• Bayad pag dating, pick up or delivery",
      "• Book: kargodoorph.com/chat",
    ].join("\n"),
  },
  {
    id: "warehouse",
    label: "Saan ang warehouse?",
    keywords: ["warehouse", "bodega", "china address", "warehouse address", "saan kayo", "san kayo", "where are you located", "where is your warehouse", "location"],
    reply: [
      "Saan ang warehouse? 📍",
      "• China (sea): Guangzhou, Yiwu, Shishi for batteries",
      "• Air: Fujian",
      "• PH: Malabon",
      "• Exact address + KDOOR code pag ready na kayo mag-ship",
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
export const GREETING_MARKERS = ["pasend lang po", "offline po kami", "how can we help you today", "babalik kami by"];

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
  for (const rule of KEYWORD_RULES) {
    // Compare the first two answer lines (after our heading), which stay the same however
    // Business Suite lays them out.
    const start = squash(rule.reply.split("\n").slice(1, 3).join(" "));
    if (start.length >= 15 && t.includes(start)) return rule.id;
  }
  return null;
}
