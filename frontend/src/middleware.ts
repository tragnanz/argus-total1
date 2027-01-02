// Indirizzo unico argus.nabugroup.it: la radice è la schermata iniziale con i programmi. Sui vecchi indirizzi non cambia nulla.
import { NextResponse, type NextRequest } from "next/server";
import { HUB_HOST } from "@/lib/apps";

export const config = { matcher: "/" };
export function middleware(req: NextRequest) {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim().split(":")[0];
  if (host !== HUB_HOST) return NextResponse.next();
  const u = req.nextUrl.clone();
  if (u.searchParams.has("project")) { u.pathname = "/total"; u.host = HUB_HOST; u.port = ""; u.protocol = "https"; return NextResponse.redirect(u); }   // notifiche e link a un progetto
  u.pathname = "/inizio"; return NextResponse.rewrite(u);
}
