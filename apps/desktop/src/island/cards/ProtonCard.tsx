import { pluginContextForPai } from "../../lib/plugins";
import { localIso } from "./CalendarCard";
import { listEvents } from "../../lib/calendarStore";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { api } from "../../bridge/api";
import { buildAgentRunRequest, createAgentRunId } from "../../app/agentRun";
import { describePai, parsePai, runPaiActions, type PaiAction } from "../../app/paiActions";
import { plainSpeech, speak, stopSpeaking } from "../../lib/paiVoice";
import { listNotes } from "../../lib/notesStore";
import { currentAssistantName } from "../islandDims";

/**
 * P.AI: the voice assistant that runs the app. It listens as soon as the card opens, sends
 * what it heard to the agent (Pi), speaks the reply and runs the app actions in it. The wave
 * is the Siri Wave shader from 21st.dev (@40973894/siri-wave, "wave" variant), driven by the
 * microphone while listening and by a synthetic pulse while speaking.
 */

const VERTEX = "attribute vec2 aPos; void main(){ gl_Position=vec4(aPos,0.0,1.0); }";
const FRAGMENT = `precision highp float;
uniform vec2 iResolution; uniform float iTime; uniform vec3 uBands; uniform float uLevel;
const float PI = 3.14159265359;
const float AMPLITUDE   = 0.32;
const float FREQ        = 1.1;
const float ABER_FREQ   = 1.0;
const float SPEED       = 2.4;
const float WAVE_SCALE  = 0.6;
const float ABERRATION  = 2.6;
const float THICKNESS   = 3.0;
const float INTENSITY   = 2.;
const float FALLOFF     = 1.7;
const float EDGE_MASK   = 0.4;
const float EDGE_INSET  = 0.0;
const float BAND_FILL   = 30000.0;
const float BAND_THICK  = 0.08;
const float SOFTNESS    = 2.5;
const float LOW_AMP     = 6.0;
const float LOW_INT     = 1.5;
const float MID_ABER    = 0.8;
const float MID_ABAMP   = 0.05;
const float MID_BAND    = 20.0;
const float MID_SOFT    = 0.4;
const float HIGH_ABER   = 0.5;
const float HIGH_ABAMP  = 0.06;
const float RESOLVED    = 1.0;
const float UNRES_SCALE = 0.14;

vec3 spectral4(int s){
    float x = float(s);
    return clamp(vec3(abs(x-3.0)-1.0, 2.0-abs(x-2.0), 2.0-abs(x-4.0)), 0.0, 1.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord){
    vec2 R = iResolution.xy;
    float aspect = R.x / R.y;
    vec2 p = (fragCoord + 0.5) * 2.0 / R - 1.0;
    p.x *= aspect;
    float yScreen = p.y;
    p /= max(WAVE_SCALE, 0.1);

    float t   = iTime;
    // Voice bands from the microphone (0..1); uLevel scales the whole curve so silence is a calm line.
    float low  = uBands.x;
    float mid  = uBands.y;
    float high = uBands.z;

    float res   = clamp(RESOLVED, 0.0, 1.0);
    float drift = mod(t, 20.0*PI) * SPEED;

    float xN  = p.x / max(aspect, 1.0);
    float env = cos(PI*0.5 * min(abs(0.9*xN), 1.0));
    env *= env;

    float A1    = (0.04 + (AMPLITUDE - 0.04 + 0.01*low*LOW_AMP) * uLevel);
    float A2    = A1 + mid*MID_ABAMP + high*HIGH_ABAMP;
    float AB    = (ABERRATION + mid*MID_ABER + high*HIGH_ABER)*res;
    float th    = mix(0.1, 0.01*THICKNESS, res);
    float inten = mix(0.1, 0.01*(INTENSITY + low*LOW_INT), res);
    float soft  = 0.01*res*max(0.0, SOFTNESS + mid*MID_SOFT);

    float dUnres = max(length(p) - mix(0.14, UNRES_SCALE, res), 0.0);
    float yMain = A1 * env * res * sin(p.x*FREQ + drift);

    float bandFillTh = max(BAND_THICK, 1e-4);
    float bandAmt    = 1e-4 * BAND_FILL * inten;
    vec3 num = vec3(0.0), den = vec3(0.0);
    for(int s = 0; s < 4; s++){
        vec3 hue = mix(vec3(1.0), spectral4(s), res);
        den += hue;
        float ab = mix(-AB, AB, float(s)/3.0);
        float yL = A2 * env * res * sin(p.x*ABER_FREQ + drift + ab);
        float d   = mix(dUnres, abs(p.y - yL), res);
        float lor = mix(1.0/(1.0 + (0.02*d)*(0.02*d)), 1.0, res);
        float line = inten / (sqrt(d*d + soft*soft) + th);
        float lo = min(yMain, yL), hi = max(yMain, yL);
        float dBand = max(0.0, max(p.y - hi, lo - p.y));
        float band  = bandAmt / (dBand + bandFillTh);
        num += hue * lor * (line + band);
    }
    vec3 col = num / den;

    float dM    = mix(dUnres, abs(p.y - yMain), res);
    float lorM  = mix(1.0/(1.0 + (0.02*dM)*(0.02*dM)), 1.0, res);
    float boost = (1.0 - res) * (14.0*low + 4.0);
    col += 0.5 * inten * (lorM + boost) / (sqrt(dM*dM + soft*soft) + th);

    col = pow(max(col, 0.0), vec3(1.5));
    float emT = clamp((abs(yScreen) - 1.0 + EDGE_INSET) / (-max(EDGE_MASK, 1e-4)), 0.0, 1.0);
    float em  = emT*emT*(3.0 - 2.0*emT);
    float gauss = exp(-pow(xN*FALLOFF, 2.0));
    col *= mix(1.0, em*gauss, res);
    col *= res;
    col = clamp(col, 0.0, 1.0);
    fragColor = vec4(col, max(col.r, max(col.g, col.b)));
}
void main(){ mainImage(gl_FragColor, gl_FragCoord.xy); }`;

