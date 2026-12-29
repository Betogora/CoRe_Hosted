import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSrcdoc, placeSounds } from "#core/presentationFrame.ts";
import type { NotePresentationResult } from "#core/notePresentation.ts";
import { CardPresentationSurface, fitReviewFrameToContent, zoomableImage } from "./CardPresentationSurface.tsx";

function fixture(): { presentation: NotePresentationResult } {
  return {
    presentation: {
      srcdoc: buildSrcdoc('<img src="figure.png"><p>Abbildung</p>', "", "light"),
      accessibleText: "Abbildung",
      mediaReferences: ["figure.png"],
      interactions: [],
      diagnostics: [],
      layout: "core",
    },
  };
}

test("renders a scriptless iframe and resolves only controlled media URLs", () => {
  const rendered = fixture();
  const markup = renderToStaticMarkup(
    <CardPresentationSurface
      {...rendered}
      mediaUrls={{ "figure.png": "blob:https://core.local/figure", unsafe: "https://tracker.example/x" }}
      title="Kartenvorschau"
    />,
  );

  assert.match(markup, /<iframe[^>]+sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(markup, /allow-scripts/);
  assert.doesNotMatch(markup, /scrolling="no"/);
  assert.match(markup, /blob:https:\/\/core.local\/figure/);
  assert.doesNotMatch(markup, /tracker\.example/);
});

test("renders review content without a framed card surface", () => {
  const markup = renderToStaticMarkup(
    <CardPresentationSurface {...fixture()} title="Reviewfrage" surface="review" />,
  );

  const iframe = markup.match(/<iframe[^>]+>/)?.[0] ?? "";
  assert.match(iframe, /scrolling="no"/);
  assert.doesNotMatch(iframe, /allow-scripts/);
  assert.match(iframe, /border-0 bg-transparent/);
  assert.doesNotMatch(iframe, /rounded-control|border-core-border|bg-core-surface/);
});

test("a frame loaded ahead is inert, hidden from assistive technology and takes no space until shown", () => {
  const concealed = renderToStaticMarkup(<CardPresentationSurface {...fixture()} title="Antwort" surface="review" concealed />);
  const root = concealed.match(/^<div[^>]+>/)?.[0] ?? "";
  assert.match(root, /\sinert=""/);
  assert.match(root, /aria-hidden="true"/);
  assert.match(root, /\binvisible\b/);
  assert.match(root, /\babsolute\b.*\bh-0\b.*\boverflow-hidden\b/);
  assert.match(concealed, /<iframe[^>]+title="Antwort"/);

  const shown = renderToStaticMarkup(<CardPresentationSurface {...fixture()} title="Antwort" surface="review" />);
  assert.doesNotMatch(shown, /inert|aria-hidden|invisible/);
});

test("sounds with controls leave a place for the host's player, nothing else changes", () => {
  const place = (body: string, css = "") => placeSounds(buildSrcdoc(body, css, "light")).split("<body>")[1].replace("</body></html>", "");
  assert.equal(place('<p>Hör <audio controls preload="none" src="a.mp3"></audio> zu</p>'), '<p>Hör <core-sound controls preload="none" src="a.mp3"></core-sound> zu</p>');
  // The place is no media element, so an `autoplay` beside the controls has nothing to start.
  assert.equal(place('<audio autoplay controls loop><source src="a.mp3"></audio>'), '<core-sound autoplay controls loop><source src="a.mp3"></core-sound>');
  for (const kept of ['<audio autoplay src="b.mp3"></audio>', '<audio title=" controls " src="b.mp3"></audio>', '<video controls src="c.mp4"></video>', "&lt;audio controls&gt;"]) assert.equal(place(kept), kept);
  assert.equal(place('<audio src="b.mp3"></audio><audio controls src="a.mp3"></audio>'), '<audio src="b.mp3"></audio><core-sound controls src="a.mp3"></core-sound>');
  const silent = buildSrcdoc("<p>Ohne Ton</p>", 'p::after{content:"<audio controls>"}', "light");
  assert.equal(placeSounds(silent), silent);

  const { presentation } = fixture();
  const withSound = { ...presentation, srcdoc: buildSrcdoc('<audio controls src="ton.mp3"></audio>', "", "light") };
  const markup = renderToStaticMarkup(<CardPresentationSurface presentation={withSound} mediaUrls={{ "ton.mp3": "blob:https://core.local/ton" }} title="Frage" surface="review" />);
  assert.match(markup, /&lt;core-sound controls src=&quot;blob:https:\/\/core\.local\/ton&quot;/);
  assert.doesNotMatch(markup, /&lt;audio/);
});

test("remeasures review content from a collapsed frame instead of retaining a tall previous card", () => {
  const style = { height: "900px" };
  const heightsAtMeasurement: string[] = [];
  const rootStyle = new Map<string, string>();
  const frameDocument = {
    documentElement: {
      style: { setProperty: (name: string, value: string) => rootStyle.set(name, value) },
      get scrollHeight() {
        heightsAtMeasurement.push(style.height);
        return style.height === "1px" ? 48 : 900;
      },
    },
    body: {
      get scrollHeight() {
        heightsAtMeasurement.push(style.height);
        return style.height === "1px" ? 72.2 : 900;
      },
    },
  };

  fitReviewFrameToContent(
    { style } as unknown as HTMLIFrameElement,
    frameDocument as unknown as Document,
    1000,
  );

  assert.deepEqual(heightsAtMeasurement, ["1px", "1px"]);
  assert.equal(style.height, "73px");
  // Media stay within the window, because `vh` inside the content-sized frame would refer to the frame itself.
  assert.equal(rootStyle.get("--core-media-max-height"), "500px");
  assert.equal(rootStyle.get("--core-vh"), "10px");
});

test("a new review frame starts at the height of the last shown frame, not of one loaded ahead", () => {
  const fit = (height: number, shown: boolean) => {
    const measured = { scrollHeight: height };
    fitReviewFrameToContent({ style: {} } as HTMLIFrameElement, { documentElement: { ...measured, style: { setProperty: () => undefined } }, body: measured } as unknown as Document, 1000, shown);
  };
  const startHeight = () => renderToStaticMarkup(<CardPresentationSurface {...fixture()} surface="review" title="Frage" />).match(/style="height:(\d+)px"/)?.[1];
  fit(120, true);
  fit(640, false);
  assert.equal(startHeight(), "120");
  fit(300, true);
  assert.equal(startHeight(), "300");
});

test("the frame repeats the app's selection colours and offers zoom only for free-standing images", () => {
  assert.match(buildSrcdoc("", "", "light"), /::selection\{background:#003049;color:#ffffff\}/);
  assert.match(buildSrcdoc("", "", "dark"), /::selection\{background:#7ab8e3;color:#0b1823\}/);
  assert.match(buildSrcdoc("", "", "light"), /img:not\(:is\(a, \.core-occlusion, #image-occlusion-container\) img\)\{cursor:zoom-in\}/);
  // Frame elements come from another window; the check asks the element itself, not this window's Element.
  const free = { matches: () => true }, linked = { matches: () => false };
  assert.equal(zoomableImage(free as unknown as EventTarget), free);
  assert.equal(zoomableImage(linked as unknown as EventTarget), null);
  assert.equal(zoomableImage({} as EventTarget), null);
  assert.equal(zoomableImage(null), null);
});
