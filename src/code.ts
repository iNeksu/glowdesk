import { mirekToRgb, toRgb } from "./color.ts";
import { mixColors, noise, random } from "./math.ts";

// A small language for effects. Code shared by strangers can only do arithmetic, unlike JavaScript.

/** A number, or a color as red, green and blue from 0 to 1. */
type Value = number | number[];
export type Scope = { t: number; i: number; n: number };
type Node = (vars: Record<string, Value>) => Value;

export class CodeError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

const TAU = Math.PI * 2;
const num = (value: Value) => (typeof value === "number" ? value : Math.max(...value));
const color = (value: Value) => (typeof value === "number" ? [value, value, value] : value);
const fract = (x: number) => x - Math.floor(x);
const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));

/** Applies to numbers, and to each channel of a color. */
function each(f: (...args: number[]) => number) {
  return (...args: Value[]): Value =>
    args.some(Array.isArray)
      ? [0, 1, 2].map((channel) => f(...args.map((arg) => (typeof arg === "number" ? arg : arg[channel]))))
      : f(...(args as number[]));
}

type Fn = { args: [min: number, max: number]; run: (vars: Record<string, Value>, ...args: Value[]) => Value };
const fn = (min: number, max: number, f: (...args: number[]) => number): Fn => ({ args: [min, max], run: (_, ...a) => each(f)(...a) });
/** Repeats every `args[0]` seconds, shifted by a share of that. */
const cycle = (max: number, f: (x: number, ...rest: number[]) => number): Fn => ({
  args: [1, max],
  run: ({ t }, period, shift = 0, ...rest) => f(fract(num(t) / (num(period) || 1) + num(shift)), ...rest.map(num)),
});

const bump = (x: number, at: number, width: number) => Math.exp(-(((x - at) / width) ** 2));
export const heartbeat = (x: number) => clamp(bump(x, 0.18, 0.08) + 0.7 * bump(x, 0.45, 0.11));

export const FUNCTIONS: Record<string, Fn> = {
  sin: fn(1, 1, Math.sin),
  cos: fn(1, 1, Math.cos),
  abs: fn(1, 1, Math.abs),
  floor: fn(1, 1, Math.floor),
  ceil: fn(1, 1, Math.ceil),
  round: fn(1, 1, Math.round),
  fract: fn(1, 1, fract),
  sqrt: fn(1, 1, (x) => Math.sqrt(Math.max(0, x))),
  exp: fn(1, 1, Math.exp),
  log: fn(1, 1, Math.log),
  pow: fn(2, 2, Math.pow),
  mod: fn(2, 2, (a, b) => a - b * Math.floor(a / b)),
  min: fn(2, 8, Math.min),
  max: fn(2, 8, Math.max),
  clamp: fn(1, 3, clamp),
  smooth: fn(3, 3, (from, to, x) => {
    const s = clamp((x - from) / (to - from));
    return s * s * (3 - 2 * s);
  }),
  mix: {
    args: [3, 3],
    run: (_, a, b, x) =>
      typeof a === "number" && typeof b === "number" ? a + (b - a) * num(x) : mixColors(color(a), color(b), clamp(num(x))),
  },
  noise: fn(1, 1, noise),
  random: fn(1, 1, (x) => random(Math.floor(x))),
  wave: cycle(2, (x) => 0.5 - 0.5 * Math.cos(TAU * x)),
  tri: cycle(2, (x) => 1 - Math.abs(2 * x - 1)),
  saw: cycle(2, (x) => x),
  square: cycle(3, (x, width = 0.5) => (x < width ? 1 : 0)),
  heart: cycle(2, heartbeat),
  hsv: {
    args: [3, 3],
    run: (_, h, s, v) =>
      toRgb({ hue: fract(num(h) / 360) * 360, saturation: clamp(num(s), 0, 100) }).map((c) => c * clamp(num(v) / 100)),
  },
  rgb: { args: [3, 3], run: (_, ...channels) => channels.map((v) => clamp(num(v) / 255)) },
  kelvin: { args: [1, 1], run: (_, k) => mirekToRgb(1e6 / clamp(num(k), 1000, 10000)).map((v) => v / 255) },
  palette: {
    args: [3, 13],
    run: (_, x, ...colors) => {
      const at = fract(num(x)) * colors.length;
      const index = Math.floor(at);
      return mixColors(color(colors[index]), color(colors[(index + 1) % colors.length]), at - index);
    },
  },
};

const OPERATORS: Record<string, [power: number, f: (a: number, b: number) => number]> = {
  "||": [1, (a, b) => (a || b ? 1 : 0)],
  "&&": [2, (a, b) => (a && b ? 1 : 0)],
  "==": [3, (a, b) => (a === b ? 1 : 0)],
  "!=": [3, (a, b) => (a !== b ? 1 : 0)],
  "<": [4, (a, b) => (a < b ? 1 : 0)],
  ">": [4, (a, b) => (a > b ? 1 : 0)],
  "<=": [4, (a, b) => (a <= b ? 1 : 0)],
  ">=": [4, (a, b) => (a >= b ? 1 : 0)],
  "+": [5, (a, b) => a + b],
  "-": [5, (a, b) => a - b],
  "*": [6, (a, b) => a * b],
  "/": [6, (a, b) => a / b],
  "%": [6, (a, b) => a - b * Math.floor(a / b)],
  "^": [8, (a, b) => a ** b],
};
const OUTPUTS = ["color", "hue", "sat", "bright"];
const GIVEN = ["t", "i", "n", "pi"];
const DEEPEST = 60;

