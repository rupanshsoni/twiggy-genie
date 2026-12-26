import { useState } from "react";
import { type Meta, api } from "./api";
import type { Session } from "./App";
import { ProfileFields, draftBody, draftFrom, limitText, rulesText } from "./parts";
import { Table, Thali } from "./Plate";

type Mode = "guest" | "signup" | "login";
const SAMPLE = [{ id: "a", name: "Mysore Masala Dosa", quantity: 1 }, { id: "b", name: "Gulab Jamun", quantity: 1 }, { id: "c", name: "Kadai Paneer", quantity: 1 }, { id: "d", name: "Lemon Rice", quantity: 1 }];
const TEXT: Record<Mode, { title: string; button: string }> = {
  guest: { title: "Say what you want to eat. Genie finds it, checks it and asks before ordering.", button: "Start ordering" },
  signup: { title: "Keep your rules and your past orders", button: "Create account" },
  login: { title: "Welcome back", button: "Log in" },
};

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
  const go = (next: Mode) => () => { setMode(next); setError(null); };
  const field = (key: keyof typeof account, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="line"><span className="lab">{label}</span><input className="field" required value={account[key]} onChange={(e) => setAccount({ ...account, [key]: e.target.value })} {...props} /></label>
  );

  return (
    <Table
      phase="welcome"
      header={(
        <nav className="acts">
          {mode !== "guest" && <button className="link" onClick={go("guest")}>Try it now</button>}
          {mode !== "signup" && <button className="link" onClick={go("signup")}>Sign up</button>}
          {mode !== "login" && <button className="link" onClick={go("login")}>Log in</button>}
        </nav>
      )}
      plate={<Thali servings={SAMPLE} rules={mode === "login" ? "Your rules, every time" : rulesText(draft.diet, draft.allergens)} limit={mode === "login" ? "asks first" : limitText(draft.budget)} />}
      footer={<p className="fine">This is a demo: no real food and no payment.</p>}
    >
      <form className="welcome" onSubmit={submit}>
        <h2>{TEXT[mode].title}</h2>
        {mode === "signup" && field("name", "Name", { autoComplete: "name", maxLength: 60 })}
        {mode !== "guest" && field("email", "Email", { type: "email", autoComplete: "email" })}
        {mode !== "guest" && field("password", "Password", { type: "password", autoComplete: mode === "signup" ? "new-password" : "current-password", minLength: mode === "signup" ? 8 : undefined })}
        {mode !== "login" && <ProfileFields meta={meta} value={draft} onChange={setDraft} withAddress={mode === "signup"} />}
        {error && <p className="problem" role="alert">{error}</p>}
        <div className="gobar"><button className="yes go" disabled={busy}>{busy ? "One moment…" : TEXT[mode].button}</button></div>
      </form>
    </Table>
  );
}