type Bands = [number, number, number];

/** Microphone -> smoothed low/mid/high energy (0..1) while `active`. */
function useVoiceBands(active: boolean) {
  const bands = useRef<Bands>([0, 0, 0]);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (!active) return;
    let stop = () => {};
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const audio = new AudioContext();
        const analyser = audio.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.75;
        audio.createMediaStreamSource(stream).connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);
        // ~94 Hz per bin at 48 kHz: voice fundamentals, formants, sibilance.
        const ranges: [number, number][] = [
          [1, 4],
          [4, 24],
          [24, 80],
        ];
        let frame = 0;
        const tick = () => {
          analyser.getByteFrequencyData(bins);
          ranges.forEach(([from, to], i) => {
            let sum = 0;
            for (let b = from; b < to; b++) sum += bins[b];
            bands.current[i] = Math.min(1, sum / (to - from) / 160);
          });
          frame = requestAnimationFrame(tick);
        };
        tick();
        setDenied(false);
        stop = () => {
          cancelAnimationFrame(frame);
          stream.getTracks().forEach((track) => track.stop());
          void audio.close();
          bands.current = [0, 0, 0];
        };
      })
      .catch(() => setDenied(true));
    return () => {
      cancelled = true;
      stop();
    };
  }, [active]);
  return { bands, denied };
}

type WaveMode = "listen" | "think" | "speak" | "idle";

