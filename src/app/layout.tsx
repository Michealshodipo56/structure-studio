import type { Metadata } from "next";
import "./style.css";
export const metadata: Metadata = {
  metadataBase: new URL("https://mcstructurestudio.vercel.app"),
  title: "Minecraft Structure Studio",
  icons: { icon: "/studio-emblem.svg", shortcut: "/studio-favicon.ico", apple: "/studio-apple.png" },
  alternates: { canonical: "/" },
  description: "Explore Minecraft Bedrock worlds, inspect and preview structures in 3D, and export selections locally.",
  openGraph: { type: "website", siteName: "Minecraft Structure Studio", url: "/", title: "Minecraft Structure Studio", description: "Explore Minecraft Bedrock worlds, inspect and preview structures in 3D, and export selections locally.", images: [{ url: "/social-preview.jpg", width: 1200, height: 630, alt: "Structure Studio branded preview" }] },
  twitter: { card: "summary_large_image", title: "Minecraft Structure Studio", description: "Explore Minecraft Bedrock worlds, inspect and preview structures in 3D, and export selections locally.", images: [{ url: "/social-preview.jpg", alt: "Structure Studio branded preview" }] }
};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="en"><body>{children}</body></html>}
