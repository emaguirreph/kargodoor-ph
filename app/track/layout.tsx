import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

// The page itself runs in the browser, so its Google title and address are set here.
export const metadata = pageMetadata(
  "Track Your Shipment from China | KargoDoor PH",
  "Track your KargoDoor PH shipment from China to the Philippines. Enter your tracking number to see the latest status of your sea or air cargo.",
  "/track",
);

export default function TrackLayout({ children }: { children: ReactNode }) {
  return children;
}
