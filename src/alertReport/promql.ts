import { parser } from '@prometheus-io/lezer-promql';

/**
 * Whether a PromQL alert can ever fire with the data that arrives (PLT-335):
 * an alert that needs a measurement nobody sends stays silent, and silence
 * looks healthy.
 */

/** What the data source received during the window. */
export interface Arriving {
  /** Metric names. */
  names: ReadonlySet<string>;
  /** Values of the job label. */
  jobs: ReadonlySet<string>;
}

/** Whether expr holds with no data at all, like the Watchdog alert many install to show that alerts work. */
export function isAlwaysOn(expr: string): boolean {
  return !/\babsent(_over_time)?\b/.test(expr) && canFire(expr, { names: new Set(), jobs: new Set() }) === true;
}

type Node = ReturnType<typeof parser.parse>['topNode'];

/**
 * True when expr has all it needs, false when something it cannot do without
 * never arrives, undefined when expr cannot be read.
 *
 * A metric is looked for by its name, not with the alert's own conditions: some
 * series exist only while something is wrong, and their absence is good news.
 * The one exception is job, which says whose metric it is: every scrape writes
 * `up`, so `up` alone does not mean that this product is watched.
 */
export function canFire(expr: string, arriving: Arriving): boolean | undefined {
  const root = parser.parse(expr).topNode;
  let broken = false;
  root.cursor().iterate((n) => {
    broken = broken || n.type.isError;
  });
  let first = root.firstChild;
  while (first?.name === 'LineComment') {
    first = first.nextSibling;
  }
  return broken || !first ? undefined : satisfied(first, expr, arriving);
}

function satisfied(node: Node, expr: string, arriving: Arriving): boolean {
  if (node.name === 'VectorSelector') {
    return arrives(node, expr, arriving);
  }
  if (node.name === 'BinaryExpr') {
    // A comparison's `bool` and the on (...) clause are children too, and need nothing.
    const left = satisfied(node.firstChild!, expr, arriving);
    if (node.getChild('Unless')) {
      return left; // What is taken away may well be missing.
    }
    const right = satisfied(node.lastChild!, expr, arriving);
    return node.getChild('Or') ? left || right : left && right;
  }
  if (node.name === 'FunctionCall') {
    const name = expr.slice(node.firstChild!.from, node.firstChild!.to);
    if (name === 'absent' || name === 'absent_over_time') {
      return true; // Fires because the data is missing.
    }
  }
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!satisfied(child, expr, arriving)) {
      return false;
    }
  }
  return true;
}

function arrives(selector: Node, expr: string, arriving: Arriving): boolean {
  const identifier = selector.getChild('Identifier');
  let name = identifier ? expr.slice(identifier.from, identifier.to) : undefined;
  let job = true;

  for (const m of selector.getChild('LabelMatchers')?.getChildren('UnquotedLabelMatcher') ?? []) {
    const label = expr.slice(m.firstChild!.from, m.firstChild!.to);
    const op = m.getChild('MatchOp')!;
    const value = unquote(expr.slice(m.lastChild!.from, m.lastChild!.to));
    const kind = expr.slice(op.from, op.to);
    if (label === '__name__' && kind === '=') {
      name = value;
    } else if (label === 'job') {
      job = matchesAny(kind, value, arriving.jobs);
    }
  }
  // A name given by a pattern is not judged: better to miss a blind alert than to accuse a good one.
  return (name === undefined || arriving.names.has(name)) && job;
}

function matchesAny(op: string, value: string, have: ReadonlySet<string>): boolean {
  if (op === '=') {
    return value === '' || have.has(value);
  }
  if (op !== '=~') {
    return true;
  }
  let pattern: RegExp;
  try {
    pattern = new RegExp(`^(?:${value})$`);
  } catch {
    return true; // Go's patterns are not quite JavaScript's.
  }
  return pattern.test('') || [...have].some((v) => pattern.test(v));
}

function unquote(literal: string): string {
  const body = literal.slice(1, -1);
  return literal[0] === '`' ? body : body.replace(/\\(.)/g, '$1');
}
