// P.AI's voice: a natural Azure neural voice (woman or man) when a key is set up in
// Settings, else the offline Windows voice of the same gender.

import { api } from "../bridge/api";

export type PaiVoice = "woman" | "man";

const VOICE_KEY = "ps.pai.voiceName";
const NATURAL: Record<PaiVoice, string> = {
  woman: "en-US-AvaMultilingualNeural",
  man: "en-US-AndrewMultilingualNeural",
};
// Offline fallbacks among the voices Windows ships.
const SYSTEM_MATCH: Record<PaiVoice, RegExp> = {
  woman: /aria|jenny|zira|hazel|susan|eva|ava|emma|female/i,
  man: /guy|david|mark|george|andrew|brian|male/i,
};

export function getPaiVoice(): PaiVoice {
  return localStorage.getItem(VOICE_KEY) === "man" ? "man" : "woman";
}

export function setPaiVoice(voice: PaiVoice): void {
  localStorage.setItem(VOICE_KEY, voice);
}

/** Markdown and links out, so the reply reads naturally aloud. */
export const plainSpeech = (text: string) =>
  text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]/g, "").replace(/\s+/g, " ").trim();

let current: HTMLAudioElement | null = null;

/** Stops whatever P.AI is saying. */
export function stopSpeaking(): void {
  current?.pause();
  current = null;
  window.speechSynthesis?.cancel();
}

/**
 * Speaks `text`. `onWord` receives the part spoken so far (Siri-style captions);
 * `onEnd` runs once when speech ends or fails.
 */
export async function speak(text: string, onWord: (spoken: string) => void, onEnd: () => void): Promise<void> {
  const words = plainSpeech(text).slice(0, 1200);
  stopSpeaking();
  if (!words) return onEnd();
  const voice = getPaiVoice();
  try {
    const audio = new Audio("data:audio/mpeg;base64," + (await api.ttsSpeak(words, NATURAL[voice])));
    current = audio;
    // Azure's REST voice has no word timings: captions follow playback progress.
    audio.ontimeupdate = () => {
      if (!audio.duration) return;
      const upTo = Math.ceil(words.length * Math.min(1, audio.currentTime / audio.duration));
      const end = words.indexOf(" ", upTo);
      onWord(words.slice(0, end < 0 ? undefined : end));
    };
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      if (current === audio) current = null;
      onWord(words);
      onEnd();
    };
    audio.onended = finish;
    audio.onerror = finish;
    audio.onpause = () => current !== audio && finish();
    await audio.play();
    return;
  } catch {
    // No key, offline or refused: the system voice below.
  }
  const synth = window.speechSynthesis;
  if (!synth) return onEnd();
  const utterance = new SpeechSynthesisUtterance(words);
  const lang = navigator.language || "en-US";
  const voices = synth.getVoices().filter((v) => v.lang.startsWith(lang.slice(0, 2)));
  utterance.voice =
    voices.find((v) => SYSTEM_MATCH[voice].test(v.name) && /natural|online/i.test(v.name)) ??
    voices.find((v) => SYSTEM_MATCH[voice].test(v.name)) ??
    voices[0] ??
    null;
  utterance.onboundary = (event) => {
    const end = words.indexOf(" ", event.charIndex + 1);
    onWord(words.slice(0, end < 0 ? undefined : end));
  };
  utterance.onend = () => {
    onWord(words);
    onEnd();
  };
  utterance.onerror = utterance.onend;
  synth.speak(utterance);
}
