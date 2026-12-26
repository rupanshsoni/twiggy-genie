import { type RefObject, useCallback, useState } from "react";
import type { Genie } from "./genie";
import { Icon } from "./parts";
import { type VoiceLang, useDictation } from "./voice";

export function Composer({ genie, input }: { genie: Genie; input: RefObject<HTMLInputElement | null> }) {
  const { send, busy, lang } = genie;
  const [draft, setDraft] = useState("");
  const onSpoken = useCallback((text: string) => { setDraft(""); void send(text, { spoken: true }); }, [send]);
  const voice = useDictation(lang, setDraft, onSpoken);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !draft.trim()) return;
    void send(draft);
    setDraft("");
  };
  return (
    <form className="box" onSubmit={submit} autoComplete="off">
      {voice.error && <p className="hint" role="alert">{voice.error}</p>}
      <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} enterKeyHint="send" aria-label="Message to Genie" placeholder={voice.listening ? "Listening…" : "What would you like?"} />
      {voice.supported && <button type="button" className="speak" aria-pressed={voice.listening} onClick={voice.toggle} disabled={busy}><Icon name="mic" /><span>{voice.listening ? "Stop" : "Speak"}</span></button>}
      <button className="send" disabled={busy}><Icon name="send" /><span>Send</span></button>
    </form>
  );
}

export function VoiceSettings({ genie }: { genie: Genie }) {
  const { aloud, setAloud, lang, setLang } = genie;
  return (
    <details className="voice">
      <summary><Icon name="sound" /><span>Voice</span></summary>
      <div className="menu">
        <label><input type="checkbox" checked={aloud} onChange={(e) => { setAloud(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel(); }} />Read replies aloud</label>
        <label><span className="lab">I speak</span><select value={lang} onChange={(e) => setLang(e.target.value as VoiceLang)}><option value="en-IN">English or Hinglish</option><option value="hi-IN">हिन्दी</option></select></label>
      </div>
    </details>
  );
}
