"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

/** One slim line about China Sourcing on Home and Services. It sits in the page and never covers it. */
export function SourcingBanner() {
  const pathname = usePathname();
  const [closed, setClosed] = useState(false);
  if (closed || (pathname !== "/" && pathname !== "/services")) return null;
  return (
    <aside className="src-bar" aria-label="China Sourcing">
      <Link href="/sourcing"><b>NEW</b><span>Need products to sell? We find them in China for you.</span> <span className="arr">→</span></Link>
      <button type="button" aria-label="Close" onClick={() => setClosed(true)}>×</button>
    </aside>
  );
}
