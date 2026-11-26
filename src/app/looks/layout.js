// lab dei look: fuori dalla sitemap e dagli indici, è uno strumento di lavoro
export const metadata = {
  title: "Looks — Omen Wapta",
  robots: { index: false, follow: false },
};

export default function LooksLayout({ children }) {
  return children;
}
