import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cut! — edit video by talking like a director",
  description: "Voice-directed video editing, powered by VoiceOS.",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
