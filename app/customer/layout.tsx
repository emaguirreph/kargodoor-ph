import type { Metadata } from "next";
import type { ReactNode } from "react";

// Customer accounts are private: keep every page here out of Google.
export const metadata: Metadata = { robots: { index: false, follow: true } };

export default function CustomerLayout({ children }: { children: ReactNode }) {
  return children;
}
