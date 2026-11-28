import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, DM_Sans, JetBrains_Mono } from "next/font/google";
import "./styles/base.css";
import "./styles/landing.css";
import "./styles/studio.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "700", "800"], variable: "--font-bricolage", display: "swap" });
const body = DM_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-dmsans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["500", "700"], variable: "--font-jbmono", display: "swap" });

export const metadata: Metadata = {
  title: "Cut! — Yell “Cut!” and it’s cut",
  description:
    "The video editor you direct out loud. Press play, say “cut,” “zoom here,” “kill the dead air” — and watch your edit happen as it plays. Built on VoiceOS.",
  icons: { icon: "/icon.svg" },
  openGraph: {
    title: "Cut! — edit video by talking like a director",
    description: "Press play. Say “Cut.” It’s cut. Voice-directed video editing for creators, built on VoiceOS.",
  },
};

export const viewport: Viewport = { themeColor: "#FFD400" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
