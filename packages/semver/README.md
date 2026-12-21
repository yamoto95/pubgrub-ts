# pubgrub-ts-semver

An **npm-compatible semver `VersionSet`** for [`pubgrub-ts`](https://www.npmjs.com/package/pubgrub-ts).
Parse npm range strings (`^1.2.3`, `>=2 <3 || 4.x`, `~0.1`, prereleases) into set
algebra the PubGrub core can solve.

```bash
npm install pubgrub-ts pubgrub-ts-semver
```

Range semantics are cross-checked against [`node-semver`](https://github.com/npm/node-semver)
over thousands of generated cases (it's a dev-only test oracle — not a runtime
dependency).

## Parsing versions and ranges

```ts
import { compare, equals, format, parse, parseRange } from "pubgrub-ts-semver";

const v = parse("1.2.3-beta.1"); // a SemVer value
format(v); // "1.2.3-beta.1"
compare(parse("1.2.0"), parse("1.10.0")); // < 0
equals(parse("1.0.0"), parse("1.0.0")); // true

const set = parseRange("^1.2.0 || 2.x"); // a SemverSet
set.contains(parse("1.5.0")); // true
set.contains(parse("3.0.0")); // false
```

Prerelease handling follows npm: a prerelease like `1.2.3-rc.1` is admitted only
when a comparator in the *same* `&&`-group names a prerelease (e.g.
`>=1.2.3-beta <2.0.0`), unless you pass `{ includePrerelease: true }`. Internally
a `SemverSet` carries two components — released and prerelease versions — so this
opt-in stays sound (a narrowed range never silently changes what counts as "no
versions available").

## Solving with the core

```ts
import { OfflineProvider, solve } from "pubgrub-ts";
import { compare, parse, parseRange, type SemVer, type SemverSet } from "pubgrub-ts-semver";

const provider = new OfflineProvider<SemVer, SemverSet>(
  new Map([
    ["foo", [{ version: parse("1.0.0"), deps: new Map([["bar", parseRange("^2.0.0")]]) }]],
    ["bar", [{ version: parse("2.0.0"), deps: new Map([["baz", parseRange("^3.0.0")]]) }]],
    ["baz", [
      { version: parse("1.0.0"), deps: new Map() },
      { version: parse("3.0.0"), deps: new Map() },
    ]],
  ]),
  compare,
);

const result = await solve({
  rootDeps: new Map([
    ["foo", parseRange("^1.0.0")],
    ["baz", parseRange("^1.0.0")],
  ]),
  provider,
});

if (!result.ok) console.log(result.explanation);
```

The root wants both `foo ^1.0.0` and `baz ^1.0.0`, but `foo` drags in `baz ^3.0.0`
transitively — a conflict. The output is the actual derivation, read leaf-to-root:

```text
Because no version of foo satisfies >1.0.0 <2.0.0 and foo 1.0.0 depends on bar ^2.0.0, foo ^1.0.0 requires bar ^2.0.0.
Because bar 2.0.0 depends on baz ^3.0.0 and no version of bar satisfies >2.0.0 <3.0.0, bar ^2.0.0 requires baz ^3.0.0.
Because foo ^1.0.0 requires bar ^2.0.0 and bar ^2.0.0 requires baz ^3.0.0, foo ^1.0.0 requires baz ^3.0.0.
Because foo ^1.0.0 requires baz ^3.0.0 and the root project depends on baz ^1.0.0, foo ^1.0.0 is forbidden.
Because foo ^1.0.0 is forbidden and the root project depends on foo ^1.0.0, version solving failed.
```

Pass `locale: "ja"` to `solve` for the same explanation in Japanese (e.g. the last
line becomes `foo ^1.0.0 は選択できない、かつ ルートが foo ^1.0.0 に依存する ため、バージョン解決に失敗しました。`).

## API

- `parse(s)` / `format(v)` / `compare(a, b)` / `equals(a, b)` — `SemVer` values.
- `parseRange(s, opts?)` → `SemverSet`; `ParseRangeOptions { includePrerelease? }`.
- `SemverSet` — a `VersionSet<SemVer, SemverSet>` (`intersect`/`union`/`complement`/…).
- `SemVer` — the version value type.

## License

[MIT](./LICENSE) © yamoto95
