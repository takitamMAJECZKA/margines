"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { LanguageCode } from "@/lib/languages";

/**
 * The browser's built-in speech synthesis is free, works offline once the
 * system voices are installed, and speaks with the accent of the locale we
 * tag the utterance with. The first locale is preferred, the rest are
 * fallbacks for devices that ship only one regional voice.
 */
const SPEECH_LOCALES: Record<LanguageCode, string[]> = {
  en: ["en-US", "en-GB"],
  es: ["es-ES", "es-MX"],
  de: ["de-DE", "de-AT"],
  fr: ["fr-FR", "fr-CA"],
  pl: ["pl-PL"],
};

const SPEECH_RATE = 0.95;

/**
 * Mobile browsers sometimes accept an utterance and then never start it (for
 * example when the selected voice is not actually installed). If no `start`
 * event arrives within this window we switch to the network voice instead of
 * leaving the button pulsing forever.
 */
const SPEECH_START_TIMEOUT_MS = 1500;

/**
 * Many Windows installs only ship voices for the system language (for example
 * Polish) and English. Speaking Spanish with that default voice gives the
 * words a Polish accent, so when no device voice matches the card language we
 * stream the phrase through our own TTS proxy. That endpoint keeps a native
 * accent available and hides the upstream provider from the browser.
 */
const ONLINE_TTS_PATH = "/api/tts";
const ONLINE_TTS_CHUNK_LENGTH = 180;

/**
 * A very short silent WAV. Playing it once inside a real tap unlocks the
 * reusable audio element on iOS. If the device voice then fails silently, the
 * network fallback can still start without another tap.
 */
const SILENT_AUDIO_SRC =
  "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YaAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA";

function normalizeLang(value: string): string {
  return value.replace(/_/g, "-").toLowerCase();
}

