/**
 * Rewrites the compiled interpreter so that ending does not depend on the interpreter being right: every loop turn, every
 * call and every copied block of memory takes from a budget, and at zero the machine stops. Nothing in the module can
 * run on without passing one of these places. Imports become stops, so the result has no way out at all.
 */
export const FUEL = "fuel";
/** Bytes of native stack that one instance may use by this estimate; the smallest worker stack (Safari) holds 512 KiB. */
export const STACK_BUDGET = 640 * 1024;

const VOID = 0x40;
const [I32, F32, F64] = [0x7f, 0x7d, 0x7c];
const [UNREACHABLE, BLOCK, LOOP, IF, ELSE, END, BR, BR_IF, BR_TABLE, RETURN, CALL, CALL_INDIRECT] = [0x00, 0x02, 0x03, 0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11];
const [LOCAL_GET, GLOBAL_GET, GLOBAL_SET, I32_CONST, F64_NE, I32_EQZ, I32_LT_U, I32_GT_U, I32_ADD, I32_SUB, I32_SHR_U, F32_DEMOTE] = [0x20, 0x23, 0x24, 0x41, 0x62, 0x45, 0x49, 0x4b, 0x6a, 0x6b, 0x76, 0xb6];

function unsigned(value: number): number[] {
  const bytes: number[] = [];
  do { bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0)); value >>>= 7; } while (value);
  return bytes;
}
function signed(value: number): number[] {
  const bytes: number[] = [];
  for (;;) {
    const byte = value & 0x7f;
    value >>= 7;
    if ((value === 0 && !(byte & 0x40)) || (value === -1 && byte & 0x40)) return [...bytes, byte];
    bytes.push(byte | 0x80);
  }
}

class Reader {
  position = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  get done() { return this.position >= this.bytes.length; }
  byte() { return this.bytes[this.position++]; }
  number() {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = this.byte();
      value |= (byte & 0x7f) << shift;
      if (!(byte & 0x80)) return value >>> 0;
    }
  }
  skipNumber() { while (this.byte() & 0x80); }
  take(length: number) { return this.bytes.subarray(this.position, this.position += length); }
  rest() { return this.bytes.subarray(this.position); }
}

type Opcode = { code: number; sub: number; start: number; end: number };

/** One instruction with its immediates; an unknown one fails the build. */
function instruction(reader: Reader): Opcode {
  const start = reader.position;
  const code = reader.byte();
  let sub = -1;
  if (code === BLOCK || code === LOOP || code === IF || code === BR || code === BR_IF || code === CALL || (code >= 0x20 && code <= 0x26) || code === I32_CONST || code === 0x42 || code === 0x3f || code === 0x40 || code === 0xd0 || code === 0xd2) reader.skipNumber();
  else if (code === BR_TABLE) for (let count = reader.number() + 1; count > 0; count -= 1) reader.skipNumber();
  else if (code === CALL_INDIRECT || (code >= 0x28 && code <= 0x3e)) { reader.skipNumber(); reader.skipNumber(); }
  else if (code === 0x43) reader.take(4);
  else if (code === 0x44) reader.take(8);
  else if (code === 0x1c) for (let count = reader.number(); count > 0; count -= 1) reader.skipNumber();
  else if (code === 0xfc) {
    sub = reader.number();
    if (sub === 10) reader.take(2);
    else if (sub === 11) reader.take(1);
    else if (sub > 7) throw new Error(`Unbekannter Befehl 0xfc ${sub}`);
  } else if (!(code <= 0x01 || code === ELSE || code === END || code === RETURN || code === 0x1a || code === 0x1b || (code >= 0x45 && code <= 0xc4) || code === 0xd1)) throw new Error(`Unbekannter Befehl 0x${code.toString(16)}`);
  return { code, sub, start, end: reader.position };
}

const vector = (items: ArrayLike<number>[]) => concat([unsigned(items.length), ...items]);
function concat(parts: ArrayLike<number>[]) {
  const output = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let position = 0;
  for (const part of parts) { output.set(part, position); position += part.length; }
  return output;
}

interface Sections { custom: Uint8Array[]; byId: Map<number, Uint8Array> }
function sections(module: Uint8Array): Sections {
  const reader = new Reader(module);
  reader.take(8);
  const result: Sections = { custom: [], byId: new Map() };
  while (!reader.done) {
    const id = reader.byte();
    const body = reader.take(reader.number());
    if (id === 0) result.custom.push(body);
    else result.byId.set(id, body);
  }
  return result;
}

