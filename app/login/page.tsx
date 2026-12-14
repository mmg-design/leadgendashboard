"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { ArrowRight, KeyRound, Loader2, Mail } from "lucide-react";

// The homepage, out of focus. This page is public, so it's a stand-in with the
// same layout and blank cards: no client names, logos or counts are loaded here.
function BlurredHomepage() {
  return (
    <div aria-hidden inert className="pointer-events-none absolute inset-0 select-none overflow-hidden">
      <div className="absolute inset-0 scale-105 blur-[18px]">
        <div className="absolute inset-x-0 top-0 h-[900px] bg-[radial-gradient(ellipse_60%_50%_at_20%_45%,rgba(74,162,192,0.16),transparent_70%),radial-gradient(ellipse_50%_45%_at_85%_15%,rgba(74,162,192,0.12),transparent_70%),linear-gradient(180deg,#F7FCFD_0%,#EEF7F9_60%,#F3FAFB_100%)]" />
        <div className="relative px-4 pt-5 md:px-8">
          <div className="mx-auto flex h-[68px] max-w-[1240px] items-center justify-between rounded-2xl border border-[#1D475E]/[0.08] bg-white px-5 shadow-[0_1px_4px_rgba(29,71,94,0.06),0_8px_24px_rgba(29,71,94,0.06)]">
            <div className="flex items-center gap-2.5">
              <Image src="/mmg-icon.png" alt="" width={32} height={32} className="rounded-lg" />
              <span className="h-4 w-28 rounded bg-[#131B30]/80" />
            </div>
            <div className="flex items-center gap-3"><span className="btn-mmg-blue h-11 w-32" /><span className="size-9 rounded-full bg-[#1D475E]" /></div>
          </div>
        </div>
        <div className="relative mx-auto max-w-[1240px] px-4 pt-16 md:px-8 md:pt-24">
          <div className="mx-auto mb-16 max-w-4xl text-center md:mb-24">
            <div className="mb-8 flex justify-center gap-3"><span className="h-9 w-32 rounded-lg bg-white shadow-sm" /><span className="h-9 w-48 rounded-lg bg-white shadow-sm" /></div>
            <div className="text-balance font-headline text-[clamp(2.75rem,6.5vw,5.25rem)] leading-[1.04] tracking-[-0.03em] text-[#1D475E]">
              Every number that grows your website, <span className="text-[#2B97B5]">in one view.</span>
            </div>
            <div className="mt-16 flex justify-center gap-3"><span className="btn-mmg-blue h-[52px] w-48" /><span className="btn-mmg-white h-[52px] w-52" /></div>
          </div>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {["#1D475E", "#4AA2C0", "#0F6E84"].map((color) => (
              <div key={color} className="overflow-hidden rounded-xl bg-white shadow-[0_2px_8px_rgba(29,71,94,0.06),0_8px_24px_rgba(29,71,94,0.08)]">
                <div className="aspect-[16/9] opacity-60" style={{ background: `linear-gradient(140deg, ${color}, #EAF5F7)` }} />
                <div className="space-y-3 p-6"><div className="h-6 w-40 rounded bg-[#1D475E]/70" /><div className="h-4 w-28 rounded bg-[#5F7A8A]/40" /></div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="absolute inset-0 bg-[#1D475E]/[0.12]" />
    </div>
  );
}

const field = "w-full rounded-xl border border-border bg-white px-4 py-3.5 text-[16px] text-[#131B30] outline-none placeholder:text-[#5F7A8A] focus:border-[#0CA4C3]/50 focus:ring-2 focus:ring-[#0CA4C3]/15";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Team members sign in with email; the shared workspace password still works until it is retired.
  const [mode, setMode] = useState<"member" | "shared">("member");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "member" ? { email, password } : { password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to sign in");
      const requested = new URLSearchParams(window.location.search).get("next");
      const fallback = mode === "member" && !data.isOwner ? "/work" : "/";
      const destination = requested?.startsWith("/") && !requested.startsWith("//") && requested !== "/" ? requested : fallback;
      router.replace(destination);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
    } finally {
      setLoading(false);
    }
  }

  const other = mode === "member" ? "Use the shared workspace password" : "Sign in with your email";

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#F3FAFB] px-4 py-10">
      <BlurredHomepage />
      <div className="relative w-full max-w-[400px] rounded-2xl bg-white p-8 shadow-[0_30px_80px_-12px_rgba(1,20,33,0.45)] anim-pop" style={{ transformOrigin: "center" }}>
        <h1 className="sr-only">Sign in to MMG Studio</h1>
        {/* No visible copy by design: switching how you sign in is an icon with a tooltip. */}
        <button
          type="button"
          onClick={() => { setMode(mode === "member" ? "shared" : "member"); setError(null); setPassword(""); }}
          title={other}
          aria-label={other}
          className="absolute right-3 top-3 rounded-full p-2 text-[#5F7A8A] transition-colors duration-200 hover:bg-[#F3FAFB] hover:text-[#1D475E]"
        >
          {mode === "member" ? <KeyRound size={16} /> : <Mail size={16} />}
        </button>
        <Image src="/mmg-icon.png" alt="MMG Studio" width={52} height={52} priority className="mx-auto mb-7 rounded-xl" />
        <form onSubmit={submit} className="space-y-3">
          {mode === "member" && (
            <input type="email" aria-label="Email" placeholder="Email" autoFocus autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className={field} />
          )}
          <input key={mode} type="password" aria-label="Password" placeholder="Password" autoFocus={mode === "shared"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className={field} />
          {error && <p role="alert" className="text-center text-[14px] text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={loading || !password || (mode === "member" && !email)}
            className="btn-mmg-blue flex w-full items-center justify-center gap-2 px-4 py-3.5 text-[16px] disabled:opacity-60"
          >
            Sign in {loading ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
          </button>
        </form>
      </div>
    </main>
  );
}
