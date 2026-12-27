import jQueryFor from "jquery";
import browserNames from "./browserNames.json";
import { cssRules } from "../src/originalLayout.ts";
import { createRandom, scriptEpoch, SOUND_ATTRIBUTE, TARGET_ATTRIBUTE, TYPE_IN_ATTRIBUTE, type CardScriptEvent, type CardScriptPage, type CardScriptTurn } from "../src/cardScriptProtocol.ts";
import { HTML, parseHtml, RAW_TEXT, SVG, VOID, type TreeBuilder } from "./htmlParser.ts";
import { matchesSelector, parseSelectors, SelectorSyntaxError, type SelectorNode, unescapeCss } from "./selectors.ts";

/**
 * The page that a card's scripts see. All of it runs inside the interpreter together with the scripts, which may change
 * every part: nothing here protects anything. The machine around it does; this file only decides what scripts find.
 *
 * What a browser offers and this page does not ends the run (`refuse`), so a card is shown whole or without its scripts.
 *
 * A card can listen in on every method, even of a `Map`: what the front may not know, such as the names of the back's
 * pictures, is only ever read as a property of an object without a prototype.
 */
export type Natives = [
  refuse: (what: string) => never,
  /** Runs a classic script, or a module, whose promise it returns. */
  evaluate: (source: string, asModule?: boolean) => unknown,
  microtasks: () => void,
  listen: (moduleSource: (name: string) => string, rejection: (promise: object, reason: unknown, handled: boolean) => void) => void,
];

