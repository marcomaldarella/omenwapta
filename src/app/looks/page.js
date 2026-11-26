import { redirect } from "next/navigation";

// Il lab /looks e' stato RITIRATO (25.11): la deriva dei look, il monolite
// e la camera vivono nella HOME (useLookDrift + Home.jsx). Tenere due engine
// identici accesi era CPU bruciata e codice doppio da tarare.
export default function LooksPage() {
  redirect("/");
}
