import type { ReactNode } from "react";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata(
  "China to Philippines Shipping Cost Calculator & Rates | KargoDoor PH",
  "Enter your cargo size and weight to estimate sea or air shipping cost from China to the Philippines. Rates include freight, customs clearance, duties and taxes.",
  "/rates-calculator",
);

export default function RatesCalculatorLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
