import type { ReactNode } from "react";
import { PageHero, SiteShell } from "@/components/v5/chrome";

/** Shared layout for Privacy Policy, Terms and Data Deletion (added 2026-12-05 for Meta App Review). */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <SiteShell>
      <PageHero>
        <h1>{title}</h1>
        <p className="lead">Last updated {updated}</p>
      </PageHero>
      <section className="band" style={{ paddingTop: 30 }}>
        <div className="wrap legal-body" style={{ maxWidth: 860, lineHeight: 1.7 }}>
          {children}
        </div>
      </section>
    </SiteShell>
  );
}

export const LEGAL_UPDATED = "December 5, 2026";
export const SUPPORT_EMAIL = "support@kargodoorph.com";
