# pubgrub-ts

The generic, **zero-dependency** core of the [PubGrub](https://github.com/yamoto95/pubgrub-ts)
version-solving algorithm — the resolver behind uv, Poetry, Bundler, Dart's pub, and Swift
Package Manager.

It is registry- and format-agnostic: it knows nothing about semver, npm, or the
network. You describe your package universe through a small `provider`, and the
engine returns a solution or a human-readable reason none exists.

> Resolving npm-style semver? Add [`pubgrub-ts-semver`](https://www.npmjs.com/package/pubgrub-ts-semver),
> which supplies a ready-made `VersionSet`. This package is the engine underneath.

```bash
npm install pubgrub-ts
```

## The provider contract

The solver's only window onto your data. All three methods may be sync or async;
`prioritize` is optional.

```ts
interface DependencyProvider<V, S> {
  // Pick a version of `pkg` within `set` (usually the highest), or null if none.
  chooseVersion(pkg: string, set: S): V | null | Promise<V | null>;

  // The dependencies of a concrete version, or `{ unavailable: pkg }` —
  // a non-fatal "couldn't read this version's metadata" signal.
  dependencies(pkg: string, version: V): Dependencies<S> | Unavailable | Promise<...>;

  // Decision priority (higher decides first). Default: fewest candidates first.
  prioritize?(pkg: string, set: S): number | Promise<number>;
}
```

For in-memory problems and tests, `OfflineProvider` implements this from a plain
registry map.

## Version sets

A `VersionSet` is a set of versions closed under the boolean operations the
solver needs. `Ranges<V>` is a complete implementation for any totally-ordered
version type — you supply the comparator:

```ts
import { Ranges } from "pubgrub-ts";

const cmp = (a: number, b: number) => a - b;

Ranges.singleton(cmp, 2); //  {2}
Ranges.between(cmp, 1, 4); //  [1, 4)
Ranges.full(cmp); //           every version
Ranges.interval(cmp, { value: 2, inclusive: true }, null); // [2, ∞)
```

## Solving

```ts
import { OfflineProvider, Ranges, solve } from "pubgrub-ts";

const cmp = (a: number, b: number) => a - b;
const exactly = (v: number) => Ranges.singleton(cmp, v);
const below = (hi: number) => Ranges.between(cmp, 0, hi); // [0, hi)

const provider = new OfflineProvider<number, Ranges<number>>(
  new Map([
    ["foo", [{ version: 2, deps: new Map([["bar", below(2)]]) }]],
    ["bar", [{ version: 1, deps: new Map() }, { version: 2, deps: new Map() }]],
  ]),
  cmp,
);

const result = await solve({
  rootDeps: new Map([["foo", exactly(2)]]),
  provider,
});

if (result.ok) {
  console.log([...result.solution]); // [ ['foo', 2], ['bar', 1] ]
} else {
  console.log(result.explanation); // a multi-line, human-readable derivation
}
```

`solve` returns `{ ok: true, solution }` or `{ ok: false, rootCause, explanation }`.
It only *throws* if your provider throws (wrapped in `ProviderError`) or the
optional `AbortSignal` fires. There is no "root" entry to register — the root's
requirements are passed as `rootDeps`.

See [`pubgrub-ts-semver`](https://www.npmjs.com/package/pubgrub-ts-semver) for a
worked failure with its exact prose explanation.

## Customizing the explanation

`solve` accepts `locale: "en" | "ja"`. For full control, render the `rootCause`
yourself and override any phrase:

```ts
import { formatDerivation } from "pubgrub-ts";

if (!result.ok) {
  const text = formatDerivation(result.rootCause, {
    locale: "en",
    templates: { failed: "could not resolve dependencies" },
  });
}
```

## Implementing a custom `VersionSet`

If `Ranges` doesn't fit (e.g. calendar versions, opaque build tags), implement
the interface directly. Concrete types are self-returning via F-bounded
polymorphism (`S extends VersionSet<V, S>`):

```ts
class MySet implements VersionSet<MyVersion, MySet> {
  readonly isEmpty: boolean;
  contains(v: MyVersion): boolean;
  intersect(other: MySet): MySet;
  union(other: MySet): MySet;
  complement(): MySet;
  difference(other: MySet): MySet;
  subsetOf(other: MySet): boolean; // "satisfies"
  intersects(other: MySet): boolean; // not disjoint
  equals(other: MySet): boolean;
  singleton(v: MyVersion): MySet;
  full(): MySet;
  toString(): string; // used in explanations
}
```

## API

`solve`, `SolveOptions`, `SolveResult`, `ProviderError` · `DependencyProvider`,
`Dependencies`, `Unavailable` · `OfflineProvider`, `OfflineEntry` · `Ranges`,
`Bound`, `Interval`, `Compare` · `VersionSet` · `Term`, `Incompatibility` ·
`PartialSolution`, `Assignment` · `formatDerivation`, `ReportOptions`,
`ReportTemplates`, `DerivationTree` · `widenDependencies`, `DependencyGroup` ·
`highestContained`, `countContained`.

## License

[MIT](./LICENSE) © yamoto95