function functionType(reader: Reader) {
  const start = reader.position;
  if (reader.byte() !== 0x60) throw new Error("Unbekannter Typ");
  const values = () => [...reader.take(reader.number())];
  const parameters = values();
  const results = values();
  return { parameters, results, bytes: reader.bytes.subarray(start, reader.position) };
}

const list = <T>(body: Uint8Array | undefined, read: (reader: Reader) => T): T[] => {
  if (!body) return [];
  const reader = new Reader(body);
  return Array.from({ length: reader.number() }, () => read(reader));
};
function globals(body: Uint8Array | undefined) {
  return list(body, (reader) => {
    const start = reader.position;
    reader.take(2);
    while (instruction(reader).code !== END);
    return reader.bytes.subarray(start, reader.position);
  });
}

/** Takes one unit, or stops. */
const spend = (fuel: number) => [GLOBAL_GET, ...unsigned(fuel), I32_EQZ, IF, VOID, UNREACHABLE, END, GLOBAL_GET, ...unsigned(fuel), I32_CONST, 1, I32_SUB, GLOBAL_SET, ...unsigned(fuel)];
const enter = (stack: number, size: number) => [
  GLOBAL_GET, ...unsigned(stack), I32_CONST, ...signed(size), I32_ADD, GLOBAL_SET, ...unsigned(stack),
  GLOBAL_GET, ...unsigned(stack), I32_CONST, ...signed(STACK_BUDGET), I32_GT_U, IF, VOID, UNREACHABLE, END,
];
const leave = (stack: number, size: number) => [GLOBAL_GET, ...unsigned(stack), I32_CONST, ...signed(size), I32_SUB, GLOBAL_SET, ...unsigned(stack)];
/** A block of memory costs one unit per 16 bytes. */
const block = (fuel: number, operation: number[]) => [
  0, GLOBAL_GET, ...unsigned(fuel), LOCAL_GET, 2, I32_CONST, 4, I32_SHR_U, I32_LT_U, IF, VOID, UNREACHABLE, END,
  GLOBAL_GET, ...unsigned(fuel), LOCAL_GET, 2, I32_CONST, 4, I32_SHR_U, I32_SUB, GLOBAL_SET, ...unsigned(fuel),
  LOCAL_GET, 0, LOCAL_GET, 1, LOCAL_GET, 2, ...operation, END,
];

export function harden(module: Uint8Array): Uint8Array<ArrayBuffer> {
  const { byId } = sections(module);
  const types = list(byId.get(1), functionType);
  const imports = list(byId.get(2), (reader) => {
    reader.take(reader.number());
    reader.take(reader.number());
    if (reader.byte() !== 0) throw new Error("Nur Funktionen dürfen importiert sein.");
    return reader.number();
  });
  const functions = [...imports, ...list(byId.get(3), (reader) => reader.number())];
  const globalList = globals(byId.get(6));
  const [fuel, stack] = [globalList.length, globalList.length + 1];
  const typeOf = (parameters: number[], results: number[]) => {
    const known = types.findIndex((type) => `${type.parameters}|${type.results}` === `${parameters}|${results}`);
    return known >= 0 ? known : types.push({ parameters, results, bytes: concat([[0x60], unsigned(parameters.length), parameters, unsigned(results.length), results]) }) - 1;
  };
  const added = [
    { type: typeOf([I32, I32, I32], []), body: block(fuel, [0xfc, 10, 0, 0]) },
    { type: typeOf([I32, I32, I32], []), body: block(fuel, [0xfc, 11, 0]) },
    // Processors disagree on the sign of a new NaN; a script could read it from a Float32Array.
    { type: typeOf([F64], [F32]), body: [0, LOCAL_GET, 0, LOCAL_GET, 0, F64_NE, IF, F32, 0x43, 0, 0, 0xc0, 0x7f, ELSE, LOCAL_GET, 0, F32_DEMOTE, END, END] },
  ];
  const [copy, fill, demote] = added.map((_item, index) => functions.length + index);

  const bodies = list(byId.get(10), (reader) => reader.take(reader.number())).map((source, index) => {
    const reader = new Reader(source);
    const type = types[functions[imports.length + index]];
    let slots = type.parameters.length;
    for (let groups = reader.number(); groups > 0; groups -= 1) { slots += reader.number(); reader.byte(); }
    const size = 64 + slots * 8;
    if (type.results.length > 1) throw new Error("Mehrere Rückgabewerte sind nicht vorgesehen.");
    const output: ArrayLike<number>[] = [source.subarray(0, reader.position), spend(fuel), enter(stack, size), [BLOCK, type.results[0] ?? VOID]];
    let depth = 0;
    while (!reader.done) {
      const { code, sub, start, end } = instruction(reader);
      if (code === BLOCK || code === LOOP || code === IF) depth += 1;
      if (code === END) depth -= 1;
      // The block around the body takes the place of the function for every jump out of it.
      if (code === RETURN) output.push([BR, ...unsigned(depth)]);
      else if (code === 0xfc && sub === 10) output.push([CALL, ...unsigned(copy)]);
      else if (code === 0xfc && sub === 11) output.push([CALL, ...unsigned(fill)]);
      else if (code === F32_DEMOTE) output.push([CALL, ...unsigned(demote)]);
      else output.push(source.subarray(start, end));
      if (code === LOOP) output.push(spend(fuel));
    }
    return concat([...output, leave(stack, size), [END]]);
  });
  const code = [...imports.map(() => [0, UNREACHABLE, END]), ...bodies, ...added.map((item) => item.body)].map((body) => concat([unsigned(body.length), body]));
  const zero = [I32, 1, I32_CONST, 0, END];
  const name = [...new TextEncoder().encode(FUEL)];
  const exported = new Reader(byId.get(7)!);
  const exportCount = exported.number();
  const replaced = new Map<number, Uint8Array>([
    [1, vector(types.map((type) => type.bytes))],
    [3, vector([...functions, ...added.map((item) => item.type)].map(unsigned))],
    [6, vector([...globalList, zero, zero])],
    [7, concat([unsigned(exportCount + 1), exported.rest(), [name.length, ...name, 3], unsigned(fuel)])],
    [10, vector(code)],
  ]);
  const output: ArrayLike<number>[] = [module.subarray(0, 8)];
  for (const id of [1, 3, 4, 5, 6, 7, 8, 9, 12, 10, 11]) {
    const body = replaced.get(id) ?? byId.get(id);
    if (body) output.push([id], unsigned(body.length), body);
  }
  return concat(output);
}

