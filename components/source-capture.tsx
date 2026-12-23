"use client";

import { useEffect } from "react";
import { detectTouch, encodeSource, nextSource, readSource, SOURCE_COOKIE, SOURCE_DAYS } from "@/lib/inquiry-source";

/** Remembers how a visitor found the website, so their inquiry can be credited to it. Runs once per page load. */
export function SourceCapture() {
  useEffect(() => {
    try {
      const next = nextSource(readSource(document.cookie), detectTouch(window.location.href, document.referrer), window.location.pathname);
      if (next) document.cookie = `${SOURCE_COOKIE}=${encodeSource(next)}; Max-Age=${SOURCE_DAYS * 86_400}; Path=/; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
    } catch { /* cookies blocked: the inquiry still works and shows as Not recorded */ }
  }, []);
  return null;
}
