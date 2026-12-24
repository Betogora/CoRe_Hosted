import assert from "node:assert/strict";
import test from "node:test";
import { Flame } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { StatPosters } from "./StatPosters.tsx";

const items = [{ label: "Reviews", value: "1.284" }, { label: "Erfolgsrate", value: "83,3", unit: "%" }, { label: "Serie", value: "14", unit: "Tage" }];

test("stat posters lead with the first figure and close with the last one and its icon", () => {
  const markup = renderToStaticMarkup(<StatPosters items={items} icon={Flame} iconActive />);
  assert.deepEqual([...markup.matchAll(/data-tone="(\w+)"/g)].map((match) => match[1]), ["lead", "soft", "accent"]);
  assert.match(markup, /<b>83,3<\/b><small> %<\/small>/);
  assert.equal(markup.match(/<svg/g)?.length, 1);
  assert.match(markup, /<svg[^>]*fill="currentColor"/);
});

test("the poster icon fills or dims only when it stands for a state", () => {
  assert.match(renderToStaticMarkup(<StatPosters items={items} icon={Flame} iconActive={false} />), /data-off=""/);
  const plain = renderToStaticMarkup(<StatPosters items={items} icon={Flame} />);
  assert.doesNotMatch(plain, /data-off/);
  assert.match(plain, /<svg[^>]*fill="none"/);
});
