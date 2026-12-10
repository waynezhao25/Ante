import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ante",
  description:
    "Track habit pacts, submit proof, and review submissions.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
