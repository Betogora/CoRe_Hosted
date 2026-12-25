import { decodeHTML, decodeHTMLAttribute } from "entities/lib/decode.js";

export const HTML = "http://www.w3.org/1999/xhtml";
export const SVG = "http://www.w3.org/2000/svg";
export const MATHML = "http://www.w3.org/1998/Math/MathML";

/** What the parser builds with; the document emulation supplies its own nodes. */
export interface TreeBuilder<N> {
  element(name: string, namespace: string, attributes: Array<[string, string]>): N;
  text(value: string): N;
  comment(value: string): N;
  append(parent: N, child: N, before?: N | null): void;
  remove(child: N): void;
  name(node: N): string;
  namespace(node: N): string;
  parent(node: N): N | null;
  children(node: N): N[];
  attributes(node: N): Array<[string, string]>;
  /** Adds to a text node right before the place, so that texts stay joined. */
  extendText(parent: N, before: N | null, value: string): boolean;
}

const words = (text: string) => new Set(text.split(" "));
export const VOID = words("area base br col embed hr img input link meta param source track wbr");
export const RAW_TEXT = words("script style xmp iframe noembed noframes noscript plaintext");
const ESCAPABLE = words("textarea title");
const CLOSES_P = words("address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li dd dt main menu nav ol p pre listing search section summary table ul xmp plaintext");
const BLOCK_END = words("address article aside blockquote button center details dialog dir div dl fieldset figcaption figure footer form header hgroup listing main menu nav ol pre search section select summary ul");
const HEADING = words("h1 h2 h3 h4 h5 h6");
const FORMATTING = words("a b big code em font i nobr s small strike strong tt u");
const SPECIAL = words("address applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd details dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input keygen li link listing main marquee menu meta nav noembed noframes noscript object ol p param plaintext pre script search section select source style summary table tbody td template textarea tfoot th thead title tr track ul wbr xmp");
const SCOPE = words("applet caption html table td th marquee object template");
const IMPLIED_END = words("dd dt li optgroup option p rb rp rt rtc");
const TABLE_PART = words("caption colgroup col tbody tfoot thead tr td th");
const TABLE_CONTENT = words("table tbody tfoot thead tr");
const LEAVES_SVG = words("b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var");
const SVG_NAMES = Object.fromEntries("clipPath foreignObject linearGradient radialGradient textPath animateTransform animateMotion feBlend feColorMatrix feComposite feFlood feGaussianBlur feMerge feMergeNode feOffset feDropShadow feTurbulence feDisplacementMap viewBox preserveAspectRatio gradientUnits gradientTransform patternUnits patternContentUnits patternTransform markerWidth markerHeight markerUnits refX refY clipPathUnits maskUnits maskContentUnits startOffset textLength lengthAdjust pathLength stdDeviation baseFrequency numOctaves tableValues spreadMethod attributeName repeatCount keyTimes keySplines calcMode".split(" ").map((name) => [name.toLowerCase(), name]));

