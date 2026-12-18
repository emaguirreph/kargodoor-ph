"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const KEY = "kd-sourcing-popup-seen";
// Pages where the pop-up would get in the way (or already is the sourcing page).
const SKIP = ["/sourcing", "/customer", "/verify-email", "/privacy-policy", "/terms", "/data-deletion"];

/** "New service: China Sourcing" pop-up, shown once per visit (browser session) a few seconds after landing. */
export function SourcingPopup() {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (SKIP.some((path) => pathname.startsWith(path))) return;
    try { if (sessionStorage.getItem(KEY)) return; } catch { return; }
    const timer = window.setTimeout(() => {
      try { sessionStorage.setItem(KEY, "1"); } catch { /* private mode: still show once */ }
      setOpen(true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="modal src-pop" role="dialog" aria-modal="true" aria-labelledby="src-pop-title">
        <span className="new-badge">NEW SERVICE</span>
        <button className="x" type="button" aria-label="Close" onClick={() => setOpen(false)}>×</button>
        <div className="src-pop-art"><img src="/assets/sourcing-products-600.webp" alt="" width="600" height="300" decoding="async" /></div>
        <h2 id="src-pop-title">CHINA SOURCING IS HERE</h2>
        <p className="src-pop-lead">Looking for products to sell? Tell us what you want and we find it in China for you.</p>
        <ul className="src-pop-list">
          <li><span><b>Anything you want to sell.</b> We find the suppliers for you.</span></li>
          <li><span><b>Sample first.</b> Check it before you order in bulk.</span></li>
          <li><span><b>Buy from the source.</b> Compare factory options, not one listing.</span></li>
          <li><span><b>One team, China to your door.</b> Sourcing, quality check and shipping.</span></li>
        </ul>
        <Link className="btn btn-green" href="/sourcing#sourcing-quote" onClick={() => setOpen(false)}>
          GET A SOURCING QUOTE <span className="arr">→</span>
        </Link>
        <button className="src-pop-skip" type="button" onClick={() => setOpen(false)}>Maybe later</button>
      </section>
    </div>
  );
}
