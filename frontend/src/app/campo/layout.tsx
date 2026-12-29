import type { Metadata, Viewport } from "next";

// App da campo installabile (iPhone e Android): manifest, icona e barra di stato proprie.
export const metadata: Metadata = {
  title: "Argus Campo",
  description: "Rilievi in campo per i progetti Argus Total, anche senza rete.",
  manifest: "/campo.webmanifest",
  appleWebApp: { capable: true, title: "Argus Campo", statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/campo-192.png", type: "image/png" }], apple: "/campo-apple.png" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#123524",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function CampoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
