"use client";

import { MessengerLink } from "@/components/messenger-link";
import { WHATSAPP_NUMBER } from "@/lib/contact-links";
import { specialHandlingText, type SpecialHandling } from "@/lib/item-match";

/** Shown instead of a price for phones, sensitive and prohibited items (Em, 2026-12-29). */
export function SpecialItem({ kind, item, service, button }: { kind: SpecialHandling; item: string; service: "sea" | "air"; button: (color: "green" | "blue") => string }) {
  const text = `Hi KargoDoor PH! I want to ask about shipping this item by ${service}: ${item.trim()}`;
  return <>
    <p><b>Please contact us for this item</b></p>
    <p>{specialHandlingText(kind)}</p>
    <MessengerLink className={button("green")} target="_blank" rel="noopener noreferrer">MESSAGE US ON MESSENGER</MessengerLink>
    <a className={button("blue")} href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">WHATSAPP 0919 932 3077</a>
  </>;
}