/** Removes typography that synthesizers tend to read out literally. */
function cleanText(text: string): string {
  return text
    .replace(/_{2,}/g, " ")
    .replace(/[„”«»]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function voiceScore(
  voice: SpeechSynthesisVoice,
  language: LanguageCode,
): number {
  const locales = SPEECH_LOCALES[language];
  const lang = normalizeLang(voice.lang);
  const preferredIndex = locales.indexOf(lang);

  let score: number;
  if (preferredIndex === 0) score = 12;
  else if (preferredIndex > 0) score = 10;
  else if (lang === language) score = 8;
  else if (lang.startsWith(`${language}-`)) score = 6;
  else return -1;

  // Many platforms ship both a robotic legacy voice and a better modern one.
  if (/natural|neural|premium|enhanced/i.test(voice.name)) score += 4;
  if (/google/i.test(voice.name)) score += 3;
  if (voice.localService) score += 2;
  if (voice.default) score += 1;

  return score;
}

export function pickVoice(
  voices: SpeechSynthesisVoice[],
  language: LanguageCode,
): SpeechSynthesisVoice | null {
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = 0;

  for (const voice of voices) {
    const score = voiceScore(voice, language);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }

  return best;
}

function onlineSpeechUrl(text: string, language: LanguageCode): string {
  const params = new URLSearchParams({ text, language });
  return `${ONLINE_TTS_PATH}?${params.toString()}`;
}

/** Splits the phrase into pieces the online TTS endpoint accepts. */
function chunkText(text: string, maxLength: number): string[] {
  const words = text.split(" ");
  const chunks: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + word.length + 1 <= maxLength) {
      current = `${current} ${word}`;
    } else {
      chunks.push(current);
      current = word;
    }

    // A single very long word still has to be cut somewhere.
    while (current.length > maxLength) {
      chunks.push(current.slice(0, maxLength));
      current = current.slice(maxLength);
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

export interface SpeechController {
  /** True once we know the browser exposes the Web Speech API. */
  supported: boolean;
  /** Key of the phrase that is currently being read, or null. */
  speakingKey: string | null;
  speak: (text: string, language: LanguageCode, key?: string) => void;
  stop: () => void;
}

function subscribeToSupport() {
  return () => {};
}

function getSupportSnapshot() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function getSupportServerSnapshot() {
  return false;
}

/**
 * Thin wrapper around `window.speechSynthesis` with a network voice fallback.
 *
 * Mobile is the tricky part:
 * - `getVoices()` is often empty on the first tap, especially on iOS Safari.
 * - iOS only allows `speechSynthesis.speak()` and `audio.play()` from inside
 *   the tap handler. Waiting for `voiceschanged` or a timeout makes the call
 *   silent, so we must decide immediately.
 * - A reused DOM audio element is unlocked by the first tap, which also lets
 *   subsequent chunks of a long sentence keep playing.
 */
export function useSpeech(): SpeechController {
  // Support is read from the browser instead of being stored in state, so the
  // server render and the hydrated client agree on what to show.
  const supported = useSyncExternalStore(
    subscribeToSupport,
    getSupportSnapshot,
    getSupportServerSnapshot,
  );
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // The device voice list can be empty at first and `voiceschanged` is not
  // reliable on iOS, so remember the last non-empty list we saw.
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  // Every new request bumps this token so late callbacks from a previous
  // utterance or audio stream cannot start playing again.
  const requestRef = useRef(0);

  const ensureAudio = useCallback((): HTMLAudioElement | null => {
    if (typeof document === "undefined") return null;
    if (audioRef.current) return audioRef.current;

    const audio = document.createElement("audio");
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.style.display = "none";
    document.body.appendChild(audio);
    audioRef.current = audio;
    return audio;
  }, []);

  const resetAudio = useCallback((audio: HTMLAudioElement) => {
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) resetAudio(audioRef.current);
  }, [resetAudio]);

  const audioPrimedRef = useRef(false);

  const primeAudio = useCallback(() => {
    if (audioPrimedRef.current) return;

    const audio = ensureAudio();
    if (!audio) return;

    audioPrimedRef.current = true;
    // Keep the element and its source; replacing `src` later is allowed once
    // WebKit has seen the element played from a user gesture.
    audio.onended = () => audio.pause();
    audio.onerror = () => {
      audioPrimedRef.current = false;
      audio.pause();
    };
    audio.src = SILENT_AUDIO_SRC;
    audio.load();

    void audio.play().catch(() => {
      audioPrimedRef.current = false;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    });
  }, [ensureAudio]);

  const stop = useCallback(() => {
    requestRef.current += 1;
    utteranceRef.current = null;
    stopAudio();

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    setSpeakingKey(null);
  }, [stopAudio]);

  // Warm the voice list as early as possible. By the time a session starts
  // the likely voices are already cached, even if this browser only fills the
  // list asynchronously.
  useEffect(() => {
    if (!supported) return;

    const synth = window.speechSynthesis;
    const updateVoices = () => {
      const voices = synth.getVoices();
      if (voices.length > 0) voicesRef.current = voices;
    };

    updateVoices();
    synth.addEventListener("voiceschanged", updateVoices);

    return () => synth.removeEventListener("voiceschanged", updateVoices);
  }, [supported]);

  useEffect(() => {
    if (!supported) return;

    return () => {
      requestRef.current += 1;
      utteranceRef.current = null;

      if (audioRef.current) {
        resetAudio(audioRef.current);
        audioRef.current.remove();
        audioRef.current = null;
      }
      audioPrimedRef.current = false;

      window.speechSynthesis.cancel();
    };
  }, [supported, resetAudio]);

  const speak = useCallback(
    (text: string, language: LanguageCode, key?: string) => {
      if (typeof window === "undefined") return;

      const phrase = cleanText(text);
      if (!phrase) return;

      const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
      const token = requestRef.current + 1;
      requestRef.current = token;
      utteranceRef.current = null;
      stopAudio();

      // Chrome on Android can drop the next utterance when `cancel()` is
      // called while nothing is speaking, so only cancel real work.
      if (synth && (synth.speaking || synth.pending)) synth.cancel();

      const nextKey = key ?? phrase;
      setSpeakingKey(nextKey);

      let started = false;
      let startTimer = 0;
      let triedOnline = false;
      let triedSystem = false;

      const clearStartTimer = () => {
        if (startTimer) {
          window.clearTimeout(startTimer);
          startTimer = 0;
        }
      };

      const finish = () => {
        if (requestRef.current !== token) return;
        clearStartTimer();
        utteranceRef.current = null;
        stopAudio();
        setSpeakingKey(null);
      };

      const speakOnline = () => {
        if (requestRef.current !== token) return;
        triedOnline = true;

        const chunks = chunkText(phrase, ONLINE_TTS_CHUNK_LENGTH);

        const play = (index: number) => {
          if (requestRef.current !== token) return;
          if (index >= chunks.length) {
            finish();
            return;
          }

          const audio = ensureAudio();
          if (!audio) {
            finish();
            return;
          }

          let failureHandled = false;
          const handleFailure = () => {
            if (failureHandled || requestRef.current !== token) return;
            failureHandled = true;

            // Last resort when the network voice is unavailable: let the
            // system default read it, even if the accent is not perfect.
            if (index === 0 && !triedSystem) {
              stopAudio();
              speakWithSystem(null);
              return;
            }

            finish();
          };

          audio.onended = () => {
            if (requestRef.current !== token) return;
            play(index + 1);
          };
          audio.onerror = handleFailure;

          audio.src = onlineSpeechUrl(chunks[index], language);
          audio.load();

          void audio.play().catch((error: unknown) => {
            if (requestRef.current !== token) return;
            console.warn("Online pronunciation could not be played", error);
            handleFailure();
          });
        };

        play(0);
      };

      const speakWithSystem = (voice: SpeechSynthesisVoice | null) => {
        if (requestRef.current !== token) return;
        if (!synth) {
          finish();
          return;
        }

        triedSystem = true;

        const utterance = new SpeechSynthesisUtterance(phrase);
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = SPEECH_LOCALES[language][0];
        }
        utterance.rate = SPEECH_RATE;
        utterance.pitch = 1;

        utterance.onstart = () => {
          started = true;
          clearStartTimer();
        };
        utterance.onend = () => {
          finish();
        };
        utterance.onerror = () => {
          finish();
        };

        utteranceRef.current = utterance;

        try {
          synth.speak(utterance);
        } catch (error) {
          console.warn("Device pronunciation failed", error);
          finish();
          return;
        }

        // Do not leave the button pulsing forever when a mobile browser
        // acknowledges the utterance but never starts it.
        startTimer = window.setTimeout(() => {
          startTimer = 0;
          if (requestRef.current !== token || started) return;

          // Detach the handlers first: cancelling can fire `end`/`error`
          // asynchronously and would otherwise stop the online fallback.
          utterance.onstart = null;
          utterance.onend = null;
          utterance.onerror = null;
          utteranceRef.current = null;
          synth.cancel();

          if (triedOnline || typeof navigator === "undefined" || !navigator.onLine) {
            finish();
            return;
          }

          speakOnline();
        }, SPEECH_START_TIMEOUT_MS);
      };

      const startWithVoices = (voices: SpeechSynthesisVoice[]) => {
        if (requestRef.current !== token) return;

        const voice = pickVoice(voices, language);
        if (voice) {
          // Unlock the reusable audio element now, inside the tap, so a silent
          // device voice can still fall back to the network voice.
          primeAudio();
          speakWithSystem(voice);
          return;
        }

        // No device voice speaks this language. Start the network audio now,
        // inside the tap handler: delaying it (to wait for `voiceschanged`)
        // makes iOS Safari block playback as an autoplay attempt.
        if (typeof navigator === "undefined" || navigator.onLine) {
          speakOnline();
        } else {
          speakWithSystem(null);
        }
      };

      if (!synth) {
        startWithVoices([]);
        return;
      }

      const voices = synth.getVoices();
      const available = voices.length > 0 ? voices : voicesRef.current;
      if (available.length > 0) {
        voicesRef.current = available;
      }

      startWithVoices(available);
    },
    [ensureAudio, primeAudio, stopAudio],
  );

  return { supported, speakingKey, speak, stop };
}
