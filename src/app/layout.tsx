import type { Metadata } from "next";
import "./style.css";
export const metadata: Metadata = {
  metadataBase: new URL("https://mcstructurestudio.vercel.app"),
  title: "Structure Studio for Minecraft Bedrock",
  icons: { icon: "/studio-emblem.svg", shortcut: "/studio-favicon.ico", apple: "/studio-apple.png" },
  alternates: { canonical: "/" },
  description: "Unofficial tool for exploring Minecraft Bedrock worlds, previewing structures in 3D, and exporting saved builds locally.",
  openGraph: { type: "website", siteName: "Structure Studio for Minecraft Bedrock", url: "/", title: "Structure Studio for Minecraft Bedrock", description: "Unofficial tool for exploring Minecraft Bedrock worlds, previewing structures in 3D, and exporting saved builds locally.", images: [{ url: "/social-preview.jpg", width: 1200, height: 630, alt: "Structure Studio branded preview" }] },
  twitter: { card: "summary_large_image", title: "Structure Studio for Minecraft Bedrock", description: "Unofficial tool for exploring Minecraft Bedrock worlds, previewing structures in 3D, and exporting saved builds locally.", images: [{ url: "/social-preview.jpg", alt: "Structure Studio branded preview" }] }
};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="en"><body>{children}</body></html>}
