import "./globals.css";
import Cursor from "@/components/Cursor/Cursor";

export const metadata = {
  metadataBase: new URL("https://omenwapta.com"),
  title: {
    default: "Omen Wapta",
    template: "%s — Omen Wapta",
  },
  description:
    "Omen Wapta is an electronic music label and multidisciplinary platform based in Delft, The Netherlands.",
  openGraph: {
    title: "Omen Wapta",
    description:
      "Electronic music label and multidisciplinary platform based in Delft, The Netherlands.",
    type: "website",
    locale: "en_US",
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {/* mirino a pallini, solo pointer fine: su touch non monta nulla */}
        <Cursor />
        {children}
      </body>
    </html>
  );
}