function SiriWave({
  bands,
  mode,
  onClick,
  className = "block w-full",
  canvasClassName = "h-20 w-full",
}: {
  bands: RefObject<Bands>;
  mode: WaveMode;
  onClick: () => void;
  className?: string;
  canvasClassName?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext("webgl", { premultipliedAlpha: true, alpha: true });
    if (!canvas || !gl) return;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(program, "iResolution");
    const uTime = gl.getUniformLocation(program, "iTime");
    const uBands = gl.getUniformLocation(program, "uBands");
    const uLevel = gl.getUniformLocation(program, "uLevel");
    const shown: Bands = [0, 0, 0];
    let level = 0;
    const started = performance.now();
    let frame = 0;
    const draw = () => {
      // Lag: the glow is soft, so 1 CSS pixel per pixel looks the same at a quarter of the work.
      const ratio = 1;
      const w = Math.round(canvas.clientWidth * ratio);
      const h = Math.round(canvas.clientHeight * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      // Ease toward the live bands so the curve swells and settles instead of jittering.
      const t = (performance.now() - started) / 1000;
      // Speech synthesis exposes no audio, so a speaking voice is drawn as a lively pulse.
      const live: Bands =
        modeRef.current === "speak"
          ? [0.45 + 0.4 * Math.abs(Math.sin(t * 6.3)), 0.35 + 0.3 * Math.abs(Math.sin(t * 9.1 + 1)), 0.25 * Math.abs(Math.sin(t * 4.7 + 2))]
          : modeRef.current === "think"
            ? [0.15, 0.5 + 0.3 * Math.sin(t * 3), 0.4]
            : (bands.current ?? [0, 0, 0]);
      for (let i = 0; i < 3; i++) shown[i] += (live[i] - shown[i]) * 0.25;
      const loud = Math.max(...shown);
      level += ((modeRef.current === "idle" ? 0.12 : 0.25 + loud * 1.1) - level) * 0.12;
      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, (performance.now() - started) / 1000);
      gl.uniform3f(uBands, shown[0], shown[1], shown[2]);
      gl.uniform1f(uLevel, level);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [bands]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={"Talk to " + currentAssistantName()}
      className={className + " cursor-pointer rounded-[16px] outline-none focus-visible:ring-2 focus-visible:ring-hi"}
    >
      <canvas ref={canvasRef} aria-hidden="true" className={"pai-wave " + canvasClassName} />
    </button>
  );
}

type Phase = "listening" | "thinking" | "speaking" | "idle";

interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const VOICE_KEY = "ps.pai.voice";
/** Silence in the voice pill puts the assistant back to sleep after this long. */
const IDLE_DISMISS_MS = 8_000;

/**
 * The conversation outlives the card: a spoken search swaps the island to its search
 * card, and Escape brings the assistant back on the same thread. Hiding the island ends it.
 */
let sessionThread: string | null = null;
export function endPaiSession(): void {
  sessionThread = null;
}
/** P.AI is a voice assistant: past this it answers and leaves the run going in the Agents card. */
const ANSWER_TIMEOUT_MS = 60_000;

const STOP_PHRASES = new Set([
  "stop", "stop it", "stop listening", "stop talking", "stop now", "please stop",
  "cancel", "never mind", "nevermind", "forget it", "that's all", "thats all", "that is all",
  "that's it", "thats it", "bye", "goodbye", "good bye", "bye bye", "quit", "exit", "close",
  "dismiss", "go away", "shut up", "be quiet", "quiet", "enough", "i'm done", "im done",
  "done", "no thanks", "no thank you", "nothing", "thanks that's all", "thank you that's all",
  "thanks", "thank you", "ok thanks", "okay thanks",
]);

/**
 * True when what was said is only "stop" (or "that's all", "never mind", "bye"...), with
 * or without the assistant's name. Ends the conversation on the device, without asking
 * the agent. "Stop the music" is a request, not a stop, so only whole phrases count.
 */
export function isStopCommand(text: string, name = currentAssistantName()): boolean {
  let said = text.toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
  const lead = ["hey " + name.toLowerCase(), name.toLowerCase(), "ok", "okay", "please"];
  for (const word of lead) if (said.startsWith(word + " ")) said = said.slice(word.length + 1);
  for (const word of [name.toLowerCase(), "please", "now"]) if (said.endsWith(" " + word)) said = said.slice(0, -word.length - 1);
  return STOP_PHRASES.has(said.trim());
}

function makeRecognizer(): Recognizer | null {
  const w = window as unknown as Record<string, (new () => Recognizer) | undefined>;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

/** "Sat 2026-11-29 14:05": lets the agent turn "today" or "Friday" into real dates. */
function localNow(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  return `${day} ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Polls the agent task until it ends; resolves with its answer. */
async function waitForAnswer(runId: string, alive: () => boolean, onStep: (step: string) => void): Promise<string> {
  const started = Date.now();
  while (alive() && Date.now() - started < ANSWER_TIMEOUT_MS) {
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    const task = await api.agentTask(runId).catch(() => null);
    const tool = task?.log.filter((entry) => entry.message.startsWith("tool: ")).pop();
    if (tool) onStep("Using " + tool.message.slice(6).split(/\s/)[0] + "…");
    if (!task || task.state === "queued" || task.state === "running") continue;
    if (task.state === "completed") return task.answer?.trim() || "Done.";
    throw new Error(task.error?.message || currentAssistantName() + " couldn't finish that.");
  }
  return "This is taking a while, so I left it running in the Agents card.";
}

export function ProtonCard({ onWidth, mini = false }: { onWidth?: (width: number) => void; mini?: boolean }) {
  const [phase, setPhase] = useState<Phase>("idle");
  // The caption: your words while listening, then P.AI's words as it says them.
  const [caption, setCaption] = useState("");
  const [fromPai, setFromPai] = useState(false);
  const [done, setDone] = useState<PaiAction[]>([]);
  const [error, setError] = useState<string | null>(null);
  // What the agent is doing while P.AI thinks ("Using powershell…").
  const [step, setStep] = useState("");
  const [voice, setVoice] = useState(() => localStorage.getItem(VOICE_KEY) !== "off");
  const { bands, denied } = useVoiceBands(phase === "listening");
  const recognizerRef = useRef<Recognizer | null>(null);
  const aliveRef = useRef(true);
  const voiceRef = useRef(voice);
  const miniRef = useRef(mini);
  miniRef.current = mini;
  const idleTimerRef = useRef<number | null>(null);
  voiceRef.current = voice;

  const ask = async (prompt: string) => {
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    recognizer?.abort();
    setDone([]);
    setError(null);
    setPhase("thinking");
    const runId = createAgentRunId();
    try {
      // Follow-ups continue the same thread, so P.AI remembers the conversation.
      // No extended thinking: a spoken assistant has to answer quickly.
      // "P.AI:" tells the agent this is the voice assistant: act at once, delegate slow work.
      // Asking about notes? P.AI gets them (newest first, ~3k characters) to answer from.
      let context = "";
      if (/\bnotes?\b/i.test(prompt)) {
        const notes = await listNotes().catch(() => []);
        const text = notes.map((note) => "- " + note.body.replace(/\n/g, " / ")).join("\n").slice(0, 3000);
        context = `\n\nThe user's notes:\n${text || "(none yet)"}`;
      }
      // Plugins with the "pai" permission answer too; P.AI can run their commands.
      const pluginText = await pluginContextForPai(prompt).catch(() => "");
      if (pluginText) context += `\n\nResults from the user's plugins:\n${pluginText}`;
      // Asking about the schedule? P.AI gets the next 7 days of the island calendar.
      if (/\b(calendar|schedule|events?|meetings?|agenda|free|busy)\b/i.test(prompt)) {
        const from = new Date();
        const to = new Date(from.getTime() + 7 * 86_400_000);
        const text = listEvents(localIso(from), localIso(to))
          .map((event) => `- ${event.start} to ${event.end}: ${event.title}`)
          .join("\n")
          .slice(0, 3000);
        context += `\n\nThe user's calendar, next 7 days:\n${text || "(nothing scheduled)"}`;
      }
      await api.agentStart(
        buildAgentRunRequest(runId, `P.AI (your name: ${currentAssistantName()}; now ${localNow()}): ${prompt}${context}`, null, "off"),
        sessionThread,
      );
      sessionThread ??= runId;
      const { speech, actions } = parsePai(await waitForAnswer(runId, () => aliveRef.current, setStep));
      setDone(actions);
      // New plugin code waits for a click on its chip.
      void runPaiActions(actions.filter((action) => action.do !== "create_plugin"));
      setFromPai(true);
      // The reply is spoken even when an action moves the island to another card.
      if (voiceRef.current && speech) {
        setCaption("");
        setPhase("speaking");
        void speak(speech, (spoken) => aliveRef.current && setCaption(spoken), listenAgain);
      } else {
        setCaption(plainSpeech(speech));
        listenAgain();
      }
    } catch (reason) {
      if (!aliveRef.current) return;
      // A failure still gets a spoken answer, with the reason shown under it.
      setError(reason instanceof Error ? reason.message : String(reason));
      setFromPai(true);
      const sorry = "Sorry, I couldn't do that.";
      if (voiceRef.current) {
        setCaption("");
        setPhase("speaking");
        void speak(sorry, (spoken) => aliveRef.current && setCaption(spoken), listenAgain);
      } else {
        setCaption(sorry);
        listenAgain();
      }
    } finally {
      setStep("");
    }
  };
  const askRef = useRef(ask);
  askRef.current = ask;
  // A conversation: once P.AI has answered it listens again; silence ends it.
  const listenAgain = () => {
    if (!aliveRef.current) return;
    setPhase("idle");
    window.setTimeout(() => aliveRef.current && listenRef.current(), 250);
  };

  /** Ends the conversation: stops speaking and listening, forgets the thread, closes the pill. */
  const stopConversation = () => {
    const recognizer = recognizerRef.current;
    recognizerRef.current = null;
    recognizer?.abort();
    stopSpeaking();
    endPaiSession();
    setPhase("idle");
    void runPaiActions([{ do: "hide" }]);
  };

  const listen = () => {
    if (idleTimerRef.current != null) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
    stopSpeaking();
    recognizerRef.current?.abort();
    const recognizer = makeRecognizer();
    recognizerRef.current = recognizer;
    setError(null);
    if (!recognizer) {
      setError("Voice input isn't available on this PC.");
      return;
    }
    let final = "";
    recognizer.lang = navigator.language || "en-US";
    recognizer.interimResults = true;
    recognizer.continuous = false;
    recognizer.onresult = (event) => {
      const text = Array.from(event.results, (result) => result[0].transcript).join("");
      // "Stop": quiet, mic off and the pill closes at once, even before the final result.
      if (isStopCommand(text)) return stopConversation();
      // P.AI's last answer stays up until you start talking.
      setFromPai(false);
      setDone([]);
      setCaption(text);
      if (event.results[event.results.length - 1]?.isFinal) final = text;
    };
    recognizer.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setError("Microphone is blocked.");
    };
    recognizer.onend = () => {
      if (recognizerRef.current !== recognizer) return;
      if (final.trim()) void askRef.current(final.trim());
      else {
        setPhase((current) => (current === "listening" ? "idle" : current));
        // Nothing said: the voice pill closes on its own.
        if (miniRef.current) idleTimerRef.current = window.setTimeout(() => void runPaiActions([{ do: "hide" }]), IDLE_DISMISS_MS);
      }
    };
    setPhase("listening");
    try {
      recognizer.start();
    } catch {
      setPhase("idle");
    }
  };
  const listenRef = useRef(listen);
  listenRef.current = listen;

  // P.AI starts listening as soon as its card opens.
  useEffect(() => {
    aliveRef.current = true;
    listenRef.current();
    return () => {
      aliveRef.current = false;
      // Closing the pill (Esc, the close button) also silences whatever it was saying.
      stopSpeaking();
      if (idleTimerRef.current != null) window.clearTimeout(idleTimerRef.current);
      const recognizer = recognizerRef.current;
      recognizerRef.current = null;
      recognizer?.abort();
    };
  }, []);

  // Compact while you talk; the island widens while P.AI answers.
  const wide = fromPai || Boolean(error);
  useEffect(() => onWidth?.(wide ? 520 : 400), [wide, onWidth]);

  const hint = denied
    ? "Microphone is blocked"
    : phase === "listening"
      ? "Listening…"
      : phase === "thinking"
        ? step || "Thinking…"
        : "Tap the wave to talk";
  const mode: WaveMode =
    phase === "speaking" ? "speak" : phase === "thinking" ? "think" : phase === "listening" && !denied ? "listen" : "idle";

  if (mini) {
    // Alt+Shift+Space: an iPhone-style pill. The wave sits at the left; the caption
    // (your words, then P.AI's as it says them) wraps and the island grows with it.
    return (
      <div className="flex min-h-0 flex-1 items-center gap-3 py-2 pl-2 pr-4">
        <SiriWave bands={bands} mode={mode} onClick={listen} className="block w-20 shrink-0" canvasClassName="h-9 w-20" />
        <p
          aria-live="polite"
          className={
            "min-w-0 flex-1 text-[14px] font-semibold leading-snug " +
            (error ? "text-danger" : caption ? (fromPai ? "text-fg" : "text-fg-2") : "text-fg-3")
          }
        >
          {error || caption || hint}
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-fg">{currentAssistantName()}</span>
        <button
          type="button"
          onClick={() => {
            const next = !voice;
            setVoice(next);
            localStorage.setItem(VOICE_KEY, next ? "on" : "off");
            if (!next) stopSpeaking();
          }}
          aria-pressed={voice}
          aria-label="Spoken replies"
          title={voice ? "Spoken replies on" : "Spoken replies off"}
          className="grid size-7 place-items-center rounded-full text-fg-3 hover:bg-raised hover:text-fg"
        >
          {voice ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
      </div>
      <SiriWave bands={bands} mode={mode} onClick={listen} />
      {/* Siri-style live caption: bottom-aligned so the newest words stay in view,
          older lines fade out at the top. */}
      <div
        aria-live="polite"
        className={
          "flex max-h-[72px] flex-col justify-end overflow-hidden text-center" +
          (caption.length > 70 ? " [mask-image:linear-gradient(to_bottom,transparent,black_40%)]" : "")
        }
      >
        {caption ? (
          <p className={"text-[18px] font-semibold leading-snug " + (fromPai ? "text-fg" : "text-fg-2")}>{caption}</p>
        ) : (
          <p className="text-[14px] font-medium text-fg-3">{hint}</p>
        )}
      </div>
      {error && !(denied && /microphone/i.test(error)) ? (
        <p role="alert" className="line-clamp-2 text-center text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      {phase === "thinking" || (caption && phase === "listening") ? (
        <p className="text-center text-[12px] text-fg-3">{hint}</p>
      ) : null}
      {done.length ? (
        <div className="flex flex-wrap justify-center gap-1.5">
          {done.map((action, index) => (
            <button
              key={index}
              type="button"
              onClick={() => void runPaiActions([action])}
              title="Run again"
              className="rounded-full border border-line bg-raised px-2.5 py-1 text-[12px] text-fg-2 hover:text-fg"
            >
              {describePai(action)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
