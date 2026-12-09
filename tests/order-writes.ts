// EVERY DRAWING ORDER A SOURCE SETS, READ FROM ITS SYNTAX TREE: a text pattern misses a write spelled another way
// (`renderOrder=13`, `+=`, `Object.assign(m, { renderOrder: 13 })`, a number behind a named const), so the source is parsed
// and each value an order is given is traced back to where it comes from. Test support for tests/orders.test.ts.
import { parseAst } from "rolldown/parseAst";

/** Where an order may come from. `tables`: tables read by a key (`COLONY_ORDER.tag`), imported or the module's own const;
 *  `fns`: functions whose result is an order, each with the position of an argument that is itself an order and is traced
 *  too (`fillOrder(plate)`), or null when none is (`labelOrder(on)`, `powerOrderOf(kind)`); `consts`: imported orders by name;
 *  `helpers`: local functions that set the order they're given, by the position of that argument, so each call's argument is
 *  traced instead. A read of `.renderOrder` is an order already set, and every write of one is held here. */
export interface OrderRules { tables: readonly string[]; fns: Readonly<Record<string, number | null>>; consts: readonly string[]; helpers: Readonly<Record<string, number>>;
  /** The tables and order functions this file declares itself (it owns them): only these count as its own consts, so a file
   *  can't shadow another's table with numbers of its own. */
  own?: readonly string[] }
/** One write of an order: its line, its source text, and why it's refused, or null when it traces to an allowed source. */
export interface OrderWrite { line: number; text: string; refused: string | null }

type Node = { type: string; start: number; end: number; [k: string]: any };
type Binding = { kind: "import"; name: string } | { kind: "param"; fn: string | null; def: Node | null }
  | { kind: "var"; init: Node | null; isConst: boolean } | { kind: "other" };