/**
 * Reads a finished module and names every place that breaks a promise. It shares only the decoding with `harden`, not
 * what that added, so it also judges a file that was changed afterwards.
 */
export function inspectEngine(module: Uint8Array) {
  const { byId } = sections(module);
  const problems: string[] = [];
  if (byId.has(2)) problems.push("Das Modul hat Importe.");
  const fuelExport = list(byId.get(7), (reader) => ({ name: new TextDecoder().decode(reader.take(reader.number())), kind: reader.byte(), index: reader.number() }))
    .find((item) => item.name === FUEL && item.kind === 3);
  const memory = new Reader(byId.get(5)!);
  if (memory.number() !== 1 || !(memory.byte() & 1)) problems.push("Der Speicher hat keine Obergrenze.");
  memory.number();
  const maximumPages = memory.number();
  if (!fuelExport) return { problems: [...problems, "Das Budget fehlt."], loops: 0, functions: 0, maximumPages };
  const fuel = fuelExport.index;
  const check = spend(fuel);
  let loops = 0;
  const bodies = list(byId.get(10), (reader) => reader.take(reader.number()));
  bodies.forEach((source, index) => {
    const reader = new Reader(source);
    for (let groups = reader.number(); groups > 0; groups -= 1) { reader.number(); reader.byte(); }
    const paidAt = (position: number) => check.every((byte, offset) => source[position + offset] === byte);
    const entry = reader.position;
    const paidEntry = paidAt(entry);
    // Writes to the budget other than the known taking of it would refill it.
    const refills: number[] = [];
    let calls = false;
    let writes = 0;
    while (!reader.done) {
      const { code, sub, start, end } = instruction(reader);
      if (code === LOOP) {
        loops += 1;
        if (!paidAt(end)) problems.push(`Funktion ${index}: Schleife ohne Zähler`);
      }
      if (code === CALL || code === CALL_INDIRECT) calls = true;
      if (code === 0xfc && sub >= 8) {
        writes += 1;
        if (source.join() !== block(fuel, [...source.subarray(start, end)]).join()) problems.push(`Funktion ${index}: Speicherblock ohne Zähler`);
      }
      if (code === GLOBAL_SET && source.subarray(start + 1, end).join() === unsigned(fuel).join() && !paidAt(end - check.length)) refills.push(start);
    }
    if (refills.length && !writes) problems.push(`Funktion ${index}: verändert das Budget`);
    if (!paidEntry && calls) problems.push(`Funktion ${index}: Aufruf ohne Zähler`);
  });
  return { problems, loops, functions: bodies.length, maximumPages };
}
