// Works out where a website visitor came from, in the browser, and reads it back on the server.
// Only facts are used: the link's tags and the website that sent them. Anything else is
// "Direct or unknown", never a guess. No IP address or click ID is stored.

export const SOURCE_COOKIE = "kd_src";
export const SOURCE_DAYS = 90;
export const UNKNOWN_CHANNEL = "Direct or unknown";
export const NOT_RECORDED = "Not recorded";

/** Found by the website. */
export const autoChannels = [
  "Google Search", "Google Ads", "Google Business Profile", "Facebook", "Facebook or Instagram", "Facebook Ads", "Instagram",
  "Messenger", "TikTok", "TikTok Ads", "Referral", "Other search engine", "AI assistant", "Email", "Other website", "Other tagged link", UNKNOWN_CHANNEL,
] as const;
/** Only staff can know these, so they are picked by hand in admin. */
export const staffOnlyChannels = ["WhatsApp", "Viber", "Phone call", "Repeat customer", "Other"] as const;
export const channels = [...autoChannels.filter((c) => c !== UNKNOWN_CHANNEL), ...staffOnlyChannels, UNKNOWN_CHANNEL] as const;
export type Channel = (typeof channels)[number];
export const isChannel = (value: unknown): value is Channel => channels.includes(value as Channel);

export type Touch = { c: Channel; campaign?: string; medium?: string; host?: string; path?: string; ref?: string };
/** first = how they found us, latest = the last known source before the inquiry. */
export type StoredSource = { first: Touch; latest: Touch };

const clean = (value: string | null | undefined, max: number) => {
  // Email addresses and long numbers can be pasted into a tag by mistake; never keep them.
  const text = (value ?? "").replace(/[^\p{L}\p{N} ._/+-]/gu, "").trim().slice(0, max);
  return /\d{9,}/.test(text) || /@/.test(value ?? "") ? undefined : text || undefined;
};
const cleanHost = (host: string | undefined) => host && /^[a-z0-9.-]{3,100}$/.test(host) ? host : undefined;
const is = (host: string, ...domains: string[]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
const isGoogle = (host: string) => /^(?:www\.|m\.)?google\.(?:com|[a-z]{2,3})(?:\.[a-z]{2})?$/.test(host) || host === "com.google.android.googlequicksearchbox";
const ours = (host: string) => is(host, "kargodoorph.com") || /^kargodoor-ph\..*\.workers\.dev$/.test(host) || host === "localhost" || host === "127.0.0.1";
// Pages people pass through on the way back to us (sign-in, payment): not a source.
const passing = (host: string) => is(host, "accounts.google.com", "cloudflareaccess.com", "gcash.com");
const paid = (medium: string) => /^(cpc|ppc|paid.*|ads?|cpm)$/.test(medium);

function channelFor(params: URLSearchParams, host: string, referral: string | undefined): Channel | null {
  const source = (params.get("utm_source") ?? "").trim().toLowerCase(), medium = (params.get("utm_medium") ?? "").trim().toLowerCase();
  if (["gclid", "gbraid", "wbraid"].some((key) => params.get(key))) return "Google Ads";
  if (referral) return "Referral";
  if (source) {
    if (/^(gbp|gmb|google[-_ ]?(business|maps?).*)$/.test(source) || /^(gbp|gmb)$/.test(medium)) return "Google Business Profile";
    if (/^google/.test(source)) return paid(medium) ? "Google Ads" : "Google Search";
    if (/^(facebook|fb|meta)/.test(source)) return paid(medium) ? "Facebook Ads" : "Facebook";
    if (/^(instagram|ig)/.test(source)) return paid(medium) ? "Facebook Ads" : "Instagram";
    if (/^tiktok/.test(source)) return paid(medium) ? "TikTok Ads" : "TikTok";
    if (/^messenger/.test(source)) return "Messenger";
    if (/^(chatgpt|perplexity|claude|gemini|copilot)/.test(source)) return "AI assistant";
    if (/mail/.test(source) || medium === "email") return "Email";
    return "Other tagged link";
  }
  if (host) {
    if (isGoogle(host)) return "Google Search";
    if (is(host, "business.google.com", "maps.google.com")) return "Google Business Profile";
    if (is(host, "l.messenger.com", "messenger.com", "m.me") || host === "com.facebook.orca") return "Messenger";
    if (is(host, "facebook.com", "fb.com", "fb.me") || host === "com.facebook.katana") return "Facebook";
    if (is(host, "instagram.com") || host === "com.instagram.android") return "Instagram";
    if (is(host, "tiktok.com")) return "TikTok";
    if (is(host, "bing.com", "yahoo.com", "duckduckgo.com", "ecosia.org", "brave.com", "yandex.com", "baidu.com") && !is(host, "mail.yahoo.com")) return "Other search engine";
    if (is(host, "chatgpt.com", "openai.com", "perplexity.ai", "claude.ai", "gemini.google.com", "copilot.microsoft.com")) return "AI assistant";
    if (is(host, "mail.google.com", "mail.yahoo.com", "outlook.live.com", "outlook.office.com") || host === "com.google.android.gm") return "Email";
    return "Other website";
  }
  // Facebook and Instagram both add fbclid, to free posts and ads alike. It does not prove an ad.
  if (params.get("fbclid")) return "Facebook or Instagram";
  if (params.get("ttclid")) return "TikTok";
  return null;
}

/** The source of this page visit, or null when the page was opened from our own site or gives no clue. */
export function detectTouch(href: string, referrer: string): Touch | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  let host = "";
  try { host = referrer ? new URL(referrer).hostname.toLowerCase() : ""; } catch { /* unreadable: no clue */ }
  const internal = Boolean(host) && (ours(host) || passing(host) || host === url.hostname.toLowerCase());
  if (internal) host = "";
  const code = /^KDOOR-?(\d{4,6})$/i.exec((url.searchParams.get("ref") ?? "").trim());
  const referral = code ? `KDOOR-${code[1]}` : undefined;
  const channel = channelFor(url.searchParams, host, referral);
  if (!channel) return null;
  return {
    c: channel,
    campaign: clean(url.searchParams.get("utm_campaign"), 80),
    medium: clean(url.searchParams.get("utm_medium"), 40),
    host: cleanHost(host),
    path: cleanPath(url.pathname),
    ref: referral,
  };
}

