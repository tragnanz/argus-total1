import type { Metadata } from "next";
import Clients from "@/components/Clients";
export const metadata: Metadata = { title: "Argus · Clienti e progetti" };
export default function Page() { return <Clients />; }
