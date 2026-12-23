import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import "@fontsource/poppins/latin-600.css";
import "@fontsource/poppins/latin-700.css";
import "@fontsource/poppins/latin-800.css";
import "@fontsource/poppins/latin-700-italic.css";
import "@fontsource/poppins/latin-800-italic.css";
import "@fontsource/poppins/latin-900-italic.css";
import "@fontsource/plus-jakarta-sans/latin-400.css";
import "@fontsource/plus-jakarta-sans/latin-500.css";
import "@fontsource/plus-jakarta-sans/latin-600.css";
import "@fontsource/plus-jakarta-sans/latin-700.css";
import "@fontsource/plus-jakarta-sans/latin-800.css";
import "./v5.css";
import "./v5-home.css";
import "./kardo.css";
import "./portal.css";
import { SourceCapture } from "@/components/source-capture";
import { pageMetadata, siteUrl } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMetadata(
    "KargoDoor PH | China to Philippines Shipping",
    "Simple, reliable, and affordable shipping from China to the Philippines. Ship by sea or air with KargoDoor PH's all-in shipping service.",
    "/",
  ),
  // Each page names its own address. Inherited from here, it told Google every page was the home page.
  alternates: undefined,

  metadataBase: new URL(siteUrl),

  icons: {
    icon: [
      { url: "/kargodoor-app-icon-v2.png", type: "image/png", sizes: "512x512" },
    ],
    apple: "/kargodoor-app-icon-v2.png",
  },

  robots: {
    index: true,
    follow: true,
  },

};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: "KargoDoor PH",
      url: siteUrl,
      logo: `${siteUrl}/assets/kargodoor-logo-tagline-approved.png`,
      email: "support@kargodoorph.com",
      telephone: "+639199323077",
      areaServed: "PH",
      sameAs: [
        "https://www.facebook.com/KargoDoorPH",
        "https://www.instagram.com/kargodoorph/",
        "https://www.tiktok.com/@kargodoor.ph",
      ],
    },
    {
      "@type": "WebSite",
      name: "KargoDoor PH",
      url: siteUrl,
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        {/* Remembers a tap on the chat button made before the page finishes loading; the assistant opens as soon as it is ready. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "try{if(sessionStorage.getItem('kd-chat-tease-closed')==='1')document.documentElement.classList.add('kc-tease-off')}catch(e){}document.addEventListener('click',function(e){if(window.__kcReady)return;if(e.target&&e.target.closest&&e.target.closest('.kc-tease span,.kd-x')){document.documentElement.classList.add('kc-tease-off');try{sessionStorage.setItem('kd-chat-tease-closed','1')}catch(x){}return;}var b=e.target&&e.target.closest&&e.target.closest('.kc-fab,.kc-tease,.kd-bub,.kd-mini');if(b){window.__kcOpen=1;b.classList.add('kc-wait');}},true);",
          }}
        />
        {children}

        <SourceCapture />

        <Script
          src="https://www.googletagmanager.com/gtag/js?id=G-N0SJG6R2VH"
          strategy="afterInteractive"
        />

        {/* This counts every page once. Google also counts taps between pages by itself (history events are on for this property), so nothing else may send page views. */}
        <Script id="google-analytics" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', 'G-N0SJG6R2VH');`}
        </Script>

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(structuredData),
          }}
        />
      </body>
    </html>
  );
}