/** Virtual milliseconds that timers get after each side is shown. */
const SETTLE = 1000;
/** What a card puts off by at most this much is looked for. */
const LATE = 60_000;
/** In that time a chain of timers or an interval gets so many runs; one without an end would use up all steps. */
const LOOP = 1000;
// A card may replace the one it finds.
const { stringify } = JSON;
/** The window of every card, however large the real one is. */
const [WIDTH, HEIGHT] = [1000, 800];
const ORIGIN = "http://127.0.0.1/";
const words = (text: string) => new Set(text.split(" "));
const NAVIGATOR = words("bluetooth canShare clipboard connection credentials deviceMemory geolocation getBattery getGamepads gpu hardwareConcurrency keyboard locks mediaCapabilities mediaDevices mediaSession mimeTypes permissions plugins presentation sendBeacon serial serviceWorker share storage usb userActivation userAgentData vibrate virtualKeyboard wakeLock webdriver xr");
const REFLECTED: Record<string, string> = Object.fromEntries("id title lang dir alt name rel target slot media placeholder pattern hreflang srcset sizes loading decoding kind label srclang accept autocomplete align valign color face summary headers abbr scope content nonce crossOrigin:crossorigin referrerPolicy:referrerpolicy useMap:usemap className:class htmlFor:for accessKey:accesskey bgColor:bgcolor border inputMode:inputmode enterKeyHint:enterkeyhint min max step dateTime:datetime cite data action method role type integrity charset fetchPriority:fetchpriority".split(" ").map((item) => item.split(":")).map(([property, attribute]) => [property, attribute ?? property]));
const BOOLEAN: Record<string, string> = Object.fromEntries("hidden disabled controls loop autoplay open required multiple readOnly:readonly noWrap:nowrap reversed noValidate:novalidate defer inert autofocus isMap:ismap default".split(" ").map((item) => item.split(":")).map(([property, attribute]) => [property, attribute ?? property]));
const NUMERIC: Record<string, [attribute: string, fallback: number]> = { colSpan: ["colspan", 1], rowSpan: ["rowspan", 1], maxLength: ["maxlength", -1], minLength: ["minlength", -1], size: ["size", 20], cols: ["cols", 20], rows: ["rows", 2], start: ["start", 1] };
const ADDRESSES = words("href src poster");
const HANDLERS = words("onclick ondblclick onmousedown onmouseup onmouseover onmouseout onmousemove onmouseenter onmouseleave ontouchstart ontouchend ontouchmove ontouchcancel onkeydown onkeyup onkeypress onchange oninput onload onerror onfocus onblur onsubmit onended onplay onpause onplaying ontimeupdate onloadedmetadata oncanplay oncanplaythrough onloadeddata oncontextmenu onpointerdown onpointerup onpointermove onpointercancel ontoggle onscroll onresize onwheel ondragstart ondragover ondragend ondrop ondragenter ondragleave ondrag onanimationend ontransitionend onselectstart onbeforeunload onunload onhashchange onpopstate onmessage onvolumechange onseeked onseeking onwaiting onstalled onprogress ondurationchange onratechange onabort onpageshow onpagehide onorientationchange onselect onreset oninvalid");
const BLOCK = words("address article aside blockquote body center dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li listing main menu nav ol optgroup option p plaintext pre search section summary ul xmp");
const BOLD = words("b strong th h1 h2 h3 h4 h5 h6");
const MONOSPACE = words("code kbd pre samp tt");
const UNSEEN = words("area base basefont datalist head link meta noembed noframes noscript param rp script style template title");
const names = Object.fromEntries(Object.entries({ element: browserNames.element, svg: browserNames.svg, document: browserNames.document, window: browserNames.window }).map(([key, value]) => [key, words(value)]));
const tagNames = new Map(Object.entries(browserNames.tags as Record<string, string>).map(([tag, value]) => [tag, words(value)]));
/** An empty text would join two nodes that a browser keeps apart. */
const camel = (name: string) => name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
const kebab = (name: string) => name === "cssFloat" ? "float" : name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`).replace(/^(webkit|moz|ms)-/, "-$1-");
const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, "&quot;");

export default function setup(...[refuse, evaluate, microtasks, listen]: Natives) {
  const window = globalThis as any;
  let version = 0;
  let now = scriptEpoch;
  let input: Extract<CardScriptTurn, { question: string }>;
  const media: Record<string, string> = Object.create(null);
  let packaged: Record<string, true> | null = null;
  const errors: string[] = [];
  /** Libraries out of reach. A card without them stands as long as its scripts cope; a failed request is theirs to handle. */
  const offline: string[] = [];
  /** Not for a file that the package itself lacks: Anki would miss it too. */
  const unreachable = (kind: "script" | "module", address: string) => { if (/^(?:[a-z]+:)?\/\//i.test(address)) offline.push(`${kind} ${address}`.slice(0, 80)); };
  const failed = (error: unknown) => { if (errors.length < 20) errors.push(String(error instanceof Error ? `${error.name}: ${error.message}` : error).slice(0, 200)); };
  const NO_NETWORK = "TypeError: Failed to fetch";
  const nothing = () => undefined;
  const unheard = new Map<object, unknown>();
  listen((name) => {
    const file = mediaFile(name);
    const code = file === null ? undefined : input.files[file];
    if (code !== undefined) return code;
    lacks(name);
    unreachable("module", name);
    throw new TypeError(`Failed to fetch dynamically imported module: ${name}`);
  }, (promise, reason, handled) => { if (handled) unheard.delete(promise); else unheard.set(promise, reason); });

  // ---- Observers -------------------------------------------------------------------------------------------------
  interface Observation { observer: MutationObserver; target: Node; options: any }
  let observations: Observation[] = [];
  class MutationObserver {
    records: any[] = [];
    callback: (records: any[], observer: MutationObserver) => void;
    constructor(callback: (records: any[], observer: MutationObserver) => void) { this.callback = callback; }
    observe(target: Node, options: any) {
      observations = observations.filter((item) => item.observer !== this || item.target !== target);
      observations.push({ observer: this, target, options: { ...options, attributes: options.attributes ?? Boolean(options.attributeFilter || options.attributeOldValue), characterData: options.characterData ?? Boolean(options.characterDataOldValue) } });
    }
    disconnect() { observations = observations.filter((item) => item.observer !== this); this.records = []; }
    takeRecords() { const records = this.records; this.records = []; return records; }
  }
  /** While a timer runs: the elements whose text it changes, with the text before. */
  let rewritten: Map<Node, string> | null = null;
  const changed = (target: Node, type: "childList" | "attributes" | "characterData", detail: any = {}) => {
    version += 1;
    const holder = target.nodeType === 1 ? target : target.up;
    const before = detail.oldValue ?? Array.from(detail.removedNodes ?? [], (node: any) => node.textContent).join("");
    if (rewritten && type !== "attributes" && holder && !rewritten.has(holder)) rewritten.set(holder, before);
    if (!observations.length) return;
    const told = new Set<MutationObserver>();
    for (const { observer, target: root, options } of observations) {
      if (!options[type] || told.has(observer) || !(root === target || (options.subtree && root.contains(target)))) continue;
      if (type === "attributes" && options.attributeFilter && !Array.from(options.attributeFilter).includes(detail.attributeName)) continue;
      told.add(observer);
      observer.records.push({ type, target, addedNodes: nodeList([]), removedNodes: nodeList([]), previousSibling: null, nextSibling: null, attributeName: null, attributeNamespace: null, oldValue: null, ...detail });
      if (observer.records.length === 1) Promise.resolve().then(() => { const records = observer.takeRecords(); if (records.length) try { observer.callback(records, observer); } catch (error) { failed(error); } });
    }
  };

  // ---- Lists -----------------------------------------------------------------------------------------------------
  class NodeList {
    [index: number]: Node;
    length = 0;
    item(index: number) { return this[index] ?? null; }
    forEach(callback: (node: Node, index: number, list: NodeList) => void, self?: unknown) { for (let index = 0; index < this.length; index += 1) callback.call(self, this[index], index, this); }
    *entries() { for (let index = 0; index < this.length; index += 1) yield [index, this[index]]; }
    *keys() { for (let index = 0; index < this.length; index += 1) yield index; }
    *values() { for (let index = 0; index < this.length; index += 1) yield this[index]; }
    [Symbol.iterator]() { return this.values(); }
  }
  class HTMLCollection {
    [index: number]: Element;
    item(index: number) { return this[index] ?? null; }
    namedItem(name: string) { return Array.from(this as any).find((node: any) => node.id === name || node.getAttribute("name") === name) ?? null; }
    *[Symbol.iterator]() { for (let index = 0; index < (this as any).length; index += 1) yield this[index]; }
  }
  const nodeList = (nodes: Node[]) => {
    const list = new NodeList();
    for (const node of nodes) list[list.length++] = node;
    Object.defineProperty(list, "length", { enumerable: false });
    return list;
  };
  /** A collection that follows the document, as `getElementsByClassName` and `children` do. */
  const live = (read: () => Node[], type: any = HTMLCollection) => {
    let seen = -1;
    let nodes: Node[] = [];
    const refresh = () => { if (seen !== version) { nodes = read(); seen = version; } return nodes; };
    return new Proxy(Object.create(type.prototype), {
      get(target, key) {
        if (key === "length") return refresh().length;
        if (typeof key === "string" && /^\d+$/.test(key)) return refresh()[Number(key)];
        if (key in type.prototype || typeof key === "symbol") return Reflect.get(target, key);
        return refresh().find((node: any) => node.id === key || node.getAttribute?.("name") === key);
      },
      has: (target, key) => typeof key === "string" && /^\d+$/.test(key) ? Number(key) < refresh().length : key === "length" || key in target,
      ownKeys: () => refresh().map((_node, index) => String(index)),
      getOwnPropertyDescriptor: (_target, key) => typeof key === "string" && /^\d+$/.test(key) && Number(key) < refresh().length ? { value: refresh()[Number(key)], enumerable: true, configurable: true } : undefined,
    });
  };

  // ---- Events ----------------------------------------------------------------------------------------------------
  class Event {
    type: string; bubbles: boolean; cancelable: boolean; composed = false; defaultPrevented = false; isTrusted = false; eventPhase = 0; timeStamp = 0;
    target: any = null; currentTarget: any = null; stopped = 0; path: any[] = [];
    constructor(type: string, options: any = {}) {
      this.type = String(type);
      this.bubbles = Boolean(options?.bubbles);
      this.cancelable = Boolean(options?.cancelable);
      this.timeStamp = now - scriptEpoch;
    }
    get srcElement() { return this.target; }
    get returnValue() { return !this.defaultPrevented; }
    set returnValue(value) { if (!value) this.preventDefault(); }
    get cancelBubble() { return this.stopped > 0; }
    set cancelBubble(value) { if (value) this.stopPropagation(); }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    stopPropagation() { this.stopped = Math.max(1, this.stopped); }
    stopImmediatePropagation() { this.stopped = 2; }
    composedPath() { return this.path; }
    initEvent(type: string, bubbles = false, cancelable = false) { Object.assign(this, { type, bubbles, cancelable }); }
  }
  /** Fields of the events that a card can meet; positions stay 0, as there is no layout. */
  const eventClass = (fields: Record<string, unknown>, base: any = Event): any => class extends base {
    constructor(type: string, options: any = {}) {
      super(type, options);
      for (const [key, value] of Object.entries(fields)) (this as any)[key] = options?.[key] ?? value;
    }
  };
  const CustomEvent = eventClass({ detail: null });
  const UIEvent = eventClass({ view: null, detail: 0 });
  const modifiers = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
  const MouseEvent = eventClass({ ...modifiers, button: 0, buttons: 0, clientX: 0, clientY: 0, screenX: 0, screenY: 0, pageX: 0, pageY: 0, offsetX: 0, offsetY: 0, relatedTarget: null }, UIEvent);
  const KeyboardEvent = eventClass({ ...modifiers, key: "", code: "", keyCode: 0, which: 0, charCode: 0, repeat: false, isComposing: false, location: 0 }, UIEvent);
  const InputEvent = eventClass({ data: null, inputType: "", isComposing: false }, UIEvent);
  const FocusEvent = eventClass({ relatedTarget: null }, UIEvent);

  interface Listener { type: string; callback: any; capture: boolean; once: boolean }
  const listeners = new WeakMap<object, Listener[]>();
  const handlers = new WeakMap<object, Map<string, any>>();
  const addListener = (target: object, type: string, callback: any, options: any) => {
    if (!callback) return;
    const list = listeners.get(target) ?? [];
    listeners.set(target, list);
    const capture = typeof options === "object" && options ? Boolean(options.capture) : Boolean(options);
    if (!list.some((item) => item.type === type && item.callback === callback && item.capture === capture)) list.push({ type: String(type), callback, capture, once: Boolean(options?.once) });
  };
  const removeListener = (target: object, type: string, callback: any, options: any) => {
    const capture = typeof options === "object" && options ? Boolean(options.capture) : Boolean(options);
    const list = listeners.get(target);
    const index = list?.findIndex((item) => item.type === type && item.callback === callback && item.capture === capture) ?? -1;
    if (index >= 0) list!.splice(index, 1);
  };
  /** The function behind `onclick`, from the property or the attribute's text. */
  const handlerOf = (target: any, name: string) => {
    const own = handlers.get(target)?.get(name);
    if (own !== undefined) return own;
    const source = target instanceof Element ? target.getAttribute(name) : null;
    if (source === null) return null;
    let handler: any = null;
    try { handler = new Function("event", `with(document){with(this){${source}\n}}`); } catch (error) { failed(error); }
    setHandler(target, name, handler);
    return handler;
  };
  const setHandler = (target: any, name: string, value: any) => {
    const map = handlers.get(target) ?? new Map();
    handlers.set(target, map);
    map.set(name, value === undefined || (typeof value !== "function" && typeof value !== "object") ? null : value);
    if (name === "onload" && target instanceof HTMLImageElement) target.expect();
  };
  const dispatch = (target: any, event: Event) => {
    event.target = target;
    event.stopped = 0;
    const path: any[] = [];
    for (let node = target; node; node = node instanceof Node ? node.parentNode ?? (node === document && event.type !== "load" ? window : null) : null) path.push(node);
    event.path = path;
    const call = (node: any, capture: boolean) => {
      event.currentTarget = node;
      if (!capture) {
        const handler = handlerOf(node, `on${event.type}`);
        if (typeof handler === "function") try { if (handler.call(node, event) === false) event.preventDefault(); } catch (error) { failed(error); }
      }
      for (const listener of [...listeners.get(node) ?? []]) {
        if (listener.type !== event.type || listener.capture !== capture || event.stopped > 1) continue;
        if (listener.once) removeListener(node, listener.type, listener.callback, listener.capture);
        try { if (typeof listener.callback === "function") listener.callback.call(node, event); else listener.callback.handleEvent(event); } catch (error) { failed(error); }
      }
    };
    window.event = event;
    for (let index = path.length - 1; index >= 0 && !event.stopped; index -= 1) call(path[index], true);
    for (let index = 0; index < path.length && !event.stopped && (index === 0 || event.bubbles); index += 1) call(path[index], false);
    window.event = undefined;
    event.currentTarget = null;
    return !event.defaultPrevented;
  };
  class EventTarget {
    addEventListener(type: string, callback: any, options?: any) { addListener(this, type, callback, options); if (type === "load" && (this as any) instanceof HTMLImageElement) (this as any).expect(); }
    removeEventListener(type: string, callback: any, options?: any) { removeListener(this, type, callback, options); }
    dispatchEvent(event: Event) { return dispatch(this, event); }
  }
  // The end of every node's prototype chain: a name that a browser knows there and nothing above defined.
  const refuseUnknown = (receiver: any, key: string) => {
    // Prototypes come here too and hold no node.
    if (!(receiver instanceof Node) || !Object.hasOwn(receiver, "nodeType")) return;
    if (receiver instanceof Element) {
      const { localName, namespaceURI } = receiver;
      if (names.element.has(key)) refuse(`element.${key}`);
      if ((namespaceURI === SVG ? names.svg : tagNames.get(/^h\d$/.test(localName) ? "h1" : localName))?.has(key)) refuse(`${localName}.${key}`);
    }
    if ((receiver.nodeType === 9 || Object.hasOwn(receiver, "documentElement")) && names.document.has(key)) refuse(`document.${key}`);
  };
  const unknownMembers = new Proxy(Object.create(Object.prototype), {
    get(target, key, receiver) {
      if (typeof key === "string" && !(key in Object.prototype)) {
        if (HANDLERS.has(key) && receiver instanceof EventTarget) return handlerOf(receiver, key);
        refuseUnknown(receiver, key);
      }
      return Reflect.get(target, key, receiver);
    },
    set(target, key, value, receiver) {
      if (typeof key === "string" && HANDLERS.has(key) && receiver instanceof EventTarget) { setHandler(receiver, key, value); return true; }
      if (typeof key === "string") refuseUnknown(receiver, key);
      return Reflect.set(target, key, value, receiver);
    },
  });
  Object.setPrototypeOf(EventTarget.prototype, unknownMembers);
  /** The end of the prototype chain of something that is only partly there: the listed rest ends the run. */
  const missing = (what: string, members: string) => {
    const known = words(members);
    return new Proxy(Object.create(Object.prototype), { get: (target, key, receiver) => typeof key === "string" && known.has(key) ? refuse(`${what}.${key}`) : Reflect.get(target, key, receiver) });
  };

  // ---- Nodes -----------------------------------------------------------------------------------------------------
  class Node extends EventTarget {
    static ELEMENT_NODE = 1; static TEXT_NODE = 3; static COMMENT_NODE = 8; static DOCUMENT_NODE = 9; static DOCUMENT_FRAGMENT_NODE = 11;
    static DOCUMENT_POSITION_PRECEDING = 2; static DOCUMENT_POSITION_FOLLOWING = 4; static DOCUMENT_POSITION_CONTAINS = 8; static DOCUMENT_POSITION_CONTAINED_BY = 16;
    declare nodeType: number;
    declare kids: Node[];
    declare up: Node | null;
    declare list: any;
    constructor(type: number) {
      super();
      for (const [key, value] of [["nodeType", type], ["kids", []], ["up", null], ["list", null]] as const) Object.defineProperty(this, key, { value, writable: true, enumerable: false, configurable: true });
    }
    get parentNode(): any { return this.up; }
    get parentElement(): any { return this.up instanceof Element ? this.up : null; }
    get childNodes(): any { return this.list ??= live(() => this.kids, NodeList); }
    get firstChild(): any { return this.kids[0] ?? null; }
    get lastChild(): any { return this.kids.at(-1) ?? null; }
    beside(step: number, elements: boolean): any {
      if (!this.up) return null;
      const all = this.up.kids;
      for (let index = all.indexOf(this) + step; index >= 0 && index < all.length; index += step) if (!elements || all[index].nodeType === 1) return all[index];
      return null;
    }
    get nextSibling() { return this.beside(1, false); }
    get previousSibling() { return this.beside(-1, false); }
    get ownerDocument(): any { return this === (document as Node) ? null : document; }
    get isConnected(): boolean { let node: Node | null = this; while (node && node !== document) node = node.up; return Boolean(node); }
    get baseURI() { return ORIGIN; }
    get nodeName(): string { return "#document-fragment"; }
    get nodeValue(): string | null { return null; }
    set nodeValue(_value) { /* Only texts and comments have one. */ }
    get textContent(): string | null {
      let text = "";
      const walk = (node: Node) => { for (const child of node.kids) if (child instanceof CharacterData) { if (child.nodeType === 3) text += child.data; } else walk(child); };
      walk(this);
      return text;
    }
    set textContent(value: string | null) { this.replaceKids(value === null || value === "" ? [] : [new Text(String(value))]); }
    hasChildNodes() { return this.kids.length > 0; }
    contains(other: Node | null) { for (let node = other; node; node = node.up) if (node === this) return true; return false; }
    getRootNode() { let node: Node = this; while (node.up) node = node.up; return node; }
    isSameNode(other: Node) { return this === other; }
    isEqualNode(other: Node | null) { return Boolean(other) && this.nodeType === other!.nodeType && markup(this) === markup(other!); }
    compareDocumentPosition(other: Node) {
      if (other === this) return 0;
      if (this.contains(other)) return 20;
      if (other.contains(this)) return 10;
      const chain = (node: Node | null) => { const path: Node[] = []; for (; node; node = node.up) path.unshift(node); return path; };
      const [left, right] = [chain(this), chain(other)];
      if (left[0] !== right[0]) return 35;
      const at = left.findIndex((node, index) => node !== right[index]);
      return left[at - 1].kids.indexOf(left[at]) < left[at - 1].kids.indexOf(right[at]) ? 4 : 2;
    }
    /** Puts nodes before `before`; a fragment gives its children. */
    place(nodes: Node[], before: Node | null) {
      const items = nodes.flatMap((node) => node instanceof DocumentFragment ? [...node.kids] : [node]);
      for (const item of items) {
        if (item.contains(this)) throw new DOMException("The new child element contains the parent.", "HierarchyRequestError");
        if (item === before) before = item.nextSibling;
        item.detach();
      }
      const at = before ? this.kids.indexOf(before) : this.kids.length;
      this.kids.splice(at, 0, ...items);
      for (const item of items) item.up = this;
      if (items.length) changed(this, "childList", { addedNodes: nodeList(items), previousSibling: this.kids[at - 1] ?? null, nextSibling: before });
      if (items.length && this.isConnected) for (const item of items) entered(item);
    }
    detach() {
      const parent = this.up;
      if (!parent) return;
      parent.kids.splice(parent.kids.indexOf(this), 1);
      this.up = null;
      changed(parent, "childList", { removedNodes: nodeList([this]) });
    }
    replaceKids(nodes: Node[]) {
      const removed = this.kids;
      for (const node of removed) node.up = null;
      this.kids = [];
      if (removed.length) changed(this, "childList", { removedNodes: nodeList(removed) });
      if (nodes.length) this.place(nodes, null);
    }
    child(node: unknown): Node {
      if (!(node instanceof Node)) throw new TypeError("parameter 1 is not of type 'Node'.");
      return node;
    }
    appendChild(node: any) { this.place([this.child(node)], null); return node; }
    insertBefore(node: any, before: any) {
      if (before && before.up !== this) throw new DOMException("The node before which the new node is to be inserted is not a child of this node.", "NotFoundError");
      this.place([this.child(node)], before ?? null);
      return node;
    }
    removeChild(node: any) {
      if (this.child(node).up !== this) throw new DOMException("The node to be removed is not a child of this node.", "NotFoundError");
      node.detach();
      return node;
    }
    replaceChild(node: any, old: any) {
      if (this.child(old).up !== this) throw new DOMException("The node to be replaced is not a child of this node.", "NotFoundError");
      const next = old.nextSibling;
      old.detach();
      this.place([this.child(node)], next === node ? node.nextSibling : next);
      return old;
    }
    normalize() {
      for (const node of [...this.kids]) {
        if (!(node instanceof Text)) { node.normalize(); continue; }
        const previous = node.previousSibling;
        if (previous instanceof Text) previous.data += node.data;
        if (previous instanceof Text || !node.data) node.detach();
      }
    }
    cloneNode(deep = false): any {
      const copy = this.copy();
      if (deep) for (const node of this.kids) { const child = node.cloneNode(true); child.up = copy; copy.kids.push(child); }
      return copy;
    }
    copy(): Node { return new Node(this.nodeType); }
  }
  for (const [key, value] of Object.entries({ ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 })) Object.defineProperty(Node.prototype, key, { value });
  const nodesOf = (items: unknown[]) => items.map((item) => item instanceof Node ? item : new Text(String(item)));

  /** What elements, fragments and the document share about their children. */
  class ParentNode extends Node {
    get children(): any { return live(() => this.kids.filter((node) => node.nodeType === 1)); }
    get childElementCount() { return this.kids.filter((node) => node.nodeType === 1).length; }
    get firstElementChild(): any { return this.kids.find((node) => node.nodeType === 1) ?? null; }
    get lastElementChild(): any { return this.kids.filter((node) => node.nodeType === 1).at(-1) ?? null; }
    append(...items: unknown[]) { this.place(nodesOf(items), null); }
    prepend(...items: unknown[]) { this.place(nodesOf(items), this.firstChild); }
    replaceChildren(...items: unknown[]) { this.replaceKids(nodesOf(items)); }
    *descendants(): Generator<any> { for (const node of [...this.kids]) if (node instanceof Element) { yield node; yield* node.descendants(); } }
    querySelector(source: string): any {
      const selectors = parse(source);
      for (const node of this.descendants()) if (selectors.some((selector) => matchesSelector(selector, node, this as any))) return node;
      return null;
    }
    querySelectorAll(source: string): any {
      const selectors = parse(source);
      return nodeList([...this.descendants()].filter((node) => selectors.some((selector) => matchesSelector(selector, node, this as any))));
    }
    getElementsByTagName(name: string): any { const wanted = String(name).toLowerCase(); return live(() => [...this.descendants()].filter((node) => wanted === "*" || node.localName.toLowerCase() === wanted)); }
    getElementsByClassName(value: string): any {
      const wanted = String(value).split(/\s+/).filter(Boolean);
      return live(() => wanted.length ? [...this.descendants()].filter((node) => { const own = (node.getAttribute("class") ?? "").split(/\s+/); return wanted.every((name) => own.includes(name)); }) : []);
    }
  }
  const parse = (source: unknown) => {
    try { return parseSelectors(String(source), refuse).filter((selector) => !selector.pseudoElement); } catch (error) {
      if (error instanceof SelectorSyntaxError) throw new DOMException(error.message, "SyntaxError");
      throw error;
    }
  };

  /** A stretch of the document between two points; it does not follow later changes. */
  class Range {
    startContainer: any = document; startOffset = 0; endContainer: any = document; endOffset = 0;
    get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
    get commonAncestorContainer(): any { let node = this.startContainer; while (!node.contains(this.endContainer)) node = node.parentNode; return node; }
    /** Whether the first point stands after the second. */
    private after(node: any, offset: number, other: any, at: number): boolean {
      if (node === other) return offset > at;
      const path = (inner: any, index: number) => { const steps = [index]; for (let step = inner; step.up; step = step.up) steps.unshift(step.up.kids.indexOf(step)); return steps; };
      const [one, two] = [path(node, offset), path(other, at)];
      for (let level = 0; level < Math.min(one.length, two.length); level += 1) if (one[level] !== two[level]) return one[level] > two[level];
      return one.length > two.length;
    }
    setStart(node: any, offset: number) { Object.assign(this, { startContainer: node, startOffset: offset }); if (this.after(node, offset, this.endContainer, this.endOffset) || node.getRootNode() !== this.endContainer.getRootNode()) this.collapse(true); }
    setEnd(node: any, offset: number) { Object.assign(this, { endContainer: node, endOffset: offset }); if (this.after(this.startContainer, this.startOffset, node, offset) || node.getRootNode() !== this.startContainer.getRootNode()) this.collapse(false); }
    setStartBefore(node: any) { this.setStart(node.up, node.up.kids.indexOf(node)); }
    setStartAfter(node: any) { this.setStart(node.up, node.up.kids.indexOf(node) + 1); }
    setEndBefore(node: any) { this.setEnd(node.up, node.up.kids.indexOf(node)); }
    setEndAfter(node: any) { this.setEnd(node.up, node.up.kids.indexOf(node) + 1); }
    selectNode(node: any) { this.setStartBefore(node); this.setEndAfter(node); }
    selectNodeContents(node: any) { Object.assign(this, { startContainer: node, startOffset: 0, endContainer: node, endOffset: node instanceof CharacterData ? node.length : node.kids.length }); }
    collapse(toStart = false) { if (toStart) Object.assign(this, { endContainer: this.startContainer, endOffset: this.startOffset }); else Object.assign(this, { startContainer: this.endContainer, startOffset: this.endOffset }); }
    cloneRange() { return Object.assign(new Range(), this); }
    detach() { /* Without effect, as in browsers. */ }
    /** A copy of `node` with what lies between the points; null stands for its own edge. */
    private part(node: any, start: boolean, end: boolean, remove: boolean): any {
      const copy = node.copy();
      if (node instanceof CharacterData) {
        const [from, to] = [start ? this.startOffset : 0, end ? this.endOffset : node.length];
        copy.value = node.value.slice(from, to);
        if (remove) node.data = node.value.slice(0, from) + node.value.slice(to);
        return copy;
      }
      const holding = (inner: any) => { while (inner.up !== node) inner = inner.up; return node.kids.indexOf(inner); };
      const [startsHere, endsHere] = [start && this.startContainer === node, end && this.endContainer === node];
      const from = !start ? 0 : startsHere ? this.startOffset : holding(this.startContainer);
      const to = !end ? node.kids.length : endsHere ? this.endOffset : holding(this.endContainer) + 1;
      for (const [index, child] of node.kids.slice(from, to).entries()) {
        const [cutStart, cutEnd] = [start && !startsHere && index === 0, end && !endsHere && index === to - from - 1];
        copy.append(cutStart || cutEnd ? this.part(child, cutStart, cutEnd, remove) : remove ? child : child.cloneNode(true));
      }
      return copy;
    }
    private contents(remove: boolean) {
      const fragment = new DocumentFragment();
      const node = this.commonAncestorContainer;
      const copy = this.part(node, true, true, remove);
      fragment.append(...(node instanceof CharacterData ? [copy] : [...copy.kids]));
      if (remove) this.collapse(true);
      return fragment;
    }
    cloneContents() { return this.contents(false); }
    extractContents() { return this.contents(true); }
    deleteContents() { this.contents(true); }
    insertNode(node: any) {
      const at = this.startContainer;
      if (at instanceof Text) at.up!.insertBefore(node, this.startOffset ? at.splitText(this.startOffset) : at);
      else at.insertBefore(node, at.kids[this.startOffset] ?? null);
    }
    surroundContents(node: any) { node.replaceChildren(this.extractContents()); this.insertNode(node); }
    createContextualFragment(html: string) { const holder = document.createElement("div"); holder.innerHTML = html; const fragment = new DocumentFragment(); fragment.append(...holder.kids); return fragment; }
    toString() { return this.cloneContents().textContent ?? ""; }
  }

  Object.setPrototypeOf(Range.prototype, missing("range", "getBoundingClientRect getClientRects comparePoint compareBoundaryPoints intersectsNode isPointInRange"));

  class CharacterData extends Node {
    declare value: string;
    constructor(type: number, value: string) { super(type); Object.defineProperty(this, "value", { value, writable: true, enumerable: false }); }
    get data() { return this.value; }
    set data(value: string) { const oldValue = this.value; this.value = String(value ?? ""); changed(this, "characterData", { oldValue }); }
    get nodeValue() { return this.value; }
    set nodeValue(value) { this.data = value; }
    get textContent() { return this.value; }
    set textContent(value) { this.data = value; }
    get length() { return this.value.length; }
    get nextElementSibling() { return this.beside(1, true); }
    get previousElementSibling() { return this.beside(-1, true); }
    substringData(start: number, count: number) { return this.value.substr(start, count); }
    appendData(value: string) { this.data += value; }
    insertData(at: number, value: string) { this.data = this.value.slice(0, at) + value + this.value.slice(at); }
    deleteData(at: number, count: number) { this.data = this.value.slice(0, at) + this.value.slice(at + count); }
    replaceData(at: number, count: number, value: string) { this.data = this.value.slice(0, at) + value + this.value.slice(at + count); }
    remove() { this.detach(); }
    before(...items: unknown[]) { this.up?.place(nodesOf(items), this); }
    after(...items: unknown[]) { this.up?.place(nodesOf(items), this.nextSibling); }
    replaceWith(...items: unknown[]) { const parent = this.up; const next = this.nextSibling; if (!parent) return; this.detach(); parent.place(nodesOf(items), next); }
  }
  class Text extends CharacterData {
    constructor(value: unknown = "") { super(3, String(value)); }
    get nodeName() { return "#text"; }
    get wholeText() { let node: Node = this; while (node.previousSibling instanceof Text) node = node.previousSibling; let text = ""; for (let part: any = node; part instanceof Text; part = part.nextSibling) text += part.data; return text; }
    splitText(at: number) { const rest = new Text(this.value.slice(at)); this.data = this.value.slice(0, at); this.up?.place([rest], this.nextSibling); return rest; }
    copy() { return new Text(this.value); }
  }
  class Comment extends CharacterData {
    constructor(value: unknown = "") { super(8, String(value)); }
    get nodeName() { return "#comment"; }
    copy() { return new Comment(this.value); }
  }
  class DocumentFragment extends ParentNode {
    constructor() { super(11); }
    getElementById(id: string) { for (const node of this.descendants()) if (node.getAttribute("id") === String(id)) return node; return null; }
    copy() { return new DocumentFragment(); }
  }

  // ---- Styles ----------------------------------------------------------------------------------------------------
  const declarations = (text: string) => {
    const map = new Map<string, string>();
    // Semicolons inside quotes and brackets, as in `url(data:…;base64,…)`, do not end a declaration.
    for (const part of text.match(/(?:[^;"'(]|"[^"]*"|'[^']*'|\([^)]*\)|["'(])+/g) ?? []) {
      const colon = part.indexOf(":");
      const name = part.slice(0, colon).trim();
      const value = part.slice(colon + 1).trim();
      if (colon > 0 && value) { map.delete(name); map.set(name.startsWith("--") ? name : name.toLowerCase(), value); }
    }
    return map;
  };
  const LENGTH = /^(?:(?:min-|max-)?(?:width|height)|top|left|right|bottom|(?:margin|padding)(?:-\w+)?|font-size|border-radius|gap|letter-spacing)$/;
  const styleOf = (element: Element) => {
    const read = () => declarations(element.getAttribute("style") ?? "");
    const write = (map: Map<string, string>) => element.setAttribute("style", [...map].map(([name, value]) => `${name}: ${value};`).join(" "));
    const get = (name: string) => (read().get(name) ?? "").replace(/\s*!\s*important$/i, "");
    const set = (name: string, raw: unknown, important = false) => {
      const value = raw === null ? "" : String(raw).trim();
      const map = read();
      if (!value) { if (map.delete(name)) write(map); return; }
      // What a browser takes for no value of the property it leaves as it was.
      if (/undefined|\bNaN/.test(value) || /[;{}]/.test(value.replace(/"[^"]*"|'[^']*'|\([^()]*\)/g, "")) || (LENGTH.test(name) && /^-?(?!0+(?:\.0+)?$)[\d.]+$/.test(value))) return;
      map.set(name, value + (important ? " !important" : ""));
      write(map);
    };
    const methods: Record<string, unknown> = {
      setProperty: (name: string, value: unknown, priority = "") => set(name.startsWith("--") ? name : name.toLowerCase(), value, priority === "important"),
      getPropertyValue: (name: string) => get(name.startsWith("--") ? name : name.toLowerCase()),
      getPropertyPriority: (name: string) => /!\s*important$/i.test(read().get(name) ?? "") ? "important" : "",
      removeProperty: (name: string) => { const old = get(name); set(name, ""); return old; },
      item: (index: number) => [...read().keys()][index] ?? "",
    };
    return new Proxy({} as any, {
      get: (_target, key) => typeof key === "symbol" ? undefined : key === "cssText" ? [...read()].map(([name, value]) => `${name}: ${value};`).join(" ") : key === "length" ? read().size : /^\d+$/.test(key) ? [...read().keys()][Number(key)] : methods[key] ?? (key in Object.prototype ? (Object.prototype as any)[key] : get(kebab(key))),
      set(_target, key, value) { if (key === "cssText") write(declarations(String(value))); else if (typeof key === "string") set(kebab(key), value); return true; },
      has: (_target, key) => typeof key === "string" && /^[a-z][a-zA-Z-]+$/.test(key),
    });
  };

  // The cascade, for the properties whose value needs no layout.
  interface Rule { selectors: ReturnType<typeof parseSelectors>; declarations: Map<string, string> }
  let rules: { version: number; css: string; list: Rule[] } = { version: -1, css: "", list: [] };
  const sheet = () => {
    if (rules.version === version) return rules.list;
    const css = [input.css, ...[...document.descendants()].filter((node) => node.localName === "style").map((node) => node.textContent)].join("\n");
    // Most changes leave the styles as they are.
    rules = { version, css, list: css === rules.css ? rules.list : cssRules(css).filter(({ selector, within }) => !within && !selector.startsWith("@")).flatMap(({ selector, body }) => {
      try { return [{ selectors: parseSelectors(selector, (() => { throw new SelectorSyntaxError(selector); }) as never), declarations: declarations(body) }]; } catch { return []; }
    }) };
    return rules.list;
  };
  const INHERITED = /^(?:--|visibility$|color$|font|text-align$|white-space$|direction$|cursor$|list-style|line-height$|letter-spacing$)/;
  const computed = (element: any, name: string, inherits = true): string => {
    let best = "";
    let rank = -1;
    const consider = (value: string | undefined, specificity: number) => {
      if (value === undefined) return;
      const important = /!\s*important$/i.test(value);
      const own = specificity + (important ? 1e12 : 0);
      if (own >= rank) { rank = own; best = value.replace(/\s*!\s*important$/i, ""); }
    };
    for (const rule of sheet()) {
      const value = rule.declarations.get(name);
      if (value === undefined) continue;
      for (const selector of rule.selectors) if (!selector.pseudoElement && matchesSelector(selector, element, null)) consider(value, selector.specificity);
    }
    consider(declarations(element.getAttribute("style") ?? "").get(name), 1e9);
    if (/var\(/.test(best)) best = best.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_match, variable: string, fallback = "") => computed(element, variable) || fallback.trim());
    if (best && !/^(?:inherit|unset|initial|revert)$/.test(best)) return best;
    if (!inherits) return "";
    if (name === "font-weight" && BOLD.has(element.localName)) return "700";
    if (name === "font-family" && MONOSPACE.has(element.localName)) return "monospace";
    if ((best === "inherit" || INHERITED.test(name)) && element.parentElement) return computed(element.parentElement, name);
    if (name === "display") return element.getAttribute("hidden") !== null || UNSEEN.has(element.localName) ? "none" : BLOCK.has(element.localName) ? element.localName === "li" ? "list-item" : "block" : ({ table: "table", tr: "table-row", td: "table-cell", th: "table-cell", tbody: "table-row-group", button: "inline-block", input: "inline-block", select: "inline-block", textarea: "inline-block" } as Record<string, string>)[element.localName] ?? "inline";
    if (name.startsWith("--")) return "";
    const initial = ({ visibility: "visible", opacity: "1", position: "static", float: "none", "pointer-events": "auto", "white-space": "normal", direction: "ltr", "text-align": "start", "z-index": "auto", "animation-name": "none", content: "normal", "font-weight": "400", "font-family": '"Times New Roman"' } as Record<string, string>)[name];
    return initial ?? refuse(`getComputedStyle ${name}`);
  };
  const fontWeight = (element: any): string => {
    const value = computed(element, "font-weight");
    return ({ normal: "400", bold: "700" } as Record<string, string>)[value] ?? (/^\d+$/.test(value) ? value : refuse(`font-weight ${value}`));
  };
  /** Pixels of the text; sizes that follow the window end the run. */
  const fontSize = (element: any): number => {
    const parent = () => element.parentElement ? fontSize(element.parentElement) : 16;
    const value = computed(element, "font-size", false);
    const [, number, unit] = /^([\d.]+)(px|em|rem|%|pt)$/.exec(value) ?? [];
    if (!value) return parent();
    if (!unit) return ({ small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32, "x-small": 10, "xx-small": 9 } as Record<string, number>)[value] ?? refuse(`font-size ${value}`);
    return Number(number) * (unit === "px" ? 1 : unit === "pt" ? 4 / 3 : unit === "rem" ? (element.localName === "html" ? 16 : fontSize(document.documentElement)) : unit === "%" ? parent() / 100 : parent());
  };
  /** Values that are the same however wide the card is. */
  const LAYOUT_FREE = /^(?:display|visibility|opacity|position|float|pointer-events|white-space|direction|text-align|z-index|animation-name|font-family)$/;
  const getComputedStyle = (element: any, pseudo?: string | null) => {
    if (pseudo) refuse("getComputedStyle pseudo");
    if (!(element instanceof Element)) throw new TypeError("parameter 1 is not of type 'Element'.");
    const read = (name: string) => {
      if (/^font-(?:size|weight|family)$/.test(name)) for (let node = element; node instanceof Element; node = node.parentElement) if (computed(node, "font", false)) refuse("getComputedStyle font");
      if (name === "font-size") return `${fontSize(element)}px`;
      if (name === "font-weight") return fontWeight(element);
      if (!name.startsWith("--") && !LAYOUT_FREE.test(name)) refuse(`getComputedStyle ${name}`);
      const value = computed(element, name);
      return name === "display" && value !== "none" && !element.isConnected ? "" : value;
    };
    return new Proxy({} as any, { get: (_target, key) => typeof key === "symbol" ? undefined : key === "getPropertyValue" ? (name: string) => read(String(name)) : key in Object.prototype ? (Object.prototype as any)[key] : read(kebab(key)) });
  };
  /** An estimate from the usual widths of a sans-serif font: no two devices agree on the exact one. */
  const textWidth = (text: string, font: string) => {
    const [, pixels] = /(?:^|\s)([\d.]+)px\b/.exec(font) ?? refuse(`canvas font ${font}`);
    let width = 0;
    for (const character of text) width += /[\s.,:;!'|ijlIft()[\]/\\]/.test(character) ? .28 : /[•·"*r°-]/.test(character) ? .35 : /[mwMW@%]/.test(character) ? .87 : /[A-Z&]/.test(character) ? .69 : character < "\u2000" || /[–‘’“”€]/.test(character) ? .55 : 1;
    return width * Number(pixels);
  };
  const isRendered = (element: any): boolean => { for (let node = element; node instanceof Element; node = node.parentElement) if (computed(node, "display") === "none") return false; return true; };

  // ---- Elements --------------------------------------------------------------------------------------------------
  const tokenList = (element: Element, attribute: string) => {
    const read = () => [...new Set((element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean))];
    const write = (tokens: string[]) => element.setAttribute(attribute, tokens.join(" "));
    const check = (token: unknown) => {
      const text = String(token);
      if (!text) throw new DOMException("The token provided must not be empty.", "SyntaxError");
      if (/\s/.test(text)) throw new DOMException(`The token provided ('${text}') contains HTML space characters, which are not valid in tokens.`, "InvalidCharacterError");
      return text;
    };
    const methods: any = {
      add: (...tokens: unknown[]) => write([...new Set([...read(), ...tokens.map(check)])]),
      remove: (...tokens: unknown[]) => { const gone = tokens.map(check); if (element.getAttribute(attribute) !== null) write(read().filter((token) => !gone.includes(token))); },
      toggle: (token: unknown, force?: boolean) => { const has = read().includes(check(token)); const want = force === undefined ? !has : Boolean(force); if (want !== has) methods[want ? "add" : "remove"](token); return want; },
      contains: (token: unknown) => read().includes(String(token)),
      replace: (old: unknown, token: unknown) => { const tokens = read(); const at = tokens.indexOf(check(old)); check(token); if (at >= 0) { tokens[at] = String(token); write([...new Set(tokens)]); } return at >= 0; },
      item: (index: number) => read()[index] ?? null,
      forEach: (callback: any, self?: unknown) => read().forEach(callback, self),
      entries: () => read().entries(), keys: () => read().keys(), values: () => read().values(),
      toString: () => element.getAttribute(attribute) ?? "",
      [Symbol.iterator]: () => read()[Symbol.iterator](),
    };
    return new Proxy(methods, {
      get: (_target, key) => key === "length" ? read().length : key === "value" ? element.getAttribute(attribute) ?? "" : typeof key === "string" && /^\d+$/.test(key) ? read()[Number(key)] : methods[key],
      set: (_target, key, value) => { if (key === "value") element.setAttribute(attribute, String(value)); return true; },
    });
  };
  const address = (value: string) => /^[a-z][a-z\d+.-]*:/i.test(value) ? value.trim() : value.startsWith("//") ? `http:${value}` : value ? ORIGIN + (value.startsWith("#") ? "" : "") + value.trim().replace(/^\.?\//, "").replace(/ /g, "%20") : ORIGIN;

  class Element extends ParentNode {
    declare localName: string; declare namespaceURI: string; declare held: Map<string, string>; declare parts: Record<string, any>;
    constructor(name: string, namespace: string) {
      super(1);
      for (const [key, value] of [["localName", name], ["namespaceURI", namespace], ["held", new Map()], ["parts", {}]] as const) Object.defineProperty(this, key, { value, writable: true, enumerable: false });
    }
    get tagName() { return this.namespaceURI === HTML ? this.localName.toUpperCase() : this.localName; }
    get nodeName() { return this.tagName; }
    get prefix() { return null; }
    get attributes(): any {
      const all = [...this.held].map(([name, value]) => ({ name, get value() { return value; }, set value(next) { this.ownerElement.setAttribute(name, next); }, localName: name, nodeName: name, nodeValue: value, specified: true, ownerElement: this }));
      return Object.assign(all, { getNamedItem: (name: string) => all.find((item) => item.name === name) ?? null, item: (index: number) => all[index] ?? null, removeNamedItem: (name: string) => this.removeAttribute(name) });
    }
    key(name: unknown) { return this.namespaceURI === HTML ? String(name).toLowerCase() : String(name); }
    getAttribute(name: string) { return this.held.get(this.key(name)) ?? null; }
    getAttributeNode(name: string) { return this.attributes.getNamedItem(this.key(name)); }
    getAttributeNS(_namespace: string | null, name: string) { return this.held.get(name) ?? this.held.get(`xlink:${name}`) ?? null; }
    hasAttribute(name: string) { return this.held.has(this.key(name)); }
    hasAttributes() { return this.held.size > 0; }
    getAttributeNames() { return [...this.held.keys()]; }
    setAttribute(name: string, value: unknown) {
      const key = this.key(name);
      if (!/^[^\s"'<>/=\0]+$/.test(key)) throw new DOMException(`Failed to execute 'setAttribute': '${key}' is not a valid attribute name.`, "InvalidCharacterError");
      const oldValue = this.held.get(key) ?? null;
      this.held.set(key, String(value));
      if (key.startsWith("on")) handlers.get(this)?.delete(key);
      changed(this, "attributes", { attributeName: key, oldValue });
      this.updated(key);
    }
    setAttributeNS(_namespace: string | null, name: string, value: unknown) { this.setAttribute(name, value); }
    removeAttribute(name: string) {
      const key = this.key(name);
      const oldValue = this.held.get(key);
      if (oldValue === undefined) return;
      this.held.delete(key);
      if (key.startsWith("on")) handlers.get(this)?.delete(key);
      changed(this, "attributes", { attributeName: key, oldValue });
    }
    removeAttributeNS(_namespace: string | null, name: string) { this.removeAttribute(name); }
    toggleAttribute(name: string, force?: boolean) { const want = force ?? !this.hasAttribute(name); if (want) { if (!this.hasAttribute(name)) this.setAttribute(name, ""); } else this.removeAttribute(name); return want; }
    /** After an attribute was set. */
    updated(_name: string) { /* Images and scripts act on their address. */ }
    get id() { return this.getAttribute("id") ?? ""; }
    set id(value) { this.setAttribute("id", value); }
    /** `attachShadow` ends the run, so no element has one. */
    get shadowRoot() { return null; }
    get classList(): any { return this.parts.classList ??= tokenList(this, "class"); }
    set classList(value: any) { this.setAttribute("class", value); }
    get nextElementSibling() { return this.beside(1, true); }
    get previousElementSibling() { return this.beside(-1, true); }
    get innerHTML() { return this.kids.map((node) => markup(node, this)).join(""); }
    set innerHTML(value) { this.replaceKids(parsed(value === null ? "" : String(value), this)); }
    get outerHTML() { return markup(this); }
    set outerHTML(value) { if (this.up instanceof Element || this.up instanceof DocumentFragment) this.replaceWith(...parsed(String(value), this.up instanceof Element ? this.up : new Element("body", HTML))); }
    insertAdjacentHTML(where: string, html: string) { this.insertAdjacent(where, parsed(String(html), /^(?:before|after)(?:begin|end)$/i.test(where) && !/^(?:beforebegin|afterend)$/i.test(where) ? this : this.parentElement ?? this)); }
    insertAdjacentElement(where: string, element: any) { this.insertAdjacent(where, [element]); return element; }
    insertAdjacentText(where: string, text: string) { this.insertAdjacent(where, [new Text(text)]); }
    insertAdjacent(where: string, nodes: Node[]) {
      switch (String(where).toLowerCase()) {
        case "beforebegin": this.up?.place(nodes, this); break;
        case "afterbegin": this.place(nodes, this.firstChild); break;
        case "beforeend": this.place(nodes, null); break;
        case "afterend": this.up?.place(nodes, this.nextSibling); break;
        default: throw new DOMException(`The value provided ('${where}') is not one of 'beforebegin', 'afterbegin', 'beforeend', or 'afterend'.`, "SyntaxError");
      }
    }
    matches(source: string) { return parse(source).some((selector) => matchesSelector(selector, this as unknown as SelectorNode, null)); }
    webkitMatchesSelector(source: string) { return this.matches(source); }
    closest(source: string): any { const selectors = parse(source); for (let node: any = this; node instanceof Element; node = node.parentElement) if (selectors.some((selector) => matchesSelector(selector, node as any, null))) return node; return null; }
    remove() { this.detach(); }
    before(...items: unknown[]) { this.up?.place(nodesOf(items), this); }
    after(...items: unknown[]) { this.up?.place(nodesOf(items), this.nextSibling); }
    replaceWith(...items: unknown[]) {
      const parent = this.up;
      if (!parent) return;
      const nodes = nodesOf(items);
      let next = this.nextSibling;
      while (next && nodes.includes(next)) next = next.nextSibling;
      this.detach();
      parent.place(nodes, next);
    }
    // Scrolling and capturing change nothing that the card shows.
    scrollIntoView() { /* */ } scrollTo() { /* */ } scrollBy() { /* */ } scroll() { /* */ }
    setPointerCapture() { /* */ } releasePointerCapture() { /* */ }
    get scrollTop() { return 0; } set scrollTop(_value) { /* */ }
    get scrollLeft() { return 0; } set scrollLeft(_value) { /* */ }
    copy(): Element {
      const copy = createElement(this.localName, this.namespaceURI);
      for (const [name, value] of this.held) copy.held.set(name, value);
      return copy;
    }
  }
  /** `style`, `dataset` and the events that HTML and SVG elements share. */
  class StyledElement extends Element {
    get style(): any { return this.parts.style ??= styleOf(this); }
    set style(value: any) { this.setAttribute("style", value); }
    get dataset(): any {
      const name = (key: string) => `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      return this.parts.dataset ??= new Proxy({} as any, {
        get: (_target, key) => typeof key === "symbol" ? undefined : this.getAttribute(name(key)) ?? undefined,
        set: (_target, key, value) => { this.setAttribute(name(String(key)), value); return true; },
        has: (_target, key) => typeof key === "string" && this.hasAttribute(name(key)),
        deleteProperty: (_target, key) => { this.removeAttribute(name(String(key))); return true; },
        ownKeys: () => [...this.held.keys()].filter((key) => key.startsWith("data-")).map((key) => camel(key.slice(5))),
        getOwnPropertyDescriptor: (_target, key) => this.hasAttribute(name(String(key))) ? { value: this.getAttribute(name(String(key))), enumerable: true, configurable: true, writable: true } : undefined,
      });
    }
    get tabIndex() { return this.hasAttribute("tabindex") ? Number(this.getAttribute("tabindex")) : /^(?:a|button|input|select|textarea)$/.test(this.localName) ? 0 : -1; }
    set tabIndex(value) { this.setAttribute("tabindex", value); }
    focus() { document.focused = this; }
    blur() { if (document.focused === this) document.focused = null; }
    click() { activate(this, new MouseEvent("click", { bubbles: true, cancelable: true })); }
  }
  class SVGElement extends StyledElement {
    get className(): any { const value = this.getAttribute("class") ?? ""; return { baseVal: value, animVal: value }; }
    get ownerSVGElement(): any { return this.parentElement?.closest("svg") ?? null; }
  }
  class HTMLElement extends StyledElement {
    get innerText() { return isRendered(this) && this.isConnected ? visibleText(this) : this.textContent ?? ""; }
    set innerText(value: any) {
      const lines = String(value ?? "").split(/\r\n|\r|\n/);
      this.replaceKids(lines.flatMap((line, index) => [...(index ? [createElement("br")] : []), ...(line ? [new Text(line)] : [])]));
    }
    get outerText() { return this.innerText; }
    /** Nothing for hidden elements and an estimate for text in the line; every other size needs a layout. */
    get offsetWidth() {
      if (!this.isConnected || !isRendered(this)) return 0;
      if ([this, ...this.descendants()].some((node) => node instanceof Element && (computed(node, "display") !== "inline" || /^(?:img|br|audio|video|svg|canvas|iframe|object|embed)$/.test(node.localName)))) refuse("element.offsetWidth");
      return Math.min(WIDTH, Math.ceil(textWidth(visibleText(this), `${fontSize(this)}px`)));
    }
    get isContentEditable() { return /^(?:|true)$/.test(this.getAttribute("contenteditable") ?? "false"); }
    get contentEditable() { return this.getAttribute("contenteditable") ?? "inherit"; }
    set contentEditable(value) { this.setAttribute("contenteditable", value); }
    get draggable() { return this.getAttribute("draggable") === "true" || (this.localName === "img" && !this.hasAttribute("draggable")); }
    set draggable(value) { this.setAttribute("draggable", value); }
    get spellcheck() { return this.getAttribute("spellcheck") !== "false"; }
    set spellcheck(value) { this.setAttribute("spellcheck", value); }
  }
  // A property that mirrors an attribute exists only where a browser has it.
  const mirror = (prototype: any, property: string, descriptor: PropertyDescriptor) => Object.defineProperty(prototype, property, { configurable: true, enumerable: true, ...descriptor });
  const reflect = (prototype: any, property: string) => {
    if (property in REFLECTED) mirror(prototype, property, { get(this: any) { return this.getAttribute(REFLECTED[property]) ?? ""; }, set(this: any, value) { this.setAttribute(REFLECTED[property], value); } });
    else if (property in BOOLEAN) mirror(prototype, property, { get(this: any) { return this.hasAttribute(BOOLEAN[property]); }, set(this: any, value) { this.toggleAttribute(BOOLEAN[property], Boolean(value)); } });
    else if (property in NUMERIC) mirror(prototype, property, { get(this: any) { return Number.parseInt(this.getAttribute(NUMERIC[property][0]) ?? "", 10) || NUMERIC[property][1]; }, set(this: any, value) { this.setAttribute(NUMERIC[property][0], value); } });
    else if (ADDRESSES.has(property)) mirror(prototype, property, { get(this: any) { const value = this.getAttribute(property); return value === null ? "" : address(value); }, set(this: any, value) { this.setAttribute(property, value); } });
    else return false;
    return true;
  };
  for (const property of names.element) if (!(property in HTMLElement.prototype)) reflect(HTMLElement.prototype, property);

  const has = (prototype: any, property: string) => { for (let object = prototype; object && object !== unknownMembers; object = Object.getPrototypeOf(object)) if (Object.hasOwn(object, property)) return true; return false; };
  const classes = new Map<string, any>();
  const elementClass = (tags: string, constructorName: string, body: any = class extends HTMLElement {}) => {
    Object.defineProperty(body, "name", { value: constructorName });
    for (const tag of tags.split(" ")) {
      classes.set(tag, body);
      for (const property of tagNames.get(tag) ?? []) if (!has(body.prototype, property)) reflect(body.prototype, property);
    }
    window[constructorName] = body;
    return body;
  };

  class HTMLInputElement extends HTMLElement {
    get type() { return (this.getAttribute("type") ?? "text").toLowerCase(); }
    set type(value) { this.setAttribute("type", value); }
    get value() { return this.parts.value ?? this.getAttribute("value") ?? (/^(?:checkbox|radio)$/.test(this.type) ? "on" : ""); }
    set value(value: any) { const text = value === null ? "" : String(value); if (/^(?:checkbox|radio|hidden|submit|button|reset|image)$/.test(this.type)) this.setAttribute("value", text); else { this.parts.value = text; version += 1; } }
    get defaultValue() { return this.getAttribute("value") ?? ""; }
    set defaultValue(value) { this.setAttribute("value", value); }
    get valueAsNumber() { return Number.parseFloat(this.value); }
    get checked() { return this.parts.checked ?? this.hasAttribute("checked"); }
    set checked(value: any) {
      this.parts.checked = Boolean(value);
      version += 1;
      if (value && this.type === "radio" && this.getAttribute("name")) for (const other of (this.getRootNode() as ParentNode).querySelectorAll("input")) if (other !== this && other.type === "radio" && other.name === (this as any).name) other.parts.checked = false;
    }
    get defaultChecked() { return this.hasAttribute("checked"); }
    set defaultChecked(value) { this.toggleAttribute("checked", Boolean(value)); }
    get form() { return this.closest("form"); }
    get labels() { return nodeList([...document.descendants()].filter((node) => node.localName === "label" && (node.contains(this) || (this.id && node.getAttribute("for") === this.id)))); }
    select() { /* No selection exists. */ } setSelectionRange() { /* */ }
    checkValidity() { return true; }
  }
  class HTMLTextAreaElement extends HTMLElement {
    get type() { return "textarea"; }
    get value() { return this.parts.value ?? this.textContent ?? ""; }
    set value(value: any) { this.parts.value = value === null ? "" : String(value); version += 1; }
    get defaultValue() { return this.textContent ?? ""; }
    set defaultValue(value) { this.textContent = value; }
    get form() { return this.closest("form"); }
    select() { /* */ } setSelectionRange() { /* */ }
  }
  class HTMLOptionElement extends HTMLElement {
    get value() { return this.getAttribute("value") ?? this.text; }
    set value(value) { this.setAttribute("value", value); }
    get text() { return (this.textContent ?? "").replace(/\s+/g, " ").trim(); }
    set text(value) { this.textContent = value; }
    get selected(): boolean { const select = this.closest("select"); return select ? select.chosen().includes(this) : this.parts.selected ?? this.hasAttribute("selected"); }
    set selected(value: any) { const select = this.closest("select"); if (value && select && !select.multiple) for (const option of select.options) option.parts.selected = false; this.parts.selected = Boolean(value); version += 1; }
    get index() { return Array.from(this.closest("select")?.options ?? []).indexOf(this); }
    get defaultSelected() { return this.hasAttribute("selected"); }
  }
  class HTMLSelectElement extends HTMLElement {
    get type() { return this.hasAttribute("multiple") ? "select-multiple" : "select-one"; }
    get options(): any {
      const all = this.getElementsByTagName("option");
      return new Proxy(all, {
        get: (_target, key) => key === "add" ? this.add.bind(this) : key === "remove" ? this.remove.bind(this) : key === "selectedIndex" ? this.selectedIndex : all[key],
        set: (_target, key, value) => {
          if (key === "length") while (all.length > Number(value)) all[all.length - 1].detach();
          else if (key === "selectedIndex") this.selectedIndex = value;
          else if (!/^\d+$/.test(String(key))) refuse(`options.${String(key)}`);
          else if (!value) all[key]?.detach();
          else if (all[key]) all[key].replaceWith(value);
          else this.append(value);
          return true;
        },
      });
    }
    remove(index?: number) { if (index === undefined) this.detach(); else this.options[index]?.detach(); }
    get length() { return this.options.length; }
    chosen(): any[] {
      const options: any[] = Array.from(this.options);
      const marked = options.filter((option) => option.parts.selected ?? option.hasAttribute("selected"));
      return this.hasAttribute("multiple") ? marked : marked.length ? [marked.at(-1)] : options.filter((option) => !option.disabled && option.parts.selected !== false).slice(0, 1);
    }
    get selectedOptions() { return nodeList(this.chosen()); }
    get selectedIndex() { return Array.from(this.options).indexOf(this.chosen()[0]); }
    set selectedIndex(index) { Array.from(this.options).forEach((option: any, at) => { option.parts.selected = at === Number(index); }); version += 1; }
    get value() { return this.chosen()[0]?.value ?? ""; }
    set value(value) { this.selectedIndex = Array.from(this.options).findIndex((option: any) => option.value === String(value)); }
    add(option: any, before: any = null) { this.insertBefore(option, typeof before === "number" ? this.options[before] ?? null : before); }
    get form() { return this.closest("form"); }
  }
  class HTMLButtonElement extends HTMLElement {
    get type() { return (this.getAttribute("type") ?? "submit").toLowerCase(); }
    set type(value) { this.setAttribute("type", value); }
    get value() { return this.getAttribute("value") ?? ""; }
    set value(value) { this.setAttribute("value", value); }
    get form() { return this.closest("form"); }
  }
  class HTMLAnchorElement extends HTMLElement {
    get text() { return this.textContent; }
    set text(value) { this.textContent = value; }
    toString() { return (this as any).href; }
    get hash() { return /#.*/.exec((this as any).href)?.[0] ?? ""; }
    get protocol() { return /^[^:]*:/.exec((this as any).href)?.[0] ?? ""; }
  }
  /** The package's file for an address, or null. */
  const localName = (value: string) => {
    let name = address(value);
    if (!name.startsWith(ORIGIN)) return null;
    name = name.slice(ORIGIN.length).split(/[?#]/)[0];
    try { name = decodeURIComponent(name); } catch { /* A literal percent sign. */ }
    return name.normalize("NFC").toLowerCase();
  };
  const mediaFile = (value: string) => media[localName(value) ?? ""] ?? null;
  const cssAddresses = (css: string) => [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^()"'\s][^()"']*))/gi)].map(([, double, single, bare]) => unescapeCss((double ?? single ?? bare).trim()));
  /** The side on show; the back arrives only after the front is finished. */
  let shownHtml = "";
  let shownAddresses: Set<string> | undefined;
  /** The addresses that the card shows even without its scripts. */
  const written = () => {
    const text = shownAddresses ? "" : shownHtml.replace(/<script\b[\s\S]*?<\/script>/gi, "").replaceAll("&#39;", "'").replaceAll("&amp;", "&");
    return shownAddresses ??= new Set([...[...text.matchAll(/\s(?:src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map(([, ...forms]) => forms.find((form) => form !== undefined) ?? ""), ...cssAddresses(text)]);
  };
  /** The import keeps the files among them, so that the package lacks what is missing. */
  const named = (name: string) => [...written()].some((address) => localName(address) === name);
  /** Ends the run over a file that Anki may have. One that the package itself lacks is missing there too. */
  const lacks = (value: string) => {
    const name = localName(value);
    if (!name) return;
    const recorded = /^_|\.(?:m?js|css|json)$/.test(name);
    if (media[name] !== undefined || name.startsWith("_anki/") || (recorded ? !packaged || packaged[name] : !named(name))) refuse(`file ${name}`);
  };
  class HTMLImageElement extends HTMLElement {
    updated(name: string) { if (name === "src") { this.parts.loaded = false; this.parts.awaited = false; this.expect(); } }
    /** An image arrives after the scripts that wait for it. */
    expect() {
      const source = this.getAttribute("src");
      if (!source || this.parts.awaited || this.parts.loaded) return;
      if (mediaFile(source) === null) lacks(source);
      this.parts.awaited = true;
      later(() => { this.parts.loaded = true; dispatch(this, new Event(/^(?:data|blob):/i.test(source) || mediaFile(source) !== null ? "load" : "error")); }, 1);
    }
    get complete() { return !this.getAttribute("src") || Boolean(this.parts.loaded); }
    get currentSrc() { return (this as any).src; }
    get width() { return this.hasAttribute("width") ? Number.parseInt(this.getAttribute("width")!, 10) || 0 : refuse("img.width"); }
    set width(value) { this.setAttribute("width", value); }
    get height() { return this.hasAttribute("height") ? Number.parseInt(this.getAttribute("height")!, 10) || 0 : refuse("img.height"); }
    set height(value) { this.setAttribute("height", value); }
    decode() { return Promise.resolve(); }
  }
  class HTMLMediaElement extends HTMLElement {
    get paused() { return !this.parts.playing; }
    get ended() { return false; }
    get currentSrc() { return (this as any).src; }
    get readyState() { return 0; }
    get error() { return null; }
    get muted() { return this.parts.muted ?? this.hasAttribute("muted"); }
    set muted(value: any) { this.parts.muted = Boolean(value); }
    get preservesPitch() { return this.parts.preservesPitch ?? true; }
    set preservesPitch(value: any) { this.parts.preservesPitch = Boolean(value); }
    get preload() { return this.getAttribute("preload") ?? "metadata"; }
    set preload(value) { this.setAttribute("preload", value); }
    // Sound follows the player's own controls; a script finds an element that accepts everything and stays silent.
    play() { this.parts.playing = true; return Promise.resolve(); }
    pause() { this.parts.playing = false; }
    load() { /* */ }
    canPlayType() { return "maybe"; }
    get duration() { return Number.NaN; }
  }
  for (const [property, value] of Object.entries({ currentTime: 0, volume: 1, playbackRate: 1, defaultPlaybackRate: 1 })) mirror(HTMLMediaElement.prototype, property, { get(this: any) { return this.parts[property] ?? value; }, set(this: any, next) { this.parts[property] = Number(next); } });
  class HTMLScriptElement extends HTMLElement {
    get text() { return this.textContent ?? ""; }
    set text(value) { this.textContent = value; }
    get async() { return this.parts.async ?? true; }
    set async(value: any) { this.parts.async = Boolean(value); }
  }
  class HTMLStyleElement extends HTMLElement {
    get sheet(): any { return { insertRule: (rule: string) => { this.append(`${rule}\n`); return 0; }, get cssRules() { return refuse("style.sheet.cssRules"); } }; }
  }
  class HTMLTemplateElement extends HTMLElement {
    get content() { return this.parts.content ??= new DocumentFragment(); }
    get innerHTML() { return this.content.kids.map((node: Node) => markup(node, this)).join(""); }
    set innerHTML(value) { this.content.replaceKids(parsed(String(value), this)); }
    cloneNode(deep = false) { const copy: any = this.copy(); if (deep) copy.parts.content = this.content.cloneNode(true); return copy; }
  }
  class HTMLTableElement extends HTMLElement {
    get rows(): any { return live(() => [...this.descendants()].filter((node) => node.localName === "tr" && node.closest("table") === this)); }
    get tBodies(): any { return live(() => this.kids.filter((node: any) => node.localName === "tbody")); }
    get tHead(): any { return this.kids.find((node: any) => node.localName === "thead") ?? null; }
    get caption(): any { return this.kids.find((node: any) => node.localName === "caption") ?? null; }
    createTBody() { return this.appendChild(createElement("tbody")); }
    createTHead() { return this.tHead ?? this.insertBefore(createElement("thead"), this.firstChild); }
    insertRow(index = -1) {
      const row = createElement("tr");
      const rows = this.rows;
      if (index < 0 || index >= rows.length) (this.tBodies[this.tBodies.length - 1] ?? this.createTBody()).appendChild(row);
      else rows[index].before(row);
      return row;
    }
  }
  class HTMLTableRowElement extends HTMLElement {
    get cells(): any { return live(() => this.kids.filter((node: any) => node.localName === "td" || node.localName === "th")); }
    get rowIndex() { return Array.from(this.closest("table")?.rows ?? []).indexOf(this); }
    insertCell(index = -1) { return this.insertBefore(createElement("td"), index < 0 ? null : this.cells[index] ?? null); }
  }
  class HTMLTableSectionElement extends HTMLElement {
    get rows(): any { return live(() => this.kids.filter((node: any) => node.localName === "tr")); }
    insertRow(index = -1) { return this.insertBefore(createElement("tr"), index < 0 ? null : this.rows[index] ?? null); }
  }
  class HTMLTableCellElement extends HTMLElement { get cellIndex() { return Array.from(this.parentElement?.cells ?? []).indexOf(this); } }
  class HTMLLabelElement extends HTMLElement {
    get control(): any { const id = this.getAttribute("for"); return id ? document.getElementById(id) : this.querySelector("input,select,textarea,button"); }
  }
  class HTMLFormElement extends HTMLElement {
    get elements(): any { return live(() => [...this.descendants()].filter((node) => /^(?:input|select|textarea|button|fieldset|output)$/.test(node.localName))); }
    get length() { return this.elements.length; }
    reset() { for (const node of this.descendants()) { delete node.parts.value; delete node.parts.checked; delete node.parts.selected; } version += 1; }
  }
  class HTMLDialogElement extends HTMLElement {
    show() { this.setAttribute("open", ""); } showModal() { this.setAttribute("open", ""); }
    close() { this.removeAttribute("open"); later(() => dispatch(this, new Event("close")), 0); }
  }
  /** Measures a text, as scripts do that indent it; drawing ends the run. */
  class HTMLCanvasElement extends HTMLElement {
    getContext(kind: string) {
      if (kind !== "2d") refuse(`canvas ${kind}`);
      const context: Record<string, unknown> = {
        font: "10px sans-serif",
        measureText: (text: unknown) => new Proxy({ width: textWidth(String(text), String(context.font)) } as any, { get: (target, key) => typeof key === "symbol" || key in target ? target[key] : refuse(`measureText.${key}`) }),
      };
      return new Proxy(context, {
        get: (target, key) => typeof key === "symbol" || key in target ? target[key as string] : refuse(`canvas.${key}`),
        set: (target, key, value) => { if (key !== "font") refuse(`canvas.${String(key)}`); target.font = String(value); return true; },
      });
    }
  }
  class HTMLLIElement extends HTMLElement {
    get value(): any { return Number.parseInt(this.getAttribute("value") ?? "", 10) || 0; }
    set value(value) { this.setAttribute("value", value); }
  }
  class HTMLProgressElement extends HTMLElement {
    get value(): any { return Number(this.getAttribute("value") ?? 0); } set value(value) { this.setAttribute("value", value); }
    get max(): any { return Number(this.getAttribute("max") ?? 1); } set max(value) { this.setAttribute("max", value); }
  }
  window.HTMLElement = HTMLElement;
  window.HTMLMediaElement = HTMLMediaElement;
  elementClass("input", "HTMLInputElement", HTMLInputElement);
  elementClass("textarea", "HTMLTextAreaElement", HTMLTextAreaElement);
  elementClass("option", "HTMLOptionElement", HTMLOptionElement);
  elementClass("select", "HTMLSelectElement", HTMLSelectElement);
  elementClass("button", "HTMLButtonElement", HTMLButtonElement);
  elementClass("a", "HTMLAnchorElement", HTMLAnchorElement);
  elementClass("img", "HTMLImageElement", HTMLImageElement);
  elementClass("audio", "HTMLAudioElement", class extends HTMLMediaElement {});
  elementClass("video", "HTMLVideoElement", class extends HTMLMediaElement {});
  elementClass("script", "HTMLScriptElement", HTMLScriptElement);
  elementClass("style", "HTMLStyleElement", HTMLStyleElement);
  elementClass("template", "HTMLTemplateElement", HTMLTemplateElement);
  elementClass("table", "HTMLTableElement", HTMLTableElement);
  elementClass("tr", "HTMLTableRowElement", HTMLTableRowElement);
  elementClass("tbody thead tfoot", "HTMLTableSectionElement", HTMLTableSectionElement);
  elementClass("td th", "HTMLTableCellElement", HTMLTableCellElement);
  elementClass("label", "HTMLLabelElement", HTMLLabelElement);
  elementClass("form", "HTMLFormElement", HTMLFormElement);
  elementClass("dialog", "HTMLDialogElement", HTMLDialogElement);
  elementClass("li", "HTMLLIElement", HTMLLIElement);
  elementClass("progress meter", "HTMLProgressElement", HTMLProgressElement);
  for (const [tags, name] of [["div", "HTMLDivElement"], ["span", "HTMLSpanElement"], ["p", "HTMLParagraphElement"], ["br", "HTMLBRElement"], ["hr", "HTMLHRElement"], ["ul", "HTMLUListElement"], ["ol", "HTMLOListElement"], ["dl", "HTMLDListElement"], ["h1 h2 h3 h4 h5 h6", "HTMLHeadingElement"], ["pre", "HTMLPreElement"], ["details", "HTMLDetailsElement"], ["link", "HTMLLinkElement"], ["source", "HTMLSourceElement"], ["fieldset", "HTMLFieldSetElement"], ["legend", "HTMLLegendElement"], ["body", "HTMLBodyElement"], ["head", "HTMLHeadElement"], ["blockquote q", "HTMLQuoteElement"], ["picture", "HTMLPictureElement"], ["output", "HTMLOutputElement"], ["optgroup", "HTMLOptGroupElement"], ["object", "HTMLObjectElement"], ["embed", "HTMLEmbedElement"]]) elementClass(tags, name);
  elementClass("canvas", "HTMLCanvasElement", HTMLCanvasElement);
  elementClass("html", "HTMLHtmlElement", class extends HTMLElement { get clientWidth() { return WIDTH; } get clientHeight() { return HEIGHT; } });
  elementClass("iframe", "HTMLIFrameElement", class extends HTMLElement { contentWindow = new Proxy({ postMessage: nothing }, { get: (target, key) => key === "postMessage" ? target[key] : refuse(`contentWindow.${String(key)}`) }); contentDocument = null; });
  // Nothing on a card is one of these, but scripts ask.
  for (const name of names.window) if (/^(?:HTML|SVG)\w+Element$/.test(name) && !(name in window)) window[name] = class extends HTMLElement {};
  const createElement = (name: string, namespace = HTML): any => {
    const tag = namespace === HTML ? String(name).toLowerCase() : String(name);
    if (!/^[a-z][^\s/>\0]*$/i.test(tag)) throw new DOMException(`Failed to execute 'createElement' on 'Document': The tag name provided ('${name}') is not a valid name.`, "InvalidCharacterError");
    return new (namespace === HTML ? classes.get(tag) ?? HTMLElement : namespace === SVG ? SVGElement : StyledElement)(tag, namespace);
  };

  // ---- HTML in and out -------------------------------------------------------------------------------------------
  const inside = (node: any): any => node instanceof HTMLTemplateElement ? node.content : node;
  // Parsing builds nodes that nobody watches yet.
  const builder: TreeBuilder<any> = {
    element: (name, namespace, attributes) => { const node = createElement(/^[a-z][^\s/>\0]*$/i.test(name) ? name : "span", namespace); for (const [key, value] of attributes) node.held.set(key, value); return node; },
    text: (value) => new Text(value),
    comment: (value) => new Comment(value),
    append(parent, child, before = null) { const target = inside(parent); target.kids.splice(before ? target.kids.indexOf(before) : target.kids.length, 0, child); child.up = target; },
    remove(child) { if (child.up) child.up.kids.splice(child.up.kids.indexOf(child), 1); child.up = null; },
    name: (node) => node.localName ?? "",
    namespace: (node) => node.namespaceURI ?? HTML,
    parent: (node) => node.up,
    children: (node) => inside(node).kids,
    attributes: (node) => [...node.held],
    extendText(parent, before, value) { const { kids } = inside(parent); const last = kids[(before ? kids.indexOf(before) : kids.length) - 1]; if (!(last instanceof Text)) return false; last.value += value; return true; },
  };
  const parsed = (html: string, context: any): Node[] => {
    const root = new DocumentFragment();
    parseHtml(html, context, root as any, builder);
    // Scripts that arrive as text of `innerHTML` never run.
    for (const node of root.descendants()) if (node instanceof HTMLScriptElement) node.parts.done = true;
    return [...root.kids];
  };
  const markup = (node: any, parent: any = node.up): string => {
    if (node.nodeType === 3) return parent instanceof Element && RAW_TEXT.has(parent.localName) && parent.namespaceURI === HTML ? node.data : escapeText(node.data);
    if (node.nodeType === 8) return `<!--${node.data}-->`;
    if (!(node instanceof Element)) return node.kids.map((child: Node) => markup(child, node)).join("");
    const name = node.localName;
    const open = `<${name}${[...node.held].map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join("")}>`;
    return VOID.has(name) && node.namespaceURI === HTML ? open : `${open}${(node as any).innerHTML}</${name}>`;
  };
  /** Text as `innerText` reads it: what is shown, with a line for each block. */
  const visibleText = (root: Element) => {
    const parts: Array<string | number> = [];
    const walk = (node: Node, preserved: boolean) => {
      for (const child of node.kids as any[]) {
        if (child.nodeType === 3) { parts.push(preserved ? child.data : child.data.replace(/[ \t\n\r\f]+/g, " ")); continue; }
        if (!(child instanceof Element)) continue;
        const display = computed(child, "display");
        if (display === "none" || UNSEEN.has(child.localName)) continue;
        if (child.localName === "br") { parts.push("\n"); continue; }
        if (/^(?:textarea|select|video|audio|canvas|iframe)$/.test(child.localName)) continue;
        const lines = child.localName === "p" ? 2 : /^(?:block|flex|grid|list-item|table|flow-root)$/.test(display) ? 1 : 0;
        if (lines) parts.push(lines);
        const cell = display === "table-cell" && child.nextElementSibling;
        const row = display === "table-row" && child.nextElementSibling;
        if (computed(child, "visibility") === "visible") walk(child, preserved || child.localName === "pre" || /^pre/.test(computed(child, "white-space")));
        if (cell) parts.push("\t");
        if (row) parts.push("\n");
        if (lines) parts.push(lines);
      }
    };
    walk(root, root.localName === "pre");
    let text = "";
    let breaks = 0;
    for (const part of parts) {
      if (typeof part === "number") { breaks = Math.max(breaks, part); text = text.replace(/ $/, ""); continue; }
      if (!part) continue;
      if (breaks) { if (part === " ") continue; if (text) text += "\n".repeat(breaks); breaks = 0; }
      text += part.startsWith(" ") && (/[ \n]$/.test(text) || !text) ? part.slice(1) : part;
    }
    return text.replace(/ (?=\n)/g, "").replace(/ $/, "");
  };

  // ---- Document --------------------------------------------------------------------------------------------------
  class Document extends ParentNode {
    focused: any = null; currentScript: any = null; title = ""; cookie = "";
    constructor() { super(9); }
    get nodeName() { return "#document"; }
    get documentElement(): any { return this.firstElementChild; }
    get head(): any { return this.documentElement.children[0]; }
    get body(): any { return this.documentElement.children[1]; }
    get activeElement() { return this.focused?.isConnected ? this.focused : this.body; }
    get readyState() { return "complete"; }
    get implementation() { return { createHTMLDocument: (title = "") => new DOMParser().parseFromString(`<title>${escapeText(title)}</title>`), hasFeature: () => true }; }
    get visibilityState() { return "visible"; }
    get hidden() { return false; }
    get defaultView() { return window; }
    get location() { return window.location; }
    get URL() { return ORIGIN; }
    get documentURI() { return ORIGIN; }
    get compatMode() { return "CSS1Compat"; }
    get characterSet() { return "UTF-8"; }
    get contentType() { return "text/html"; }
    get referrer() { return ""; }
    get images() { return this.getElementsByTagName("img"); }
    get scripts() { return this.getElementsByTagName("script"); }
    get links() { return live(() => [...this.descendants()].filter((node) => node.localName === "a" && node.hasAttribute("href"))); }
    get forms() { return this.getElementsByTagName("form"); }
    get scrollingElement() { return this.documentElement; }
    hasFocus() { return true; }
    getElementById(id: string): any { const wanted = String(id); for (const node of this.descendants()) if (node.held.get("id") === wanted) return node; return null; }
    getElementsByName(name: string) { return nodeList([...this.descendants()].filter((node) => node.getAttribute("name") === String(name))); }
    createElement(name: string) { return createElement(name); }
    createElementNS(namespace: string, name: string) { return createElement(name.replace(/^svg:/, ""), namespace ?? HTML); }
    createTextNode(text: string) { return new Text(text); }
    createComment(text: string) { return new Comment(text); }
    createDocumentFragment() { return new DocumentFragment(); }
    createRange() { return new Range(); }
    getSelection() { return getSelection(); }
    createEvent(type: string) { return new (({ MouseEvents: MouseEvent, MouseEvent, KeyboardEvent, CustomEvent } as any)[type] ?? Event)(""); }
    importNode(node: Node, deep = false) { return node.cloneNode(deep); }
    adoptNode(node: Node) { node.detach(); return node; }
    createTreeWalker(root: any, show = 0xffffffff, filter: any = null) {
      const all: any[] = [];
      const walk = (node: Node) => {
        for (const child of node.kids) {
          const shown = Boolean(show & (1 << (child.nodeType - 1)));
          const verdict = !shown ? 3 : !filter ? 1 : (typeof filter === "function" ? filter(child) : filter.acceptNode(child));
          if (verdict === 1) all.push(child);
          if (verdict !== 2) walk(child);
        }
      };
      walk(root);
      let index = -1;
      return { root, currentNode: root, nextNode() { const node = all[index + 1] ?? null; if (node) { index += 1; this.currentNode = node; } return node; }, previousNode() { const node = all[index - 1] ?? null; if (node) { index -= 1; this.currentNode = node; } return node; } };
    }
    createNodeIterator(root: any, show?: number, filter?: any) { return this.createTreeWalker(root, show, filter); }
  }
  const document = new Document();

  // ---- Time ------------------------------------------------------------------------------------------------------
  /** What a timer did in all its runs, and those that led to it: the numbers it wrote with when each last changed and how long after the time before, which of them have not changed yet, and whether it changed other text. */
  interface Trail { runs: number; counts: Map<Node, { at: number; run: number; moves: boolean; pace: number; text: string; still: number[] }>; writes: boolean }
  interface Timer { id: number; at: number; every: number | null; run: () => void; trail: Trail }
  let timers: Timer[] = [];
  let lastTimer = 0;
  let running: Timer | null = null;
  /** Elements in which a clock runs, or ran out while nobody looked. The page that leaves here stands still, so it shows none. */
  let clocks = new Set<Node>();
  /** Whether a timer changed text where no number stood. */
  let wrote = false;
  /** Longer than what a clock shows. */
  const BRIEF = 40;
  /** A number that has not changed for so many runs and milliseconds has come to rest. */
  const REST = { runs: 3, time: 5000 };
  const digits = (text: string) => text.replace(/-?\d+/g, "0");
  const UNITS = /(?<!\p{L})(?:h|std|min|m|s|sek|sec|hours?|minutes?|seconds?|stunden?|minuten?|sekunden?|uhr)(?!\p{L})/giu;
  /** No more than a clock and its units. */
  const isBare = (text: string) => !/\p{L}/u.test(text.replace(UNITS, ""));
  /** The numbers in a text; the hours, minutes and seconds of one time are one. */
  const figures = (text: string): string[] => text.replace(UNITS, ":").match(/\d+(?:(?:\s*:\s*|[.,])\d+)*/g) ?? [];
  const later = (run: () => void, delay: unknown, every = false) => {
    const wait = Math.max(0, Math.trunc(Number(delay)) || 0);
    timers.push({ id: ++lastTimer, at: now + wait, every: every ? Math.max(1, wait) : null, run, trail: (!every && running?.trail) || { runs: 0, counts: new Map(), writes: false } });
    return lastTimer;
  };
  const scheduled = (every: boolean) => (callback: any, delay?: number, ...values: unknown[]) => later(typeof callback === "function" ? () => callback.apply(window, values) : () => evaluate(String(callback)), delay, every);
  const cancel = (id: unknown) => { timers = timers.filter((timer) => timer.id !== Number(id)); };
  /** Runs what is due up to `until` in the order of a browser: by time, then by age. */
  const advance = (until: number, runs = Infinity) => {
    microtasks();
    for (;;) {
      let next: Timer | null = null;
      for (const timer of timers) if (timer.at <= until && timer.trail.runs < runs && (!next || timer.at < next.at || (timer.at === next.at && timer.id < next.id))) next = timer;
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.every === null) cancel(next.id); else next.at = now + next.every;
      running = next;
      const { trail } = next;
      trail.runs += 1;
      rewritten = new Map();
      try { next.run(); } catch (error) { failed(error); }
      microtasks();
      for (const [element, before] of rewritten) {
        const after = element.textContent ?? "";
        const starts = !before.trim() && isBare(after);
        if (after.length <= BRIEF && /\d/.test(after) && (starts || digits(before) === digits(after))) {
          const known = trail.counts.get(element);
          const last = figures(starts ? known?.text ?? after : before);
          const still = figures(after).flatMap((figure, index) => figure === last[index] && (known?.still.includes(index) ?? true) ? [index] : []);
          if (before !== after) trail.counts.set(element, { at: now, run: trail.runs, moves: starts ? known?.moves ?? false : true, pace: now - (known?.at ?? -Infinity), text: after, still });
          else if (!known?.moves) trail.counts.set(element, { at: -Infinity, run: -Infinity, moves: false, pace: Infinity, text: after, still });
        }
        else if (before !== after) {
          trail.writes = true;
          wrote ||= !trail.counts.has(element);
        }
      }
      running = rewritten = null;
    }
    for (const timer of timers) timer.at = Math.max(timer.at, until);
    clocks = new Set(timers.flatMap(({ trail: { counts, runs } }) => {
      const moving = [...counts].filter(([, { at, run }]) => runs - run < REST.runs || until - at < REST.time).map(([element]) => element);
      // Minutes that stand still beside the seconds belong to them; a count that ran faster has come to its end.
      return [...moving, ...[...counts].filter(([element, { pace }]) => pace >= LATE / 2 && /^\s*\d{1,2}\s*$/.test(element.textContent ?? "") && moving.some((other) => isBeside(element, other))).map(([element]) => element)];
    }));
    now = until;
  };
  const isBeside = (left: Node, right: Node) => {
    const all = left.parentNode === right.parentNode ? [...left.parentNode?.childNodes ?? []] : [];
    const [start, end] = [all.indexOf(left), all.indexOf(right)].sort((one, other) => one - other);
    return start >= 0 && all.slice(start + 1, end).every((node) => isBare(node.textContent ?? ""));
  };
  const RealDate = Date;
  const CardDate: any = function (this: unknown, ...values: any[]) {
    if (!new.target) return new RealDate(now).toString();
    return Reflect.construct(RealDate, values.length ? values : [now], new.target);
  };
  Object.defineProperties(CardDate, { now: { value: () => now }, parse: { value: RealDate.parse }, UTC: { value: RealDate.UTC }, name: { value: "Date" }, length: { value: 7 } });
  CardDate.prototype = RealDate.prototype;
  Object.defineProperty(RealDate.prototype, "constructor", { value: CardDate, writable: true, configurable: true });
  window.Date = CardDate;
  // What depends on the language of a device is left out, except its plain English form.
  for (const [prototype, method] of [[RealDate.prototype, "toLocaleDateString"], [RealDate.prototype, "toLocaleTimeString"], [RealDate.prototype, "toLocaleString"]] as Array<[any, string]>) {
    const original = prototype[method];
    prototype[method] = function (...values: unknown[]) { return values.length ? refuse(`Date.${method}`) : original.call(this); };
  }
  Number.prototype.toLocaleString = function (...values: unknown[]) {
    const german = /^de(?:-DE)?$/i.test(String(values[0]));
    if (values.length > 1 || (values[0] !== undefined && !german && !/^en(?:-US|-GB)?$/i.test(String(values[0])))) refuse("Number.toLocaleString");
    const [whole, fraction] = String(Math.round(Number(this) * 1000) / 1000).split(".");
    return whole.replace(/\B(?=(\d{3})+$)/g, german ? "." : ",") + (fraction ? `${german ? "," : "."}${fraction}` : "");
  };
  // Signs before digits before letters, then small before capital: the order of Unicode, which no language here changes.
  const SIGNS = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
  String.prototype.localeCompare = function (this: string, other: string, ...options: unknown[]) {
    if (options.some((option) => option !== undefined && !/^(?:de|en)(?:-[A-Z]{2})?$/i.test(String(option)))) refuse("localeCompare");
    const decomposed = [String(this), String(other)].map((text) => text.normalize("NFD"));
    const [left, right] = decomposed.map((text) => text.replace(/[\u0300-\u036f]/g, ""));
    const [one, two] = [left, right].map((text) => Array.from(text.toLowerCase(), (character) => /[a-z\d]/.test(character) ? character.charCodeAt(0) : SIGNS.includes(character) ? SIGNS.indexOf(character) : refuse("localeCompare")));
    const at = one.findIndex((character, index) => character !== two[index]);
    if (at >= 0 || one.length !== two.length) return at < 0 || one[at] < two[at] ? -1 : 1;
    if (decomposed[0].toLowerCase() !== decomposed[1].toLowerCase()) refuse("localeCompare");
    return left === right ? 0 : left > right ? -1 : 1;
  };

  // ---- Window ----------------------------------------------------------------------------------------------------
  const kept = new WeakMap<object, Map<string, string>>();
  class Storage {
    getItem(key: unknown) { return kept.get(this)!.get(String(key)) ?? null; }
    setItem(key: unknown, value: unknown) { kept.get(this)!.set(String(key), String(value)); }
    removeItem(key: unknown) { kept.get(this)!.delete(String(key)); }
    clear() { kept.get(this)!.clear(); }
    key(index: number) { return [...kept.get(this)!.keys()][index] ?? null; }
    get length() { return kept.get(this)!.size; }
  }
  const storage = () => {
    const held = new Map<string, string>();
    const proxy: any = new Proxy(new Storage(), {
      get: (target, key) => key in target ? Reflect.get(target, key, proxy) : held.get(String(key)),
      set: (_target, key, value) => { held.set(String(key), String(value)); return true; },
      has: (target, key) => key in target || held.has(String(key)),
      deleteProperty: (_target, key) => { held.delete(String(key)); return true; },
      ownKeys: () => [...held.keys()],
      getOwnPropertyDescriptor: (_target, key) => held.has(String(key)) ? { value: held.get(String(key)), enumerable: true, configurable: true, writable: true } : undefined,
    });
    kept.set(proxy, held);
    return proxy;
  };
  const mathJax = { startup: { promise: Promise.resolve(), document: { math: [] } }, typesetPromise: () => Promise.resolve(), typeset: nothing, typesetClear: nothing, texReset: nothing, config: {} };
  const location = new Proxy({ href: ORIGIN, protocol: "http:", host: "127.0.0.1", hostname: "127.0.0.1", port: "", pathname: "/", search: "", hash: "", origin: "http://127.0.0.1", toString: () => ORIGIN } as any, {
    get: (target, key) => key in target ? target[key] : /^(?:assign|replace|reload|ancestorOrigins)$/.test(String(key)) ? refuse(`location.${String(key)}`) : undefined,
    has: (target, key) => key in target || (/^(?:assign|replace|reload|ancestorOrigins)$/.test(String(key)) && refuse(`location.${String(key)}`)),
    set: (target, key, value) => { if (key === "hash" || (key === "href" && String(value).startsWith("#"))) target.hash = `#${String(value).replace(/^#/, "")}`; else refuse("location"); return true; },
  });
  const navigator = new Proxy({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/6.10 Chrome/134.0.0.0 Safari/537.36", appVersion: "5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32", vendor: "Google Inc.", language: "en-US", languages: Object.freeze(["en-US", "en"]), onLine: false, maxTouchPoints: 0, product: "Gecko", appName: "Netscape", cookieEnabled: false } as any, {
    get: (target, key) => key in target ? target[key] : NAVIGATOR.has(String(key)) ? refuse(`navigator.${String(key)}`) : undefined,
    has: (target, key) => key in target || (NAVIGATOR.has(String(key)) && refuse(`navigator.${String(key)}`)),
  });
  const modules = { "anki/reviewer": { onUpdateHook: [] as any[], onShownHook: [] as any[] } };
  const { onUpdateHook, onShownHook } = modules["anki/reviewer"];
  const requestAnimationFrame = (callback: (time: number) => void) => later(() => callback(now - scriptEpoch), 16);
  class Audio extends (window.HTMLAudioElement as any) { constructor(source?: string) { super("audio", HTML); if (source !== undefined) (this as any).setAttribute("src", source); } }
  class Image extends HTMLImageElement { constructor(width?: number, height?: number) { super("img", HTML); if (width !== undefined) this.width = width; if (height !== undefined) this.height = height; } }
  class DOMParser {
    parseFromString(html: string) {
      const root = createElement("html");
      const [head, body] = [createElement("head"), createElement("body")];
      root.append(head, body);
      body.append(...parsed(String(html), body));
      const page: any = new DocumentFragment();
      page.append(root);
      Object.defineProperties(page, { body: { value: body }, head: { value: head }, documentElement: { value: root } });
      return page;
    }
  }
  class XMLSerializer { serializeToString(node: Node) { return markup(node); } }

  class ShadowRoot extends DocumentFragment { constructor() { super(); throw new TypeError("Illegal constructor"); } }

  /** Nothing is selected. Where the text cursor stands depends on the last click, so that ends the run. */
  const getSelection = () => Object.setPrototypeOf({ isCollapsed: true, toString: () => "", removeAllRanges: nothing, empty: nothing },
    missing("selection", "anchorNode anchorOffset focusNode focusOffset baseNode baseOffset extentNode extentOffset rangeCount type direction addRange collapse collapseToEnd collapseToStart containsNode deleteFromDocument extend getComposedRanges getRangeAt modify removeRange selectAllChildren setBaseAndExtent setPosition"));

  /** Sizes need a layout, so only a script that never asks for one goes on. */
  class ResizeObserver { observe() { refuse("ResizeObserver"); } unobserve() { /* */ } disconnect() { /* */ } }

  /** Nobody scrolls here: what a script waits to see come into view counts as seen, as after reading the whole card. */
  class IntersectionObserver {
    targets = new Set<unknown>();
    callback: (entries: any[], observer: IntersectionObserver) => void;
    constructor(callback: (entries: any[], observer: IntersectionObserver) => void) { this.callback = callback; }
    observe(target: unknown) {
      if (!(target instanceof Element)) throw new TypeError("Failed to execute 'observe' on 'IntersectionObserver': parameter 1 is not of type 'Element'.");
      if (this.targets.has(target)) return;
      this.targets.add(target);
      const known: any = { target, isIntersecting: true, intersectionRatio: 1 };
      const entry = new Proxy(known, { get: (_target, key) => typeof key === "symbol" || key in known ? known[key] : refuse(`IntersectionObserverEntry.${key}`) });
      later(() => { if (this.targets.has(target) && isRendered(target)) this.callback([entry], this); }, 16);
    }
    unobserve(target: unknown) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    takeRecords() { return []; }
  }

  class URLSearchParams {
    pairs: Array<[string, string]>;
    changed: () => void = nothing;
    constructor(source: any = "") {
      const plain = (text: string) => { try { return decodeURIComponent(text.replace(/\+/g, " ")); } catch { return refuse("URLSearchParams: broken escape"); } };
      this.pairs = typeof source === "string" ? source.replace(/^\?/, "").split("&").filter(Boolean).map((part) => { const [key, ...value] = part.split("="); return [plain(key), plain(value.join("="))]; })
        : (source?.[Symbol.iterator] ? [...source] : Object.entries(source ?? {})).map(([key, value]: any) => [String(key), String(value)]);
      for (const key of ["pairs", "changed"]) Object.defineProperty(this, key, { enumerable: false });
    }
    get(key: string) { return this.pairs.find((pair) => pair[0] === key)?.[1] ?? null; }
    getAll(key: string) { return this.pairs.filter((pair) => pair[0] === key).map((pair) => pair[1]); }
    has(key: string) { return this.pairs.some((pair) => pair[0] === key); }
    set(key: string, value: unknown) { this.delete(key); this.append(key, value); }
    append(key: string, value: unknown) { this.pairs.push([String(key), String(value)]); this.changed(); }
    delete(key: string) { this.pairs = this.pairs.filter((pair) => pair[0] !== key); this.changed(); }
    forEach(callback: (value: string, key: string) => void) { for (const [key, value] of this.pairs) callback(value, key); }
    keys() { return this.pairs.map((pair) => pair[0])[Symbol.iterator](); }
    values() { return this.pairs.map((pair) => pair[1])[Symbol.iterator](); }
    get size() { return this.pairs.length; }
    sort() { return refuse("URLSearchParams.sort"); }
    entries() { return this.pairs[Symbol.iterator](); }
    [Symbol.iterator]() { return this.pairs[Symbol.iterator](); }
    toString() { const form = (text: string) => encodeURIComponent(text).replace(/%20/g, "+").replace(/[!'()~]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`); return this.pairs.map((pair) => pair.map(form).join("=")).join("&"); }
  }

  /** Takes complete web addresses apart; one that asks for more of the standard ends the run. */
  class URL {
    protocol = ""; host = ""; hostname = ""; port = ""; pathname = "/"; search = ""; hash = ""; username = ""; password = ""; searchParams: URLSearchParams;
    static createObjectURL() { return refuse("URL.createObjectURL"); }
    static revokeObjectURL() { /* Nothing was created. */ }
    static canParse() { return refuse("URL.canParse"); }
    static parse() { return refuse("URL.parse"); }
    constructor(source: unknown, base?: unknown) {
      const address = String(source).trim();
      if (!/^[a-z][a-z\d+.-]*:/i.test(address) && base === undefined) throw new TypeError(`Failed to construct 'URL': Invalid URL`);
      const [, scheme, host, port = "", path = "/", search = "", hash = ""] = /^(https?):\/\/([a-z\d.-]+)(?::(\d+))?(\/[^?#\\]*)?(\?[^#]*)?(#.*)?$/i.exec(address) ?? refuse(`URL ${address.slice(0, 60)}`);
      if (/\/\.{1,2}(?:\/|$)|%2e/i.test(path) || /[\t\r\n]/.test(address)) refuse("URL with dots");
      const encoded = (text: string, unsafe: RegExp) => text.replace(unsafe, encodeURIComponent);
      this.protocol = `${scheme.toLowerCase()}:`;
      this.hostname = host.toLowerCase();
      this.port = Number(port) === (this.protocol === "http:" ? 80 : 443) ? "" : port;
      this.host = this.hostname + (this.port && `:${this.port}`);
      this.pathname = encoded(path, /[^\x21-\x7e]+|["<>^`{}]/gu);
      this.search = search === "?" ? "" : encoded(search, /[^\x21-\x7e]+|["<>]/gu).replace(/'/g, "%27");
      this.hash = hash === "#" ? "" : encoded(hash, /[^\x21-\x7e]+|["<>`]/gu);
      this.searchParams = new URLSearchParams(search);
      this.searchParams.changed = () => { const text = this.searchParams.toString(); this.search = text && `?${text}`; };
      // An assignment would have to be taken apart like the whole.
      return new Proxy(this, { set: (_target, key) => refuse(`URL.${String(key)}=`) });
    }
    get origin() { return `${this.protocol}//${this.host}`; }
    get href() { return this.origin + this.pathname + this.search + this.hash; }
    toString() { return this.href; }
    toJSON() { return this.href; }
  }

  /** Reads the package's own files; everything else fails as without a network. */
  class XMLHttpRequest extends EventTarget {
    static UNSENT = 0; static OPENED = 1; static HEADERS_RECEIVED = 2; static LOADING = 3; static DONE = 4;
    readyState = 0; status = 0; statusText = ""; responseText = ""; responseType = ""; responseURL = ""; timeout = 0; withCredentials = false; upload = {}; address = ""; waits = true;
    get response() { return this.responseType === "json" ? JSON.parse(this.responseText) : /^(?:|text)$/.test(this.responseType) ? this.responseText : refuse(`XMLHttpRequest ${this.responseType}`); }
    get responseXML() { return null; }
    open(_method: string, address: string, waits = true) { this.address = String(address); this.waits = waits; this.readyState = 1; }
    send() {
      const file = mediaFile(this.address);
      const text = file === null ? undefined : input.files[file];
      if (text === undefined) lacks(this.address);
      const finish = () => {
        this.readyState = 4;
        if (text !== undefined) Object.assign(this, { status: 200, statusText: "OK", responseText: text });
        for (const type of ["readystatechange", text === undefined ? "error" : "load", "loadend"]) dispatch(this, new Event(type));
      };
      if (this.waits) later(finish, 1); else if (text === undefined) throw new DOMException("Failed to execute 'send' on 'XMLHttpRequest'", "NetworkError"); else finish();
    }
    setRequestHeader() { /* */ } overrideMimeType() { /* */ } abort() { /* */ }
    getResponseHeader() { return null; } getAllResponseHeaders() { return ""; }
  }

  Object.assign(window, {
    window, self: window, top: window, parent: window, frames: window, document, location, navigator, opener: null, frameElement: null, name: "", closed: false, origin: "http://127.0.0.1", status: "", event: undefined,
    Node, Element, SVGElement, Document, HTMLDocument: Document, DocumentFragment, CharacterData, Text, Comment, NodeList, HTMLCollection, EventTarget, Event, CustomEvent, UIEvent, MouseEvent, PointerEvent: MouseEvent, KeyboardEvent, InputEvent, FocusEvent, MutationObserver, Audio, Image, DOMParser, XMLSerializer, Storage, XMLHttpRequest, URL, URLSearchParams, ResizeObserver, IntersectionObserver, ShadowRoot, getSelection,
    innerWidth: WIDTH, innerHeight: HEIGHT, outerWidth: WIDTH, outerHeight: HEIGHT, devicePixelRatio: 1, screen: { width: WIDTH, height: HEIGHT, availWidth: WIDTH, availHeight: HEIGHT, colorDepth: 24, orientation: { type: "landscape-primary", angle: 0 } },
    trustedTypes: { createPolicy: (name: string, rules: any) => ({ createHTML: String, createScript: String, createScriptURL: String, ...rules, name }), isHTML: () => false, isScript: () => false, isScriptURL: () => false, defaultPolicy: null, emptyHTML: "" },
    Range,
    Option: class extends HTMLOptionElement { constructor(text = "", value?: string) { super("option", HTML); this.textContent = text; if (value !== undefined) this.value = value; } },
    NodeFilter: { SHOW_ALL: 0xffffffff, SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_COMMENT: 128, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    CSS: { escape: (text: string) => String(text).replace(/^\d|[^\w\u0080-\uffff-]/g, (character) => /\d/.test(character) ? `\\3${character} ` : `\\${character}`), supports: () => refuse("CSS.supports") },
    setTimeout: scheduled(false), setInterval: scheduled(true), clearTimeout: cancel, clearInterval: cancel,
    requestAnimationFrame, cancelAnimationFrame: cancel, requestIdleCallback: (callback: any) => later(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 1), cancelIdleCallback: cancel,
    queueMicrotask: (callback: () => void) => { Promise.resolve().then(callback).catch(failed); },
    performance: { now: () => now - scriptEpoch, timeOrigin: scriptEpoch, mark: nothing, measure: nothing },
    console: Object.fromEntries("log info warn error debug trace table group groupCollapsed groupEnd time timeEnd timeLog assert clear count dir".split(" ").map((name) => [name, nothing])),
    sessionStorage: storage(), localStorage: storage(), getComputedStyle,
    // The page that shows cards answers no dialog, takes no messages and does not scroll.
    alert: nothing, open: () => null, scrollTo: nothing, scrollBy: nothing, scroll: nothing, focus: nothing, blur: nothing, stop: nothing, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0,
    matchMedia: (query: string) => {
      const answers: Record<string, boolean> = { "(prefers-color-scheme:dark)": input.night, "(prefers-color-scheme:light)": !input.night, "(prefers-reduced-motion:reduce)": false, "(prefers-reduced-motion)": false, "(hover:hover)": true, "(hover:none)": false, "(pointer:fine)": true, "(pointer:coarse)": false };
      const matches = String(query).toLowerCase().split(/\s+and\s+/).map((part) => {
        const [, bound, side, pixels] = /^\(?(min|max)-(width|height):([\d.]+)px\)?$/.exec(part.replace(/\s+/g, "")) ?? [];
        const size = side === "width" ? WIDTH : HEIGHT;
        return bound ? bound === "min" ? size >= Number(pixels) : size <= Number(pixels) : answers[part.replace(/\s+/g, "")] ?? refuse(`matchMedia ${query}`);
      }).every(Boolean);
      return { matches, media: query, onchange: null, addEventListener: nothing, removeEventListener: nothing, addListener: nothing, removeListener: nothing };
    },
    fetch: (address: any) => {
      const file = mediaFile(String(address?.url ?? address));
      const text = file === null ? undefined : input.files[file];
      if (text !== undefined) return Promise.resolve(Object.setPrototypeOf({ ok: true, status: 200, url: String(address), text: () => Promise.resolve(text), json: () => Promise.resolve(text).then((value) => JSON.parse(value)) }, missing("response", "arrayBuffer blob body bytes clone formData headers statusText type")));
      lacks(String(address?.url ?? address));
      return Promise.reject(new TypeError("Failed to fetch"));
    },
    speechSynthesis: { speaking: false, pending: false, paused: false, getVoices: () => [], speak: nothing, cancel: nothing, pause: nothing, resume: nothing, addEventListener: nothing, removeEventListener: nothing, onvoiceschanged: null },
    SpeechSynthesisUtterance: class { text: string; lang = ""; rate = 1; pitch = 1; volume = 1; voice = null; constructor(text = "") { this.text = String(text); } addEventListener() { /* Nothing speaks. */ } },
    TextEncoder: class { encoding = "utf-8"; encode(text = "") { return Uint8Array.from(unescape(encodeURIComponent(String(text))), (character) => character.charCodeAt(0)); } },
    TextDecoder: class {
      encoding = "utf-8";
      constructor(label = "utf-8") { if (!/^utf-?8$/i.test(label)) refuse(`TextDecoder ${label}`); }
      decode(bytes: any) {
        let text = "";
        const view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes?.buffer ?? 0, bytes?.byteOffset, bytes?.byteLength);
        for (let at = 0; at < view.length; at += 4096) text += String.fromCharCode(...view.subarray(at, at + 4096));
        try { return decodeURIComponent(escape(text)).replace(/^\ufeff/, ""); } catch { return refuse("TextDecoder broken text"); }
      }
    },
    addEventListener: (type: string, callback: any, options: any) => addListener(window, type, callback, options), removeEventListener: (type: string, callback: any, options: any) => removeListener(window, type, callback, options), dispatchEvent: (event: Event) => dispatch(window, event),
    pycmd: nothing, bridgeCommand: nothing, onUpdateHook, onShownHook, MathJax: mathJax, ankiPlatform: "desktop",
    anki: { mutateNextCardStates: nothing, imageOcclusion: { setup: () => refuse("image occlusion") }, setupImageCloze: () => refuse("image occlusion") }, getTypedAnswer: () => null,
    require: (name: string) => (modules as any)[name] ?? refuse(`require ${name}`),
  });
  // The names above are the page's own, as in a browser: they do not turn up when a script lists what it defined.
  for (const key of Object.keys(window)) Object.defineProperty(window, key, { enumerable: false });
  const pages = (): any[] => document.kids.length ? [...document.getElementsByTagName("iframe") as any] : [];
  Object.defineProperty(window, "length", { get: () => pages().length, set: (value) => { Object.defineProperty(window, "length", { value, writable: true, configurable: true }); }, configurable: true });
  const isPage = (key: string) => pages().some((element, index) => key === String(index) || key === element.getAttribute("name"));
  // The end of the global scope: an element's id is a name there, and a known but missing name ends the run.
  Object.setPrototypeOf(window, new Proxy(Object.create(Object.prototype), {
    has: (target, key) => typeof key === "string" && !(key in target) ? names.window.has(key) || HANDLERS.has(key) || Boolean(document.kids.length && document.getElementById(key)) || isPage(key) : key in target,
    get(target, key, receiver) {
      if (typeof key !== "string" || key in target) return Reflect.get(target, key, receiver);
      if (HANDLERS.has(key)) return handlers.get(window)?.get(key) ?? null;
      const element = document.kids.length ? document.getElementById(key) : null;
      return element ?? (names.window.has(key) || isPage(key) ? refuse(`window.${key}`) : undefined);
    },
    set(target, key, value, receiver) {
      if (typeof key === "string" && HANDLERS.has(key)) { setHandler(window, key, value); return true; }
      return Reflect.defineProperty(receiver, key, { value, writable: true, enumerable: true, configurable: true });
    },
  }));

  // ---- Running a card --------------------------------------------------------------------------------------------
  const JAVASCRIPT = /^(?:|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript|application\/x-javascript|text\/x-javascript|text\/jscript)$/i;
  const runScript = (script: any) => {
    if (script.parts.done) return;
    const type = (script.getAttribute("type") ?? script.getAttribute("language")?.replace(/^/, "text/") ?? "").trim();
    const asModule = type.toLowerCase() === "module";
    if (!asModule && !JAVASCRIPT.test(type)) return;
    const source = script.getAttribute("src");
    if (source === null && !script.text.trim()) return;
    script.parts.done = true;
    const execute = (code: string) => {
      const previous = document.currentScript;
      document.currentScript = script;
      try { evaluate(code); } catch (error) { failed(error); }
      document.currentScript = previous;
    };
    // A module never has the page wait for it.
    const executeModule = (code: string) => { later(() => { try { (evaluate(code, true) as Promise<unknown>).catch(failed); } catch (error) { failed(error); } }, 0); };
    if (source === null) { (asModule ? executeModule : execute)(script.text); return; }
    const file = mediaFile(source);
    const code = file === null ? undefined : input.files[file];
    if (code === undefined) { lacks(source); unreachable("script", source); dispatch(script, new Event("error")); return; }
    (asModule ? executeModule : execute)(code);
    dispatch(script, new Event("load"));
  };
  /** A node came into the document: scripts made by scripts run, images start to load. */
  const entered = (node: any) => {
    if (!(node instanceof Element)) return;
    for (const element of [node, ...node.descendants()]) {
      if (element instanceof HTMLScriptElement) { if (element.getAttribute("src") === null) runScript(element); else if (!element.parts.done) later(() => runScript(element), 0); }
      else if (element instanceof HTMLImageElement) element.expect();
      else if (element.localName === "link" && /stylesheet/i.test(element.getAttribute("rel") ?? "")) loadStyles(element);
      else if (element.localName === "iframe") { later(() => dispatch(element, new Event("load")), 1); }
    }
  };
  const loadStyles = (link: any) => {
    const file = mediaFile(link.getAttribute("href") ?? "");
    const css = file === null ? undefined : input.files[file];
    if (css === undefined) { lacks(link.getAttribute("href") ?? ""); return; }
    const style = createElement("style");
    style.textContent = css;
    link.replaceWith(style);
  };
  /** What a click does beyond its listeners. */
  const activate = (element: any, event: Event) => {
    const label = element.closest?.("label");
    const input = element.closest?.("input");
    const checks = input && /^(?:checkbox|radio)$/.test(input.type) && !input.disabled;
    const before = checks && input.checked;
    if (element.closest?.("button,input,select,textarea")?.disabled) return;
    if (checks) input.checked = input.type === "radio" ? true : !before;
    if (!dispatch(element, event)) { if (checks) input.checked = before; return; }
    if (checks && input.checked !== before) for (const type of ["input", "change"]) dispatch(input, new Event(type, { bubbles: true }));
    const summary = element.closest?.("summary");
    if (summary?.parentElement?.localName === "details") { summary.parentElement.open = !summary.parentElement.open; later(() => dispatch(summary.parentElement, new Event("toggle")), 0); }
    if (label && !input && label.control && !label.control.contains(element)) label.control.click();
  };

  const root = createElement("html");
  const body = createElement("body");
  const content = createElement("div");
  content.held.set("id", "qa");
  root.append(createElement("head"), body);
  const [mark, flag] = [createElement("div"), createElement("div")];
  mark.held.set("id", "_mark").set("hidden", "");
  flag.held.set("id", "_flag").set("hidden", "");
  body.append(mark, flag, content);
  document.append(root);
  // Anki's reviewer page brings jQuery along.
  let random = createRandom("");
  Math.random = () => random();
  jQueryFor(window);

  /** `shown` once Anki would lift the curtain: after the hooks of `onUpdateHook`, not those that follow. */
  const show = async (html: string, shown: () => void) => {
    onUpdateHook.length = onShownHook.length = 0;
    content.replaceKids(parsed(html, content));
    // Anki replaces each script by a new one, in order, and that runs it.
    for (const old of Array.from(content.getElementsByTagName("script")) as any[]) {
      if (!old.isConnected) continue;
      const script = createElement("script");
      for (const [name, value] of old.held) script.held.set(name, value);
      script.textContent = old.textContent;
      if (script.getAttribute("src") !== null) { old.replaceWith(script); runScript(script); } else old.replaceWith(script);
      await null;
    }
    // Without `Promise.all`, which a card may have replaced.
    const call = async (hooks: any[]) => { for (const running of hooks.map(async (hook) => { try { await hook(); } catch (error) { failed(error); } })) await running; };
    await call(onUpdateHook);
    shown();
    await call(onShownHook);
  };
  const listens = (target: any) => /^on(?:click|change|input)$/m.test([...handlers.get(target)?.entries() ?? []].filter(([, value]) => value).map(([name]) => name).join("\n"))
    || ["onclick", "onchange", "oninput"].some((name) => target instanceof Element && target.hasAttribute(name))
    || Boolean(listeners.get(target)?.some((item) => /^(?:click|change|input|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend)$/.test(item.type)));
  /** What a click or an entry has an effect on: an element that listens itself, or a control below one that does. */
  const reachable = () => {
    const outside = [window, document, root, body].some(listens);
    const within = (element: any): boolean => element === content || !element ? outside || listens(content) : listens(element) || within(element.parentElement);
    return [...content.descendants()].filter((element: any) => listens(element) || (/^(?:button|select|input|textarea|summary)$/.test(element.localName) && within(element)));
  };
  /** Where a click hit is not known, so a card that asks cannot be played. */
  const press = (type: string) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true });
    for (const position of ["clientX", "clientY", "screenX", "screenY", "pageX", "pageY", "offsetX", "offsetY"]) Object.defineProperty(event, position, { get: () => refuse(`event.${position}`) });
    return event;
  };
  const attributesOf = (element: any) => Object.fromEntries([...element.held].filter(([name]: [string]) => /^(?:class|style|data-[\w-]+)$/.test(name)));
  const page = (): CardScriptPage => {
    const targets = new Map<any, number>(reachable().map((element, index) => [element, index]));
    if (Array.from(body.childNodes as any).some((node: any) => node instanceof Text && node.data.trim())) refuse("text beside the card");
    const around = (Array.from(body.children) as any[]).filter((node) => node !== content && node !== mark && node !== flag && node.localName !== "script" && node.localName !== "style" && isRendered(node) && (node.textContent!.trim() || node.querySelector("img,svg")));
    const parts = [content, ...around].filter((node: any) => node.isConnected);
    const elements: any[] = parts.flatMap((part: any) => [part, ...part.descendants()]);
    const styles = [...elements, ...document.head.descendants()].filter((node: any) => node.localName === "style").map((node: any) => node.textContent);
    // A copy carries what only properties hold: ticks, entries and the numbers of what can be clicked.
    const copy = createElement("div");
    copy.append(...parts.map((part: any) => part.cloneNode(true)));
    const copies: any[] = [...copy.descendants()];
    const sounds = new Map<any, string>();
    // The place of a clock closes, with the colon between its minutes and seconds.
    const leaveOut = (twin: any) => { twin.replaceKids([]); twin.held.set("style", [twin.getAttribute("style"), "display:none!important"].filter(Boolean).join(";")); };
    const stopped = new Set(copies.filter((_twin, index) => clocks.has(elements[index])));
    for (const twin of stopped) {
      const between: any[] = [];
      let next = twin.nextSibling;
      while (next && !stopped.has(next) && /^\s*:?\s*$/.test(next.textContent) && (next instanceof Text || (/^(?:span|label|b|strong|div)$/.test(next.localName) && !next.firstElementChild))) { between.push(next); next = next.nextSibling; }
      if (next && stopped.has(next)) for (const colon of between) if (colon instanceof Text) colon.data = " "; else leaveOut(colon);
    }
    stopped.forEach(leaveOut);
    elements.forEach((element: any, index: number) => {
      const twin = copies[index];
      if (element instanceof HTMLInputElement) { twin.toggleAttribute("checked", element.checked); if (element.value !== element.defaultValue && !/^(?:checkbox|radio)$/.test(element.type)) twin.held.set("value", element.value); }
      if (element instanceof HTMLTextAreaElement) twin.textContent = element.value;
      if (element instanceof HTMLOptionElement) twin.toggleAttribute("selected", element.selected);
      if (element instanceof HTMLScriptElement) twin.replaceKids([]);
      // Neither shows what it holds, and the text of both may look like markup.
      if (/^(?:style|template|noscript)$/.test(element.localName) || element.hasAttribute(TYPE_IN_ATTRIBUTE)) twin.remove();
      for (const name of [...twin.held.keys()]) if (/[<>"'=]/.test(name)) twin.held.delete(name);
      const sound = element.getAttribute(SOUND_ATTRIBUTE);
      if (sound !== null) sounds.set(twin, sound);
      twin.held.delete(TARGET_ATTRIBUTE);
      if (targets.has(element)) twin.held.set(TARGET_ATTRIBUTE, String(targets.get(element)));
    });
    // CoRe shows a link instead. What a script put together or waits to hear from is no page that the author names.
    if (pages().length && (listeners.get(window)?.some(({ type }: any) => type === "message") || window.onmessage)) refuse("page inside the card");
    for (const [index, element] of elements.entries()) if (element.localName === "iframe") {
      const address = element.getAttribute("src") ?? "";
      if (!isRendered(element) || computed(element, "visibility") !== "visible" || Number(computed(element, "opacity")) === 0) copies[index].remove();
      else if (!/^\s*(?:https?:)?\/\//i.test(address) || !written().has(address)) refuse("page inside the card");
    }
    for (const element of [copy, ...copy.descendants()] as any[]) for (const node of [...element.kids]) if (node instanceof Comment) node.remove();
    for (const [twin, name] of sounds) twin.replaceWith(document.createTextNode(`[sound:${name}]`));
    // Anki's own fold for a hint, while it is closed, is one that works without a script.
    for (const link of [...copy.descendants()].filter((element: any) => element.localName === "a" && element.getAttribute("class") === "hint")) {
      const target = /getElementById\('(hint[\da-z]+)'\)/.exec(link.getAttribute("onclick") ?? "")?.[1];
      const text = target && copy.querySelector(`#${target}`);
      if (!text || !/display:\s*none/.test(text.getAttribute("style") ?? "")) continue;
      const fold = createElement("details");
      const label = createElement("summary");
      label.append(...link.kids);
      fold.append(label, ...text.kids);
      link.replaceWith(fold);
      text.remove();
    }
    const shows = (address: string | null) => { if (address && mediaFile(address) === null) lacks(address); };
    const paints = (css: string | null) => { if (css) cssAddresses(css).forEach(shows); };
    for (const element of copy.descendants() as Iterable<any>) {
      if (/^(?:img|audio|video|source)$/.test(element.localName)) { shows(element.getAttribute("src")); shows(element.getAttribute("poster")); }
      if (element.localName === "image" && localName(element.getAttribute("href") ?? element.getAttribute("xlink:href") ?? "")) refuse("image inside a drawing");
      paints(element.getAttribute("style"));
    }
    styles.forEach(paints);
    // What a script starts and the styles hold back would stand there at once: the finished page starts at its end.
    if (side === "question" && ([...styles, ...[...copy.descendants()].map((element: any) => element.getAttribute("style") ?? "")].some((css) => isHeldBack(css)) || widens(elements, styles))) refuse("delayed transition");
    if (elements.some((element: any) => /^(?:object|embed)$/.test(element.localName) && isRendered(element))) refuse("page inside the card");
    if (parts[0] === content) copy.firstChild!.replaceWith(...copy.firstChild!.kids);
    // A card that lost its footing without a library is no whole card.
    for (const reason of unheard.values()) failed(reason);
    unheard.clear();
    const loss = errors.find((error) => error !== NO_NETWORK);
    if (offline.length && loss) refuse(`${offline[0]}: ${loss}`);
    return { html: copy.innerHTML.replaceAll(ORIGIN, ""), styles, body: attributesOf(body), root: attributesOf(root) };
  };

  const key = (name: string) => name.normalize("NFC").toLowerCase();
  let randoms: Record<CardScriptEvent["side"], () => number>;
  let side: CardScriptEvent["side"];
  let shown: { page: string; words: string[] };
  /** A transition that begins a second or more after its cause, takes five or keeps its time where this does not look; that of a width counts if `widths`. */
  const isHeldBack = (css: string, widths = false) => /transition|\\/i.test(css) && [...css.replace(/\/\*[^]*?\*\//g, "").replace(/\\([\da-f]{1,6})\s?/gi, (_escape, code) => String.fromCodePoint(Math.min(0x10ffff, parseInt(code, 16)))).matchAll(/transition(-delay)?(?:-duration)?\s*:([^;}]*)/gi)].some(([, delay, value]) =>
    /(?:var|calc|min|max|clamp|env)\(/i.test(value) || value.replace(/\([^()]*\)/g, "").split(",").some((part) => {
      const times = [...part.matchAll(/(?<![\w.-])(\d*\.?\d+(?:e[+-]?\d+)?)(m?s)\b/gi)].map(([, amount, unit]) => Number(amount) * (unit.toLowerCase() === "s" ? 1000 : 1));
      // The bar of a countdown takes long in its width; the display does not pass over, unless it is told to.
      return times[delay ? 0 : 1] >= 1000 || !(/^\s*width\b/i.test(part) ? !widths : /^\s*display\b/i.test(part) && !/allow-discrete/i.test(css)) && times[0] + (times[1] ?? 0) >= 5000;
    }));
  /** Whether a width that changes for long may uncover something: the bar of a countdown is empty and lies over nothing. */
  const widens = (elements: any[], styles: string[]) => {
    const growing = cssRules(styles.join("\n")).filter(({ body }) => isHeldBack(body, true)).map(({ selector }) => {
      try { return parseSelectors(selector, (() => { throw new SelectorSyntaxError(selector); }) as never); } catch { return null; }
    });
    const matches = (element: any, pseudo: boolean) => growing.some((selectors) => !selectors || selectors.some((selector) => Boolean(selector.pseudoElement) === pseudo && matchesSelector(selector, element, null)));
    /** Too low to hide a line of text. */
    const isThin = (element: any) => /^(?:\d|1[0-2])(?:\.\d+)?px$/.test(computed(element, "height", false));
    const covers = (element: any): boolean => element instanceof Element && (/^(?:absolute|fixed|sticky)$/.test(computed(element, "position"))
      || ["top", "bottom", "left", "right", "inset"].some((name) => computed(element, name, false)) || ["margin", "margin-top", "margin-bottom", "transform", "translate"].some((name) => computed(element, name, false).includes("-"))
      || covers(element.parentElement));
    return elements.some((element) => matches(element, true)
      || ((isHeldBack(element.getAttribute("style") ?? "", true) || matches(element, false)) && (element.textContent.trim() || /^(?:img|svg)$/.test(element.localName) || element.querySelector("img,svg") || (!isThin(element) && covers(element)))));
  };
  /** Text and pictures that can be seen. */
  const seen = () => {
    const words: string[] = [];
    const walk = (parent: any, visible: boolean) => {
      for (const child of parent.childNodes) {
        if (child instanceof Text) { if (visible) words.push(...child.data.split(/\s+/).filter(Boolean)); continue; }
        if (!(child instanceof Element) || clocks.has(child) || /^(?:script|style)$/.test(child.localName) || computed(child, "display") === "none" || Number(computed(child, "opacity")) === 0) continue;
        if (child.localName === "img") words.push(child.getAttribute("src") ?? "");
        walk(child, computed(child, "visibility") === "visible");
      }
    };
    walk(content, true);
    return words;
  };
  const start = (turn: Exclude<CardScriptTurn, { event: unknown } | { wait: true }>) => {
    side = "question" in turn ? "question" : "answer";
    if ("question" in turn) {
      input = turn;
      for (const name of [...Object.keys(input.files), ...input.media]) media[key(name)] = name;
      if (input.packaged) {
        packaged = Object.create(null) as Record<string, true>;
        for (const name of input.packaged) packaged[key(name)] = true;
      }
      // A back that repeats its front runs the front's scripts again: they must mix the options as before.
      randoms = { question: createRandom(input.seed), answer: createRandom(input.seed) };
      root.setAttribute("class", input.night ? "night-mode" : "");
      body.setAttribute("class", `card card${input.ordinal} isWin${input.night ? " nightMode night_mode" : ""}`);
    } else {
      for (const element of content.descendants()) if (element instanceof HTMLMediaElement) element.pause();
      // Timers outlive the turn. Where the back holds the same scripts, it starts them anew, and what they were still to
      // write would come twice; what found nothing to write may wait for the back.
      const scripts: string[] = input.question.match(/<script\b[^]*?(?:<\/script>|$)/gi) ?? [];
      const anew = scripts.length > 0 && scripts.every((script) => turn.answer.includes(script));
      if (anew) timers = timers.filter(({ trail }) => trail.runs && !trail.writes && !trail.counts.size);
    }
    const html = "question" in turn ? turn.question : turn.answer;
    shownHtml += html;
    shownAddresses = undefined;
    random = randoms[side];
    let finished = false;
    show(html, () => { finished = true; }).catch(failed);
    advance(now + SETTLE);
    if (!finished) refuse("page never shown");
  };
  const act = ({ target: number, value }: CardScriptEvent) => {
    const target: any = reachable()[number];
    if (!target) return;
    if (value !== undefined && "value" in target) { target.value = value; for (const type of ["input", "change"]) dispatch(target, new Event(type, { bubbles: true })); }
    else {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) dispatch(target, press(type));
      activate(target, press("click"));
    }
    advance(now + SETTLE);
  };
  /** Whether a clock left out took words along. */
  const leavesText = () => [...clocks].some((element) => !isBare(element.textContent ?? ""));
  /** What the card still comes to; `keeps` if it only adds to what was seen. */
  const wait = () => {
    const before = new Map([...clocks].map((element) => [element, element.textContent ?? ""]));
    const since = now;
    wrote = false;
    advance(now + LATE, LOOP);
    let late = timers.some(({ trail }) => trail.writes || !trail.runs || trail.runs >= LOOP) || leavesText() || [...before.values()].some((text) => !isBare(text))
      // Every clock changes within a minute, except where it stands at zero.
      || [...before].some(([element, text]) => clocks.has(element) && Number(text) !== 0 && !timers.some(({ trail }) => trail.counts.get(element)?.at! >= since))
      || timers.some(({ trail }) => [...trail.counts].some(([element, { text, still }]) => clocks.has(element) && still.some((index) => /[1-9]/.test(figures(text)[index]))));
    for (const [element, text] of before) if (!clocks.has(element)) {
      const end = element.textContent ?? "";
      // Someone who has only just looked is not told that the time is up. What else than `0:14` leads to a word may have counted down to the answer.
      const says = end.length <= BRIEF && /\p{L}/u.test(end) && digits(end) !== digits(text) && !(element as any).querySelector?.("img");
      if (says || !/[\p{L}1-9]/u.test(end)) clocks.add(element);
      late ||= says && !/\d:\d\d/.test(text);
    }
    const later = page();
    const same = stringify(later) === shown.page;
    let at = 0;
    if (!same && side === "answer") for (const word of seen()) if (at < shown.words.length && word.includes(shown.words[at])) at += 1;
    const keeps = !same && side === "answer" && at === shown.words.length;
    return { ...later, keeps, late: late || (!same && !keeps) || (side === "question" && wrote) };
  };
  /**
   * Called with the front, each click on it and then, once that is finished, with the back: until then no memory of this
   * machine holds it. Whoever asks to `wait` decides afterwards whether that has happened.
   */
  return (turn: CardScriptTurn): string => {
    if ("wait" in turn) return stringify({ ...wait(), errors });
    if ("event" in turn) act(turn.event); else start(turn);
    const result = page();
    shown = { page: stringify(result), words: side === "answer" && timers.length ? seen() : [] };
    return stringify({ ...result, late: leavesText(), waits: timers.length > 0, errors });
  };
}