type Scope = Map<string, Binding>;

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const WRAPPERS = new Set(["ParenthesizedExpression", "TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "TSTypeAssertion", "ChainExpression"]);

const isOrderKey = (n: Node | null | undefined) => !!n && ((n.type === "Identifier" && n.name === "renderOrder") || (n.type === "Literal" && n.value === "renderOrder"));

export function orderWrites(src: string, rules: OrderRules): OrderWrite[] {
  const ast = parseAst(src, { lang: "ts" }) as unknown as Node;
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  const out: OrderWrite[] = [];

  const lookup = (scopes: Scope[], name: string): Binding | null => {
    for (let i = scopes.length - 1; i >= 0; i--) { const b = scopes[i].get(name); if (b) return b; }
    return null;
  };
  /** A binding that is an order table: imported under a table's name, or the module's own const of that name. */
  const isTable = (b: Binding | null, local: string) =>
    (b?.kind === "import" && rules.tables.includes(b.name)) || (b?.kind === "var" && b.isConst && rules.tables.includes(local) && !!rules.own?.includes(local));

  /** Why `v` isn't an allowed order, or null when it traces to one. `seen` stops a const that names itself. */
  const why = (v: Node | null, scopes: Scope[], seen = new Set<Node>()): string | null => {
    if (!v) return "no value";
    if (WRAPPERS.has(v.type)) return why(v.expression, scopes, seen);
    if (v.type === "ConditionalExpression") return why(v.consequent, scopes, seen) ?? why(v.alternate, scopes, seen);
    if (v.type === "AssignmentExpression" && v.operator === "=") return why(v.right, scopes, seen);
    if (v.type === "Literal" || v.type === "UnaryExpression" || v.type === "TemplateLiteral") return "a number, not a named order";
    if (v.type === "BinaryExpression") return "computed here, not a named order";
    if (v.type === "Identifier") {
      const b = lookup(scopes, v.name);
      if (!b) return `${v.name}: not declared in this file`;
      if (b.kind === "import") return rules.consts.includes(b.name) ? null : `${v.name}: an import that isn't an order`;
      if (b.kind === "param") return b.fn && b.fn in rules.helpers ? (b.def ? why(b.def, scopes, seen) : null) : `${v.name}: a parameter of a function that isn't an order helper`;
      if (b.kind === "var") {
        if (!b.isConst || !b.init) return `${v.name}: not a const with a value`;
        if (seen.has(b.init)) return `${v.name}: names itself`;
        return why(b.init, scopes, new Set([...seen, b.init]));
      }
      return `${v.name}: not an order`;
    }
    if (v.type === "MemberExpression") {
      if (v.computed) return "read by a computed key";
      if (v.property.name === "renderOrder") return null;   // (an order already set: its write is held here)
      let obj: Node = v.object;
      while (WRAPPERS.has(obj.type)) obj = obj.expression;
      if (obj.type === "Identifier") {
        const b = lookup(scopes, obj.name);
        if (isTable(b, obj.name)) return null;
        if (b?.kind === "var" && b.isConst && b.init?.type === "Identifier") {   // (a const naming a table)
          if (isTable(lookup(scopes, b.init.name), b.init.name)) return null;
        }
      }
      return `${src.slice(v.start, v.end)}: not read from an order table`;
    }
    if (v.type === "CallExpression") {
      const name = v.callee.type === "Identifier" ? v.callee.name : null;
      const c = name ? lookup(scopes, name) : null;
      const fn = c?.kind === "import" ? c.name : c?.kind === "var" && c.isConst && name && rules.own?.includes(name) ? name : null;
      if (!fn || !(fn in rules.fns)) return `${src.slice(v.callee.start, v.callee.end)}(): not an order function`;
      const i = rules.fns[fn];
      if (i === null) return null;
      const arg = why(v.arguments[i] ?? null, scopes, seen);
      return arg && `${fn}(): its order argument, ${arg}`;
    }
    return `${v.type}: not a named order`;
  };

  const record = (at: Node, value: Node | null, scopes: Scope[], refused?: string) =>
    out.push({ line: lineAt(at.start), text: src.slice(at.start, at.end).slice(0, 160), refused: refused ?? why(value, scopes) });

  /** Names a statement list declares, before any of it runs (consts, functions, imports). */
  const declare = (scope: Scope, body: Node[]) => {
    for (const s0 of body) {
      const s = s0.type === "ExportNamedDeclaration" && s0.declaration ? s0.declaration : s0;
      if (s.type === "ImportDeclaration") for (const sp of s.specifiers) scope.set(sp.local.name, sp.type === "ImportSpecifier" ? { kind: "import", name: sp.imported.name ?? sp.imported.value } : { kind: "other" });
      if (s.type === "VariableDeclaration") for (const d of s.declarations) declareVar(scope, d, s.kind === "const");
      if (s.type === "FunctionDeclaration" && s.id) scope.set(s.id.name, { kind: "other" });
    }
  };
  const declareVar = (scope: Scope, d: Node, isConst: boolean) => {
    if (d.id.type === "Identifier") scope.set(d.id.name, { kind: "var", init: d.init ?? null, isConst });
    else for (const name of patternNames(d.id)) scope.set(name, { kind: "other" });
  };
  const patternNames = (p: Node | null): string[] => {
    if (!p) return [];
    if (p.type === "Identifier") return [p.name];
    if (p.type === "AssignmentPattern") return patternNames(p.left);
    if (p.type === "RestElement") return patternNames(p.argument);
    if (p.type === "ArrayPattern") return p.elements.flatMap(patternNames);
    if (p.type === "ObjectPattern") return p.properties.flatMap((q: Node) => patternNames(q.type === "RestElement" ? q.argument : q.value));
    return [];
  };

  const walk = (n: Node | null, scopes: Scope[], fnName: string | null = null): void => {
    if (!n || typeof n.type !== "string") return;
    if (n.type === "Program" || n.type === "BlockStatement" || n.type === "StaticBlock") {
      const scope: Scope = new Map();
      declare(scope, n.body);
      const inner = [...scopes, scope];
      for (const s of n.body) walk(s, inner);
      return;
    }
    if (FUNCTIONS.has(n.type)) {
      const scope: Scope = new Map(), name = n.id?.name ?? fnName;
      for (const p of n.params) {
        if (p.type === "Identifier") scope.set(p.name, { kind: "param", fn: name, def: null });
        else if (p.type === "AssignmentPattern" && p.left.type === "Identifier") { scope.set(p.left.name, { kind: "param", fn: name, def: p.right }); walk(p.right, scopes); }
        else for (const x of patternNames(p)) scope.set(x, { kind: "other" });
      }
      const inner = [...scopes, scope];
      if (n.body?.type === "BlockStatement") walk(n.body, inner); else walk(n.body, inner);
      return;
    }
    if (n.type === "ForOfStatement" || n.type === "ForInStatement" || n.type === "ForStatement") {
      const scope: Scope = new Map(), head = n.type === "ForStatement" ? n.init : n.left;
      if (head?.type === "VariableDeclaration") for (const d of head.declarations) for (const x of patternNames(d.id)) scope.set(x, { kind: "other" });
      const inner = [...scopes, scope];
      for (const k of ["init", "test", "update", "left", "right", "body"]) walk(n[k], inner);
      return;
    }
    if (n.type === "CatchClause") {
      const scope: Scope = new Map();
      for (const x of patternNames(n.param)) scope.set(x, { kind: "other" });
      walk(n.body, [...scopes, scope]);
      return;
    }
    if (n.type === "VariableDeclarator") {
      walk(n.init, scopes, n.id.type === "Identifier" ? n.id.name : null);
      return;
    }
    // the writes
    if (n.type === "AssignmentExpression" && n.left.type === "MemberExpression" && (isOrderKey(n.left.property) && (!n.left.computed || n.left.property.type === "Literal"))) {
      record(n, n.right, scopes, n.operator === "=" ? undefined : `${n.operator}: an order changed in place, not set from a named one`);
    }
    if (n.type === "UpdateExpression" && n.argument.type === "MemberExpression" && isOrderKey(n.argument.property)) record(n, null, scopes, `${n.operator}: an order changed in place`);
    if (n.type === "Property" && isOrderKey(n.key)) record(n, n.value, scopes);
    if (n.type === "Literal" && n.value === "renderOrder") {
      // (a string naming the order outside an object key: defineProperty, Reflect.set, a computed member)
      out.push({ line: lineAt(n.start), text: src.slice(n.start, n.end), refused: "the order named by a string" });
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name in rules.helpers) {
      const b = lookup(scopes, n.callee.name);
      const a = n.arguments[rules.helpers[n.callee.name]];
      if (b && b.kind !== "import" && a) record(n, a, scopes);
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === "type" || k === "start" || k === "end") continue;
      if (n.type === "Property" && k === "key" && !n.computed) continue;
      if (n.type === "MemberExpression" && k === "property" && !n.computed) continue;
      if (Array.isArray(v)) for (const c of v) walk(c, scopes);
      else if (v && typeof v === "object" && typeof (v as Node).type === "string") walk(v as Node, scopes);
    }
  };
  walk(ast, []);
  return out;
}
