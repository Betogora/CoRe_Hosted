import * as Popover from "@radix-ui/react-popover";
import { Download, MoreHorizontal, Pause, Play, Repeat, Volume2, VolumeX } from "lucide-react";
import React from "react";
import { SOUND_PLACE } from "#core/presentationFrame.ts";
import { IconButton } from "./actionUi.tsx";
import { CoreSegmentedControl } from "./coreUi.tsx";
import { CoreSlider, CoreSwitch } from "./formControls.tsx";

/** Where the frame keeps a line free for a sound, in its own pixels; no `sources` where the card's file is missing. */
export interface PlacedSound {
  /** Its number among all sounds of the page, also those without a player. */
  index: number;
  place: Element;
  sources: Array<{ src: string; type?: string }>;
  loop: boolean;
  left: number; top: number; width: number; height: number;
  /** What a scrolled table or the edge of the page cuts off, as a `clip-path`. */
  clip?: string;
  /** Covered by the card, or cut off where nothing scrolls. */
  hidden: boolean;
}

const MAX_WIDTH = 512;

/** The part of `box` that the page shows, and what scrolls around it. */
function visiblePart(place: Element, box: { left: number; top: number; right: number; bottom: number }, frameDocument: Document) {
  const { clientWidth, clientHeight } = frameDocument.documentElement;
  const part = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(clientWidth, box.right), bottom: Math.min(clientHeight, box.bottom) };
  const scrollers: Element[] = [];
  // An absolute element is not cut off by a static one around it, a fixed one by none.
  let escapes = "";
  for (let around = place.parentElement; around && around !== frameDocument.body && escapes !== "fixed"; around = around.parentElement) {
    const { display, overflowX, overflowY, position } = frameDocument.defaultView!.getComputedStyle(around);
    if (escapes && position === "static") continue;
    escapes = /absolute|fixed/.test(position) ? position : "";
    if (`${overflowX}${overflowY}` === "visiblevisible" || /^(?:inline|contents)$/.test(display)) continue;
    const edge = around.getBoundingClientRect();
    const [left, top] = [edge.left + around.clientLeft, edge.top + around.clientTop];
    part.left = Math.max(part.left, left);
    part.top = Math.max(part.top, top);
    part.right = Math.min(part.right, left + around.clientWidth);
    part.bottom = Math.min(part.bottom, top + around.clientHeight);
    if (/auto|scroll/.test(overflowX + overflowY) && (around.scrollWidth > around.clientWidth || around.scrollHeight > around.clientHeight)) scrollers.push(around);
  }
  return { part, scrollers };
}

/** The sounds of the page. What the card hides, covers or cuts off shows no player, as it showed none of the browser's. */
export function placedSounds(frameDocument: Document): { placed: PlacedSound[]; scrollers: Element[] } {
  const scrolling = new Set<Element>();
  const placed = Array.from(frameDocument.querySelectorAll(SOUND_PLACE)).flatMap((place, index): PlacedSound[] => {
    const box = place.getBoundingClientRect();
    if (!box.width || !box.height) return [];
    if (typeof place.checkVisibility === "function" && !place.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    const { direction, textAlign } = frameDocument.defaultView!.getComputedStyle(place);
    const width = Math.min(box.width, MAX_WIDTH);
    const right = textAlign === "right" || textAlign === "-webkit-right" || (textAlign === "end" ? direction === "ltr" : direction === "rtl" && !/left|center/.test(textAlign));
    const left = box.left + (box.width - width) * (textAlign.endsWith("center") ? 0.5 : right ? 1 : 0);
    const { part, scrollers } = visiblePart(place, { left, top: box.top, right: left + width, bottom: box.bottom }, frameDocument);
    scrollers.forEach((scroller) => scrolling.add(scroller));
    const empty = part.right <= part.left || part.bottom <= part.top;
    const covered = !empty && ![0.1, 0.5, 0.9].some((share) => place.contains(frameDocument.elementFromPoint(part.left + (part.right - part.left) * share, (part.top + part.bottom) / 2)));
    const cut = [part.top - box.top, left + width - part.right, box.bottom - part.bottom, part.left - left];
    // As in the browser, `src` rules out the sources within. The frame's own policy: a sound from elsewhere never loads, neither there nor here.
    const sources = (place.hasAttribute("src") ? [place] : Array.from(place.querySelectorAll("source")))
      .map((source) => ({ src: source.getAttribute("src") ?? "", type: source === place ? undefined : source.getAttribute("type") ?? undefined }))
      .filter(({ src }) => /^(?:blob:|data:)/i.test(src));
    return [{
      index, place, sources, loop: place.hasAttribute("loop"), left, top: box.top, width, height: box.height,
      ...(empty ? { clip: "inset(50%)" } : cut.some((side) => side > 0.5) ? { clip: `inset(${cut.map((side) => `${side}px`).join(" ")})` } : {}),
      hidden: covered || (empty && !scrollers.length),
    }];
  });
  return { placed, scrollers: [...scrolling] };
}

/** Calls `moved` whenever one of them has scrolled. Asked per frame: WebKit runs no scroll listener in a page without scripts. */
export function followScrolling(scrollers: Element[], moved: () => void): () => void {
  if (!scrollers.length) return () => undefined;
  const position = () => scrollers.map((scroller) => `${scroller.scrollLeft},${scroller.scrollTop}`).join();
  let last = position();
  let frame = 0;
  const follow = () => {
    frame = requestAnimationFrame(follow);
    const next = position();
    if (next === last) return;
    last = next;
    moved();
  };
  frame = requestAnimationFrame(follow);
  return () => cancelAnimationFrame(frame);
}

export function soundTime(seconds: number) {
  const whole = Math.floor(seconds);
  const [hours, minutes] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60];
  const rest = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => ({ value: String(rate), label: `${String(rate).replace(".", ",")}×` }));

