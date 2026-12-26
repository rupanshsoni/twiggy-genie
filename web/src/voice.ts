import { useCallback, useRef, useState } from "react";

/** Speech in and out with the browser's own engines. No audio passes through our server. */
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export type VoiceLang = "en-IN" | "hi-IN";

export function useDictation(lang: VoiceLang, onInterim: (text: string) => void, onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<any>(null);

  const toggle = useCallback(() => {
    if (active.current) return active.current.stop();
    const recognition = new Recognition();
    active.current = recognition;
    recognition.lang = lang;
    recognition.interimResults = true;
    let final = "";
    recognition.onresult = (event: any) => {
      const text = Array.from(event.results as any[], (r) => r[0].transcript).join("");
      onInterim(text);
      if (event.results[event.results.length - 1].isFinal) final = text;
    };
    recognition.onerror = (event: any) => {
      if (event.error === "not-allowed") setError("Allow the microphone in your browser to talk to Genie.");
      else if (event.error !== "no-speech" && event.error !== "aborted") setError("Voice input is not working right now. You can type instead.");
    };
    recognition.onend = () => {
      active.current = null;
      setListening(false);
      if (final.trim()) onFinal(final.trim());
    };
    setError(null);
    setListening(true);
    speechSynthesis?.cancel();
    recognition.start();
  }, [lang, onInterim, onFinal]);

  return { supported: Boolean(Recognition), listening, error, toggle };
}

export function speak(text: string, lang: VoiceLang) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, "$1 rupees").replace(/×/g, "").replace(/\bORD-\w+/g, ""));
  utterance.lang = lang;
  utterance.voice = speechSynthesis.getVoices().find((v) => v.lang === lang) ?? null;
  speechSynthesis.speak(utterance);
}