type Token = { text: string; line: number };

function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let depth = 0;
  code.split("\n").forEach((source, index) => {
    const line = index + 1;
    const pattern = /\s+|(?:#|\/\/).*|(\d+\.?\d*|\.\d+|[A-Za-z_]\w*|\|\||&&|[=!<>]=|[-+*/%^<>=(),?:;])/y;
    while (pattern.lastIndex < source.length) {
      const at = pattern.lastIndex;
      const match = pattern.exec(source);
      if (!match) throw new CodeError(`"${source[at]}" does not belong here`, line);
      if (!match[1]) continue;
      if (match[1] === "(") depth++;
      if (match[1] === ")") depth--;
      tokens.push({ text: match[1], line });
    }
    // A line ends a statement unless a bracket is open.
    if (depth <= 0) tokens.push({ text: ";", line });
  });
  tokens.push({ text: "", line: code.split("\n").length });
  return tokens;
}

/** Turns code into a function from a moment to a color. Throws a `CodeError` that says what is wrong. */
export function compileCode(code: string): (scope: Scope) => number[] {
  const tokens = tokenize(code);
  const known = new Set(GIVEN);
  const statements: [name: string, value: Node][] = [];
  let at = 0;
  let depth = 0;

  const peek = () => tokens[at];
  const fail = (message: string, token = peek()) => new CodeError(message, token.line);
  function expect(text: string) {
    if (peek().text !== text) {
      const found = peek().text;
      throw fail(`Expected "${text}" ${!found || found === ";" ? "before the end of the line" : `before "${found}"`}`);
    }
    at++;
  }

  function primary(): Node {
    const token = tokens[at++];
    const { text } = token;
    if (/^[\d.]/.test(text)) {
      const value = Number(text);
      return () => value;
    }
    if (text === "(") {
      const inner = expression(0);
      expect(")");
      return inner;
    }
    if (text === "-") {
      const inner = expression(7);
      return (vars) => each((x) => -x)(inner(vars));
    }
    if (!/^\w/.test(text)) throw fail(text && text !== ";" ? `"${text}" is missing a value before it` : "A value is missing", token);
    if (peek().text === "(") {
      if (!Object.hasOwn(FUNCTIONS, text)) throw fail(`There is no function called ${text}`, token);
      const { args: [min, max], run } = FUNCTIONS[text];
      const args: Node[] = [];
      at++;
      while (peek().text !== ")") {
        args.push(expression(0));
        if (peek().text !== ")") expect(",");
      }
      at++;
      if (args.length < min || args.length > max)
        throw fail(`${text} takes ${min === max ? min : `${min} to ${max}`} values, not ${args.length}`, token);
      return (vars) => run(vars, ...args.map((arg) => arg(vars)));
    }
    if (Object.hasOwn(FUNCTIONS, text)) throw fail(`${text} needs brackets, like ${text}(...)`, token);
    if (!known.has(text)) throw fail(`${text} has no value yet`, token);
    return (vars) => vars[text];
  }

  function expression(power: number): Node {
    if (++depth > DEEPEST) throw fail("Too many brackets inside each other");
    let left = primary();
    for (;;) {
      const operator = peek().text;
      if (operator === "?" && power === 0) {
        at++;
        const [test, yes] = [left, expression(0)];
        expect(":");
        const no = expression(0);
        left = (vars) => (num(test(vars)) ? yes(vars) : no(vars));
        continue;
      }
      if (!Object.hasOwn(OPERATORS, operator) || OPERATORS[operator][0] <= power) break;
      at++;
      const [strength, f] = OPERATORS[operator];
      const [a, b, run] = [left, expression(operator === "^" ? strength - 1 : strength), each(f)];
      left = (vars) => run(a(vars), b(vars));
    }
    depth--;
    return left;
  }

  while (peek().text) {
    if (peek().text === ";") {
      at++;
      continue;
    }
    const token = tokens[at++];
    if (!/^[A-Za-z_]/.test(token.text) || peek().text !== "=")
      throw fail("Each line sets a value, like hue = 200", token);
    if (GIVEN.includes(token.text) || Object.hasOwn(FUNCTIONS, token.text)) throw fail(`${token.text} is taken, pick another name`, token);
    at++;
    statements.push([token.text, expression(0)]);
    if (peek().text !== ";") throw fail(`"${peek().text}" does not belong here`);
    known.add(token.text);
  }
  if (!OUTPUTS.some((name) => known.has(name))) throw new CodeError("Set color, or hue, sat and bright", 1);

  return ({ t, i, n }) => {
    const vars: Record<string, Value> = { t, i, n, pi: Math.PI };
    for (const [name, value] of statements) vars[name] = value(vars);
    const { hue = 0, sat = 100, bright = 100 } = vars;
    const result = vars.color ?? FUNCTIONS.hsv.run(vars, hue, sat, bright);
    // Dividing by zero must not reach a light.
    return color(result).map((v) => (Number.isFinite(v) ? clamp(v) : 0));
  };
}