/** One sound at a time, across the question and the answer. */
let sounding: HTMLAudioElement | null = null;

function SoundMenu({ label, icon, className, children }: { label: string; icon: typeof Volume2; className: string; children: React.ReactNode }) {
  return <Popover.Root>
    <Popover.Trigger asChild><IconButton type="button" variant="ghost" label={label} icon={icon} className="core-sound-button" /></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label={label} align="end" sideOffset={10} collisionPadding={12} onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }} className={`core-overlay z-[90] grid max-w-[calc(100vw-1.5rem)] gap-1.5 rounded-panel p-1.5 outline-none ${className}`}>{children}</Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

interface CardSoundPlayerProps {
  sound: PlacedSound;
  label: string;
  mediaUrls: Record<string, string>;
  /** Starts by itself, and stops once this is taken back. */
  autoplays?: boolean;
  /** Its automatic turn is over; `next` is false where someone paused it or the browser forbids sound without a click. */
  onAutoplayEnd?: (next: boolean) => void;
}

export function CardSoundPlayer({ sound, label, mediaUrls, autoplays = false, onAutoplayEnd }: CardSoundPlayerProps) {
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [volume, setVolume] = React.useState(1);
  const [muted, setMuted] = React.useState(false);
  const [rate, setRate] = React.useState("1");
  const [loop, setLoop] = React.useState(sound.loop);
  /** iPhone and iPad leave the volume to their buttons and keep the element's at 1. */
  const [volumeFixed, setVolumeFixed] = React.useState(false);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.5;
    setVolumeFixed(audio.volume !== 0.5);
    audio.volume = 1;
    // Closing the hint around it ends its turn too: opened again it stays silent.
    return () => { audio.pause(); if (sounding === audio) sounding = null; onAutoplayEnd?.(true); };
  }, []);
  // `timeupdate` comes four times a second, too seldom for a sound of one second.
  React.useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const follow = () => { setTime(audioRef.current?.currentTime ?? 0); frame = requestAnimationFrame(follow); };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  React.useEffect(() => {
    const audio = audioRef.current;
    if (!autoplays || !audio) return;
    // With several `source` elements the browser leaves `play` pending when all of them fail.
    if (failed) return onAutoplayEnd?.(true);
    let active = true;
    audio.play().catch((error: DOMException) => { if (active && error.name !== "AbortError") onAutoplayEnd?.(error.name !== "NotAllowedError"); });
    return () => { active = false; audio.pause(); };
  }, [autoplays, failed]);

  const missing = !sound.sources.length;
  const disabled = missing || failed;
  const known = duration > 0 && Number.isFinite(duration);
  const total = soundTime(Math.max(1, Math.round(duration)));
  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) return audio.pause();
    // A file the browser cannot play reports itself through `error`; a pause right after the start rejects too.
    void audio.play().catch(() => undefined);
  };
  const seek = (next: number) => { if (audioRef.current) audioRef.current.currentTime = next; setTime(next); };
  const changeVolume = (percent: number) => { const next = percent / 100; if (audioRef.current) { audioRef.current.volume = next; audioRef.current.muted = false; } setVolume(next); setMuted(false); };
  const changeRate = (next: string) => { if (audioRef.current) audioRef.current.playbackRate = Number(next); setRate(next); };
  const silent = muted || volume === 0;
  const { place, sources, left, top, width, height, clip, hidden } = sound;
  const fail = () => { setFailed(true); setPlaying(false); };
  const played = audioRef.current?.currentSrc || sources[0]?.src;
  const fileName = Object.keys(mediaUrls).find((name) => mediaUrls[name] === played) ?? "";

  return <div role="group" aria-label={label} className="core-sound-player" style={{ left, top, width, height, clipPath: clip, visibility: hidden ? "hidden" : undefined }}
    onFocusCapture={(event) => { if (clip && (event.target as Element).matches(":focus-visible")) place.scrollIntoView({ block: "nearest", inline: "nearest" }); }}>
    {missing ? null : <audio ref={audioRef} preload="metadata" loop={loop} muted={muted}
      onPlay={(event) => { if (sounding !== event.currentTarget) sounding?.pause(); sounding = event.currentTarget; setPlaying(true); }}
      onPause={(event) => { setPlaying(false); if (!event.currentTarget.ended) onAutoplayEnd?.(false); }}
      onEnded={() => { setPlaying(false); onAutoplayEnd?.(true); }}
      onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
      onDurationChange={(event) => setDuration(event.currentTarget.duration)}
      onError={fail}>
      {/* The browser takes the first it can play; an error of the last one means none. */}
      {sources.map(({ src, type }, index) => <source key={index} src={src} type={type} onError={index === sources.length - 1 ? fail : undefined} />)}
    </audio>}
    <IconButton type="button" variant="ghost" label={playing ? "Ton anhalten" : "Ton abspielen"} icon={playing ? Pause : Play} disabled={disabled} onClick={toggle} className="core-play-button core-play-button-soft" />
    {missing ? <span className="core-sound-failed core-sound-missing">Ton nicht verfügbar</span> : failed ? <span role="status" className="core-sound-failed">Ton lässt sich nicht abspielen</span> : <div className="core-sound-progress">
      {/* A dragged slider that kept the focus would take the review's keys; one reached by keyboard keeps it. */}
      <CoreSlider size="sm" aria-label="Stelle im Ton" min={0} max={known ? duration : 1} step={duration > 30 ? 1 : 0.1} value={known ? Math.min(time, duration) : 0} disabled={disabled || !known} formatValue={null}
        aria-valuetext={known ? `${soundTime(time)} von ${total}` : undefined} onValueChange={seek} onPointerUp={(event) => event.currentTarget.blur()} />
      <span className="core-sound-times" aria-hidden="true"><span>{soundTime(time)}</span><span>{known ? total : "–:––"}</span></span>
    </div>}
    {disabled ? null : <><SoundMenu label={silent ? "Lautstärke, stumm" : "Lautstärke"} icon={silent ? VolumeX : Volume2} className="w-64">
      {volumeFixed ? null : <CoreSlider size="sm" label="Lautstärke" className="core-sound-volume" min={0} max={100} step={5} value={muted ? 0 : Math.round(volume * 100)} formatValue={(percent) => `${percent} %`} onValueChange={changeVolume} />}
      <div className="core-sound-row"><VolumeX size={16} aria-hidden="true" /><span>Stumm</span><CoreSwitch aria-label="Stumm" size="sm" checked={muted} onCheckedChange={setMuted} /></div>
    </SoundMenu>
    <SoundMenu label="Weitere Tonoptionen" icon={MoreHorizontal} className="w-80">
      <div className="grid gap-1.5 px-2.5 pb-1 pt-1.5"><span className="core-field-label">Geschwindigkeit</span>
        <CoreSegmentedControl ariaLabel="Geschwindigkeit" className="core-sound-rates" options={RATES} value={rate} onValueChange={changeRate} /></div>
      <div className="core-sound-row"><Repeat size={16} aria-hidden="true" /><span>Wiederholen</span><CoreSwitch aria-label="Wiederholen" size="sm" checked={loop} onCheckedChange={setLoop} /></div>
      {/* Not the file's own name: it may give the answer away. */}
      <Popover.Close asChild><a className="core-menu-row" href={played} download={`Ton${/\.\w{1,5}$/.exec(fileName)?.[0] ?? ""}`}><Download size={16} aria-hidden="true" />Herunterladen</a></Popover.Close>
    </SoundMenu></>}
  </div>;
}