const cleanPath = (path: string) => /^\/[\w/.-]{0,119}$/.test(path) ? path : undefined;

/** A direct visit never replaces a known source, so "Google today, typed the address tomorrow" stays Google. */
export function nextSource(stored: StoredSource | null, touch: Touch | null, path: string): StoredSource | null {
  if (!stored) {
    const first: Touch = touch ?? { c: UNKNOWN_CHANNEL, path: cleanPath(path) };
    return { first, latest: first };
  }
  return touch ? { first: stored.first, latest: touch } : null;
}

export const encodeSource = (value: StoredSource) => encodeURIComponent(JSON.stringify(value));

function readTouch(value: unknown): Touch | null {
  if (!value || typeof value !== "object") return null;
  const touch = value as Record<string, unknown>;
  // The visitor can edit a cookie, so only channels the website itself sets are accepted.
  if (!autoChannels.includes(touch.c as (typeof autoChannels)[number])) return null;
  const text = (key: string, max: number) => typeof touch[key] === "string" ? clean(touch[key] as string, max) : undefined;
  return {
    c: touch.c as Channel, campaign: text("campaign", 80), medium: text("medium", 40),
    host: typeof touch.host === "string" ? cleanHost(touch.host) : undefined,
    path: typeof touch.path === "string" ? cleanPath(touch.path) : undefined,
    ref: typeof touch.ref === "string" && /^KDOOR-\d{4,6}$/.test(touch.ref) ? touch.ref : undefined,
  };
}

export function readSource(cookieHeader: string | null | undefined): StoredSource | null {
  const raw = (cookieHeader ?? "").split(/;\s*/).find((part) => part.startsWith(`${SOURCE_COOKIE}=`))?.slice(SOURCE_COOKIE.length + 1);
  if (!raw || raw.length > 3000) return null;
  try {
    const value = JSON.parse(decodeURIComponent(raw)) as { first?: unknown; latest?: unknown };
    const latest = readTouch(value.latest);
    return latest ? { first: readTouch(value.first) ?? latest, latest } : null;
  } catch { return null; }
}
