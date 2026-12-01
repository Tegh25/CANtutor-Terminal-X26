import type { Metadata, Viewport } from "next";
// Self-hosted (no Google Fonts fetch at start-up): Archivo with its weight and width axes.
import "@fontsource-variable/archivo/wdth.css";
import "./styles/base.css";
import "./styles/landing.css";
import "./styles/studio.css";

export const metadata: Metadata = {
  title: "Cut! — stop editing, start directing",
  description:
    "A free video editor you talk to. Say what you want: Cut! removes pauses and filler words, adds captions and exports a checked MP4, on your own computer.",
  icons: { icon: "/icon.svg" },
  openGraph: {
    title: "Cut! — stop editing, start directing",
    description: "A free, voice-first video editor that runs on your computer.",
  },
};

export const viewport: Viewport = { themeColor: "#0f1b1e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
