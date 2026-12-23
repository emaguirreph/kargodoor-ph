import type { MetadataRoute } from "next";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { AdminEnv } from "@/lib/admin/security";
import { insights } from "@/lib/insights";
import { publishedInsights } from "@/lib/published-insights";
import { siteUrl } from "@/lib/seo";

// Read on every request, so a post published in admin shows up without a new deploy.
export const dynamic = "force-dynamic";

// No made-up "last changed" dates: Google ignores them once they are wrong. Only posts have a real date.
const pages = [
  "/", "/shipping-from-china-to-philippines", "/small-package-shipping-china-to-philippines", "/rates-calculator", "/services", "/sourcing", "/landed-cost-guide", "/how-it-works",
  "/faq", "/insights", "/contact-us", "/track", "/privacy-policy", "/terms", "/data-deletion",
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let managed: { slug: string; publishedAt: string }[] = [];
  try {
    managed = await publishedInsights(((await getCloudflareContext()).env as unknown as AdminEnv).ADMIN_DB);
  } catch (error) { console.error("Sitemap: admin posts not read", error instanceof Error ? error.message : error); }
  const builtIn = new Set(insights.map((post) => post.slug));
  return [
    ...pages.map((path) => ({ url: `${siteUrl}${path === "/" ? "/" : path}` })),
    ...[...insights.map((post) => ({ slug: post.slug, date: post.updatedAt ?? post.publishedAt })),
      ...managed.filter((post) => !builtIn.has(post.slug)).map((post) => ({ slug: post.slug, date: post.publishedAt }))]
      .map((post) => ({ url: `${siteUrl}/insights/${post.slug}`, lastModified: post.date.slice(0, 10) })),
  ];
}