const ATTRIBUTE = /[\s/]*(?:([^\s/>=][^\s/>=]*|=[^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?)/y;

type Token = { kind: "text"; value: string } | { kind: "comment"; value: string } | { kind: "end"; name: string } | { kind: "start"; name: string; attributes: Array<[string, string]>; selfClosing: boolean };

/** Parses `source` as the content of `context`, following the HTML standard's tree construction for a fragment. */
export function parseHtml<N>(source: string, context: N, root: N, build: TreeBuilder<N>): void {
  const contextName = build.name(context);
  const open: N[] = [root];
  /** Active formatting elements; null is a marker. */
  let formatting: Array<N | null> = [];
  let position = 0;

  const current = () => open[open.length - 1];
  const name = (node: N) => node === root ? contextName : build.name(node);
  const isHtml = (node: N) => node === root ? true : build.namespace(node) === HTML;
  const find = (wanted: Set<string> | string, stop: Set<string> | null) => {
    for (let index = open.length - 1; index > 0; index -= 1) {
      const candidate = name(open[index]);
      if (isHtml(open[index]) && (typeof wanted === "string" ? candidate === wanted : wanted.has(candidate))) return index;
      if (stop?.has(candidate) || (stop === SCOPE && (candidate === "foreignObject" || candidate === "annotation-xml"))) return -1;
    }
    return -1;
  };
  const BUTTON_SCOPE = new Set([...SCOPE, "button"]);
  const LIST_SCOPE = new Set([...SCOPE, "ol", "ul"]);
  const popTo = (index: number) => { open.length = index; };
  const impliedEnd = (except = "") => { while (open.length > 1 && isHtml(current()) && IMPLIED_END.has(name(current())) && name(current()) !== except) open.pop(); };
  const closeP = () => {
    const index = find("p", BUTTON_SCOPE);
    if (index > 0) popTo(index);
  };

  /** Text and elements that a table may not hold go in front of it. */
  const place = (): { parent: N; before: N | null } => {
    if (open.length > 1 && isHtml(current()) && TABLE_CONTENT.has(name(current()))) {
      for (let index = open.length - 1; index > 0; index -= 1) {
        if (name(open[index]) !== "table") continue;
        const parent = build.parent(open[index]);
        return parent ? { parent, before: open[index] } : { parent: open[index - 1], before: null };
      }
    }
    return { parent: current(), before: null };
  };
  const insertText = (value: string) => {
    if (!value) return;
    const inTable = open.length > 1 && isHtml(current()) && (TABLE_CONTENT.has(name(current())) || name(current()) === "colgroup");
    const target = inTable && !/[^ \t\n\f\r]/.test(value) ? { parent: current(), before: null } : place();
    if (!build.extendText(target.parent, target.before, value)) build.append(target.parent, build.text(value), target.before);
  };
  const insert = (tag: string, attributes: Array<[string, string]>, namespace = HTML, foster = true) => {
    const node = build.element(tag, namespace, attributes);
    const target = foster ? place() : { parent: current(), before: null };
    build.append(target.parent, node, target.before);
    open.push(node);
    return node;
  };
  const reopen = () => {
    let index = formatting.length - 1;
    if (index < 0 || formatting[index] === null || open.includes(formatting[index]!)) return;
    while (index > 0 && formatting[index - 1] !== null && !open.includes(formatting[index - 1]!)) index -= 1;
    for (; index < formatting.length; index += 1) formatting[index] = insert(name(formatting[index]!), build.attributes(formatting[index]!));
  };

  /** The standard's "adoption agency": what a misnested end tag such as `<b><p>x</b>y</p>` means. */
  const adopt = (tag: string): boolean => {
    if (open.length > 1 && name(current()) === tag && !formatting.includes(current())) { open.pop(); return true; }
    for (let outer = 0; outer < 8; outer += 1) {
      let entry = -1;
      for (let index = formatting.length - 1; index >= 0 && formatting[index] !== null; index -= 1) if (name(formatting[index]!) === tag) { entry = index; break; }
      if (entry < 0) return outer > 0;
      const element = formatting[entry]!;
      const at = open.indexOf(element);
      if (at < 0) { formatting.splice(entry, 1); return true; }
      if (find(tag, SCOPE) < 0) return true;
      const furthest = open.findIndex((node, index) => index > at && isHtml(node) && SPECIAL.has(name(node)));
      if (furthest < 0) { popTo(at); formatting.splice(entry, 1); return true; }
      const block = open[furthest];
      const ancestor = open[at - 1];
      let bookmark = entry;
      let last = block;
      let index = furthest;
      for (let inner = 1; ; inner += 1) {
        index -= 1;
        const node = open[index];
        if (node === element) break;
        let listed = formatting.indexOf(node);
        if (inner > 3 && listed >= 0) { formatting.splice(listed, 1); if (listed < bookmark) bookmark -= 1; listed = -1; }
        if (listed < 0) { open.splice(index, 1); continue; }
        const copy = build.element(name(node), HTML, build.attributes(node));
        formatting[listed] = copy;
        open[index] = copy;
        if (last === block) bookmark = listed + 1;
        build.remove(last);
        build.append(copy, last);
        last = copy;
      }
      build.remove(last);
      if (TABLE_CONTENT.has(name(ancestor)) && ancestor !== root) {
        const table = open.slice(0, at).filter((node) => name(node) === "table").at(-1)!;
        const parent = build.parent(table);
        build.append(parent ?? ancestor, last, parent ? table : null);
      } else build.append(ancestor, last);
      const copy = build.element(tag, HTML, build.attributes(element));
      for (const child of [...build.children(block)]) { build.remove(child); build.append(copy, child); }
      build.append(block, copy);
      const old = formatting.indexOf(element);
      formatting.splice(old, 1);
      formatting.splice(old < bookmark ? bookmark - 1 : bookmark, 0, copy);
      open.splice(open.indexOf(element), 1);
      open.splice(open.indexOf(block) + 1, 0, copy);
    }
    return true;
  };
  const endOther = (tag: string) => {
    for (let index = open.length - 1; index > 0; index -= 1) {
      if (name(open[index]) === tag) { impliedEnd(tag); popTo(Math.min(index, open.length)); return; }
      if (isHtml(open[index]) && SPECIAL.has(name(open[index]))) return;
    }
  };
  const clearToMarker = () => { while (formatting.length && formatting.pop() !== null); };
  const closeCell = () => {
    const index = find(words("td th"), words("table template"));
    if (index > 0) { popTo(index); clearToMarker(); }
  };
  const clearTo = (allowed: Set<string>) => { while (open.length > 1 && !allowed.has(name(current())) && find("table", null) > 0) open.pop(); };

  const tablePart = (tag: string, attributes: Array<[string, string]>) => {
    const table = find("table", words("template"));
    const inFragment = table < 0 && TABLE_CONTENT.has(contextName);
    // Outside a table such a tag is ignored.
    if (table < 0 && !inFragment) return;
    if (tag === "td" || tag === "th") {
      closeCell();
      clearTo(words("table tbody tfoot thead tr"));
      if (name(current()) === "table") insert("tbody", [], HTML, false);
      if (name(current()) !== "tr") insert("tr", [], HTML, false);
      insert(tag, attributes, HTML, false);
      formatting.push(null);
      return;
    }
    closeCell();
    const caption = find("caption", words("table"));
    if (caption > 0) { popTo(caption); clearToMarker(); }
    if (tag === "tr") {
      const row = find("tr", words("table"));
      if (row > 0) popTo(row);
      clearTo(words("table tbody tfoot thead"));
      if (name(current()) === "table") insert("tbody", [], HTML, false);
      insert(tag, attributes, HTML, false);
    } else if (tag === "col") {
      if (name(current()) !== "colgroup") { clearTo(words("table")); insert("colgroup", [], HTML, false); }
      insert(tag, attributes, HTML, false);
      open.pop();
    } else {
      clearTo(words("table"));
      insert(tag, attributes, HTML, false);
      if (tag === "caption") formatting.push(null);
    }
  };

  const start = (tag: string, attributes: Array<[string, string]>, selfClosing: boolean) => {
    if (!isHtml(current()) || (open.length === 1 && contextName === "svg")) {
      const inForeign = open.length === 1 || !(build.namespace(current()) === SVG && /^(?:foreignObject|desc|title)$/.test(name(current())));
      if (inForeign && !(LEAVES_SVG.has(tag) || (tag === "font" && attributes.some(([key]) => /^(?:color|face|size)$/.test(key))))) {
        const namespace = open.length === 1 ? SVG : build.namespace(current());
        insert(namespace === SVG ? SVG_NAMES[tag] ?? tag : tag, attributes.map(([key, value]) => [SVG_NAMES[key] ?? key, value]), namespace);
        if (selfClosing) open.pop();
        return;
      }
      if (inForeign) while (open.length > 1 && !isHtml(current())) open.pop();
    }
    if (tag === "html" || tag === "body" || tag === "head" || tag === "frame" || tag === "frameset") return;
    if (TABLE_PART.has(tag)) return tablePart(tag, attributes);
    const inSelect = find("select", SCOPE);
    if (inSelect > 0 && /^(?:input|select|textarea)$/.test(tag)) { popTo(inSelect); if (tag === "select") return; }
    if (CLOSES_P.has(tag)) {
      if (tag === "li") {
        const item = (() => { for (let index = open.length - 1; index > 0; index -= 1) { const candidate = name(open[index]); if (candidate === "li") return index; if (SPECIAL.has(candidate) && !/^(?:address|div|p)$/.test(candidate)) return -1; } return -1; })();
        if (item > 0) popTo(item);
      } else if (tag === "dd" || tag === "dt") {
        const item = (() => { for (let index = open.length - 1; index > 0; index -= 1) { const candidate = name(open[index]); if (candidate === "dd" || candidate === "dt") return index; if (SPECIAL.has(candidate) && !/^(?:address|div|p)$/.test(candidate)) return -1; } return -1; })();
        if (item > 0) popTo(item);
      }
      closeP();
      if (HEADING.has(tag) && open.length > 1 && HEADING.has(name(current()))) open.pop();
      if (tag === "table" && find("table", SCOPE) > 0 && TABLE_CONTENT.has(name(current()))) popTo(find("table", SCOPE));
      insert(tag, attributes);
      if (tag === "hr") open.pop();
      if ((tag === "pre" || tag === "listing") && source[position] === "\n") position += 1;
      return;
    }
    if (tag === "button") {
      const outer = find("button", SCOPE);
      if (outer > 0) { impliedEnd(); popTo(outer); }
    }
    if (tag === "option" || tag === "optgroup") {
      if (name(current()) === "option") open.pop();
      if (tag === "optgroup" && name(current()) === "optgroup") open.pop();
    }
    if (/^r(?:b|p|t|tc)$/.test(tag) && find("ruby", SCOPE) > 0) impliedEnd(tag === "rp" || tag === "rt" ? "rtc" : "");
    if (tag === "a") {
      const marker = formatting.lastIndexOf(null);
      const earlier = formatting.map((node, index) => index > marker && node !== null && name(node) === "a").lastIndexOf(true);
      if (earlier >= 0) {
        const node = formatting[earlier]!;
        adopt("a");
        formatting = formatting.filter((item) => item !== node);
        if (open.includes(node)) open.splice(open.indexOf(node), 1);
      }
    }
    if (tag === "svg" || tag === "math") {
      reopen();
      insert(tag, attributes.map(([key, value]) => [SVG_NAMES[key] ?? key, value]), tag === "svg" ? SVG : MATHML);
      if (selfClosing) open.pop();
      return;
    }
    if (!/^(?:script|style|link|meta|template|title|base|noframes|param|source|track)$/.test(tag)) reopen();
    const node = insert(tag === "image" ? "img" : tag, attributes);
    if (VOID.has(tag) || tag === "image") open.pop();
    else if (FORMATTING.has(tag)) {
      const same = formatting.slice(formatting.lastIndexOf(null) + 1).filter((item) => name(item!) === tag && JSON.stringify(build.attributes(item!)) === JSON.stringify(attributes));
      if (same.length >= 3) formatting.splice(formatting.indexOf(same[0]), 1);
      formatting.push(node);
    } else if (/^(?:applet|marquee|object|template)$/.test(tag)) formatting.push(null);
    else if (RAW_TEXT.has(tag) || ESCAPABLE.has(tag)) {
      const rest = source.slice(position);
      const closing = tag === "plaintext" ? null : new RegExp(`</${tag}(?=[\\s/>])`, "i").exec(rest);
      const raw = closing ? rest.slice(0, closing.index) : rest;
      const value = ESCAPABLE.has(tag) ? decodeHTML(tag === "textarea" ? raw.replace(/^\n/, "") : raw) : raw;
      if (value) build.append(node, build.text(value));
      position += closing ? raw.length + rest.slice(closing.index).search(/>|$/) + 1 : raw.length;
      open.pop();
    }
  };

  const end = (tag: string) => {
    if (open.length > 1 && !isHtml(current())) {
      for (let index = open.length - 1; index > 0 && !isHtml(open[index]); index -= 1) if (name(open[index]).toLowerCase() === tag) { popTo(index); return; }
      if (tag !== "br" && tag !== "p") { if (find(tag, null) < 0) return; while (open.length > 1 && !isHtml(current())) open.pop(); }
    }
    if (tag === "br") { reopen(); insert("br", []); open.pop(); return; }
    if (tag === "p") {
      if (find("p", BUTTON_SCOPE) < 0) insert("p", []);
      closeP();
      return;
    }
    if (tag === "html" || tag === "body" || tag === "head") return;
    if (tag === "li" || tag === "dd" || tag === "dt") {
      const index = find(tag, tag === "li" ? LIST_SCOPE : SCOPE);
      if (index > 0) popTo(index);
      return;
    }
    if (HEADING.has(tag)) {
      const index = find(HEADING, SCOPE);
      if (index > 0) popTo(index);
      return;
    }
    if (BLOCK_END.has(tag)) {
      const index = find(tag, SCOPE);
      if (index > 0) popTo(index);
      return;
    }
    if (FORMATTING.has(tag)) { if (!adopt(tag)) endOther(tag); return; }
    if (/^(?:applet|marquee|object|template)$/.test(tag)) {
      const index = tag === "template" ? find(tag, null) : find(tag, SCOPE);
      if (index > 0) { popTo(index); clearToMarker(); }
      return;
    }
    if (tag === "td" || tag === "th" || tag === "caption") {
      const index = find(tag, words("table template"));
      if (index > 0) { popTo(index); clearToMarker(); }
      return;
    }
    if (/^(?:table|tr|tbody|thead|tfoot|colgroup)$/.test(tag)) {
      const index = find(tag, tag === "table" ? words("template") : words("table template"));
      if (index > 0) {
        if (find(words("td th caption"), words("table template")) > index) clearToMarker();
        popTo(index);
      }
      return;
    }
    endOther(tag);
  };

  const next = (): Token | null => {
    if (position >= source.length) return null;
    if (source[position] !== "<") {
      const until = source.indexOf("<", position);
      const value = source.slice(position, until < 0 ? undefined : until);
      position += value.length;
      return { kind: "text", value: decodeHTML(value) };
    }
    if (source.startsWith("<!--", position)) {
      const empty = /^<!---?>/.exec(source.slice(position, position + 6));
      if (empty) { position += empty[0].length; return { kind: "comment", value: "" }; }
      const until = source.slice(position + 4).search(/--!?>/);
      const value = until < 0 ? source.slice(position + 4) : source.slice(position + 4, position + 4 + until);
      position = until < 0 ? source.length : position + 4 + until + (source[position + 6 + until] === "!" ? 4 : 3);
      return { kind: "comment", value };
    }
    const tag = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(source.slice(position, position + 200)) ?? (/^<\/?[a-zA-Z]/.test(source.slice(position, position + 3)) ? /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(source.slice(position)) : null);
    if (!tag) {
      if (/^<[!?/]/.test(source.slice(position, position + 2))) {
        if (source.startsWith("</>", position)) { position += 3; return { kind: "text", value: "" }; }
        const until = source.indexOf(">", position);
        const value = source.slice(position + (source[position + 1] === "?" ? 1 : 2), until < 0 ? undefined : until);
        position = until < 0 ? source.length : until + 1;
        // Within a fragment a document type is dropped, everything else of this form is a comment.
        return /^doctype/i.test(value) ? { kind: "text", value: "" } : { kind: "comment", value };
      }
      position += 1;
      return { kind: "text", value: "<" };
    }
    position += tag[0].length;
    const attributes: Array<[string, string]> = [];
    const seen = new Set<string>();
    let slash = false;
    for (;;) {
      const gap = /[\s/]*/y;
      gap.lastIndex = position;
      const skipped = gap.exec(source)![0];
      slash = skipped.endsWith("/");
      if (position + skipped.length >= source.length) { position = source.length; return null; }
      if (source[position + skipped.length] === ">") { position += skipped.length + 1; break; }
      ATTRIBUTE.lastIndex = position;
      const match = ATTRIBUTE.exec(source);
      if (!match) { position = source.length; return null; }
      position = ATTRIBUTE.lastIndex;
      const key = match[1].toLowerCase();
      if (!seen.has(key)) attributes.push([key, decodeHTMLAttribute(match[2] ?? match[3] ?? match[4] ?? "")]);
      seen.add(key);
    }
    const tagName = tag[2].toLowerCase();
    return tag[1] ? { kind: "end", name: tagName } : { kind: "start", name: tagName, attributes, selfClosing: slash };
  };

  for (let token = next(); position < source.length || token; token = next()) {
    if (!token) break;
    if (token.kind === "text") {
      if (token.value.trim() && isHtml(current())) reopen();
      insertText(token.value.replace(/\0/g, ""));
    } else if (token.kind === "comment") build.append(current(), build.comment(token.value));
    else if (token.kind === "start") start(token.name, token.attributes, token.selfClosing);
    else end(token.name);
  }
}
