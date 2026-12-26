import { useState } from "react";
import { type Meta, api } from "./api";
import { Logo, type Session } from "./App";
import { ProfileFields, draftBody, draftFrom } from "./parts";

type Mode = "guest" | "signup" | "login";

export function Welcome({ meta, onSession }: { meta: Meta; onSession: (s: Session) => void }) {
  const [mode, setMode] = useState<Mode>("guest");
  const [draft, setDraft] = useState(() => draftFrom(meta));
  const [account, setAccount] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = mode === "guest" ? draftBody(draft) : mode === "signup" ? { ...account, profile: draftBody(draft) } : { email: account.email, password: account.password };
    try {
      onSession(await api<Session>("POST", `/auth/${mode}`, body));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const field = (key: keyof typeof account, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="field">{label}<input required value={account[key]} onChange={(e) => setAccount({ ...account, [key]: e.target.value })} {...props} /></label>
  );

  return (
    <main className="welcome">
      <section className="pitch">
        <Logo />
        <h1>Say what you feel like. Genie orders it right.</h1>
        <div className="sample" aria-label="Example conversation">
          <p className="bubble">Kuch teekha, 300 ke andar, no peanuts</p>
          <p className="reply">Mysore Masala Dosa from Sweet Corner 85: ₹272, about 23 min. Shall I order it?</p>
          <p className="bubble">Haan, kar do</p>
        </div>
        <p>Your diet, allergies and budget are checked on every dish. Nothing is ordered until you say yes.</p>
      </section>
      <form className="join" onSubmit={submit}>
        <div className="tabs" role="tablist">
          {([["guest", "Try it now"], ["signup", "Sign up"], ["login", "Log in"]] as Array<[Mode, string]>).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={mode === key} onClick={() => { setMode(key); setError(null); }}>{label}</button>
          ))}
        </div>
        {mode === "signup" && field("name", "Name", { autoComplete: "name", maxLength: 60 })}
        {mode !== "guest" && field("email", "Email", { type: "email", autoComplete: "email" })}
        {mode !== "guest" && field("password", "Password", { type: "password", autoComplete: mode === "signup" ? "new-password" : "current-password", minLength: mode === "signup" ? 8 : undefined })}
        {mode !== "login" && <ProfileFields meta={meta} value={draft} onChange={setDraft} />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{{ guest: "Start ordering", signup: "Create account", login: "Log in" }[mode]}</button>
        {mode === "guest" && <p className="muted">No account needed. This is a demo: no real food, no payment.</p>}
      </form>
    </main>
  );
}
