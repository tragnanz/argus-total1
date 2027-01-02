// Gli utenti di tutti i programmi (Origin, Total, Campo, Smart) si gestiscono solo dalla console unica.
export const CONSOLE_URL = (process.env.NEXT_PUBLIC_CONSOLE_URL || "https://utenti.onrender.com").replace(/\/$/, "");

export function openConsole() {
  window.open(CONSOLE_URL, "_blank", "noopener");
}
