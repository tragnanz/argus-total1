import type { AppKey } from "@/lib/apps";
import { APPS } from "@/lib/apps";

const P: Record<AppKey, React.ReactNode> = {
  origin: <><path d="M3 17.5l5-2.5 5 2.5 1-.5M3 17.5V7.5L8 5l5 2.5L18 5v4" /><circle cx="17" cy="15" r="3.6" /><path d="M19.7 17.7 22 20" /></>,
  total: <><circle cx="12" cy="12" r="9" /><path d="M12 12 18.3 5.7" /><circle cx="12" cy="12" r="2" fill="currentColor" /><path d="M12 7.2a4.8 4.8 0 1 0 4.8 4.8" strokeDasharray="1.5 2.6" /></>,
  smart: <path d="M4 20v-6M9.3 20v-8.5M14.6 20v-5M20 20V9.5M3.5 9.5 8.8 5 14 9l6.5-5.5M16.2 3.3h4.4v4.4" />,
  campo: <><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M12 7.5a2.6 2.6 0 0 1 2.6 2.6c0 2-2.6 4.6-2.6 4.6s-2.6-2.6-2.6-4.6A2.6 2.6 0 0 1 12 7.5z" /></>,
};
export default function AppIcon({ k, size = 40, className = "" }: { k: AppKey; size?: number; className?: string }) {
  return (
    <span className={"grid shrink-0 place-items-center text-white " + className} style={{ width: size, height: size, borderRadius: size * 0.29, background: APPS[k].color }}>
      <svg width={size * 0.54} height={size * 0.54} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{P[k]}</svg>
    </span>);
}
