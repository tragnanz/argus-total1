"use client";
// Foto scattate con l'app da campo (salvate sul server, lette con l'accesso dell'utente).
import { useEffect, useState } from "react";
import { API_BASE, getToken } from "@/lib/api";

function Thumb({ pid, uid, size }: { pid: number; uid: string; size: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let u: string | null = null, dead = false;
    fetch(`${API_BASE}/api/projects/${pid}/field/photos/${uid}`, { headers: { Authorization: `Bearer ${getToken() ?? ""}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { if (dead) return; u = URL.createObjectURL(b); setUrl(u); })
      .catch(() => !dead && setErr(true));
    return () => { dead = true; if (u) URL.revokeObjectURL(u); };
  }, [pid, uid]);
  if (err) return <span className="grid place-items-center rounded-md bg-panel text-[9px] text-sage-dark" style={{ width: size, height: size }}>—</span>;
  return (
    <a href={url ?? undefined} target="_blank" rel="noopener" className="block overflow-hidden rounded-md bg-panel" style={{ width: size, height: size }} data-field-photo>
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
    </a>
  );
}

export default function FieldPhotos({ pid, uids, size = 44 }: { pid: number; uids?: string[]; size?: number }) {
  if (!uids?.length) return null;
  return <div className="flex flex-wrap gap-1">{uids.map((u) => <Thumb key={u} pid={pid} uid={u} size={size} />)}</div>;
}
