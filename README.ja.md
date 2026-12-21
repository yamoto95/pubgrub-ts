# pubgrub-ts

> **PubGrub** バージョン解決アルゴリズム（[uv](https://github.com/astral-sh/uv) / Poetry / Bundler / Dart の pub / Swift Package Manager が採用）の、依存ゼロな TypeScript 実装。「どのバージョンの何が、何のどのバージョン範囲を要求するか」という制約問題を解き、**解が無いときはその理由を自然言語で説明**します。

[![CI](https://github.com/yamoto95/pubgrub-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/yamoto95/pubgrub-ts/actions/workflows/ci.yml)
[![CodeQL](https://github.com/yamoto95/pubgrub-ts/actions/workflows/codeql.yml/badge.svg)](https://github.com/yamoto95/pubgrub-ts/actions/workflows/codeql.yml)
[![npm](https://img.shields.io/npm/v/pubgrub-ts.svg?label=pubgrub-ts)](https://www.npmjs.com/package/pubgrub-ts)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

**「なぜ解けないか」を説明できる** PubGrub ソルバです。多くのリゾルバは「解なし」で止まりますが、
これはどの要求同士がどう衝突したかを文章で返します。npm や特定のパッケージマネージャに縛られない
汎用のピュア TS コアが、**深く解き・失敗を説明し・インストール前に「もし〜なら」を試せる**を実現します。

> [!NOTE]
> PubGrub アルゴリズムの**独立したコミュニティ実装**です。
> Dart [`pub`](https://github.com/dart-lang/pub) や Rust
> [`pubgrub-rs`](https://github.com/pubgrub-rs/pubgrub) プロジェクトとは無関係であり、
> それらの公開仕様をもとに実装し、[クレジット](#クレジット)しています。

🇬🇧 The English version is [README.md](./README.md).

## これは何で、何でないか

- **何である**: 「バージョンつきの何かが、バージョン範囲で他を要求し合う」問題を解き、
  解（名前 → バージョン）か、解が無い理由の文章を返す**頭脳だけの部品**。
- **何でない**: インストーラではありません。ファイルにもネットワークにも触れません。
  利用者が 2 メソッド（`chooseVersion` / `dependencies`）の `provider` を渡し、推論はエンジンが行います。
  「考える」と「入れる」を分離し、前者を汎用化したものです。

エンジンが汎用なので、同じコードで npm パッケージ・プラグイン manifest・社内サービス・
IaC モジュール・ゲーム MOD など、バージョンと範囲要求を持つあらゆる対象を解けます。

## 既存ツールとの違い

| | 推移的依存を解く | 失敗を説明する | 未インストールで試算 |
| --- | :---: | :---: | :---: |
| `npm` / `pnpm` / `yarn` install | する | 生の `ERESOLVE` 連鎖 | 不可 |
| `syncpack` / `manypkg` | **しない**（文字列比較のみ） | — | 不可 |
| 他のパッケージマネージャ内蔵の PubGrub（uv / Poetry / Bundler / pub / SwiftPM） | する（各自のエコシステム専用） | 文章で説明 | —（JS/TS ライブラリとしては使えない） |
| Dependabot / Renovate | 各エコシステム任せ | しない | 不可 |
| **pubgrub-ts** | **する** | **文章で説明** | **可能** |

## パッケージ

| パッケージ | 内容 |
| --- | --- |
| [`pubgrub-ts`](./packages/core) | 汎用・レジストリ非依存のソルバコア（依存ゼロ）。 |
| [`pubgrub-ts-semver`](./packages/semver) | コアに差し込む npm 互換 semver `VersionSet`。 |
| [`pubgrub-ts-workspace`](./packages/workspace) | モノレポ整合 CLI（`check` / `explain` / `plan` / `map`）。 |

## クイックスタート

### 1. CLI — モノレポ検証 / アップグレード試算

`pnpm-workspace.yaml` か `package.json` の `workspaces` でパッケージを列挙した workspace の
ルートで実行します。使えるパターンは `dir/*`・`dir/**`・リテラルのパス・`!pattern`（除外）で、
それ以外のグロブ構文はエラーになります（パッケージが 1 つも見つからない場合も失敗扱い）。
新しい設定ファイルは不要で、既存の `package.json` 群と npm レジストリを読みます。

```bash
# workspace 全体の依存が同時に成立するか？
npx pubgrub-ts-workspace check

# 宣言されている react の範囲をすべて ^19 に置き換えても成立するか？
# （何もインストールしません）
npx pubgrub-ts-workspace plan react@^19

# このパッケージが今のバージョンに縛られている理由と、誰が要求しているか
npx pubgrub-ts-workspace explain react
```

フラグ: `--json`（機械可読出力。`check` と `plan`）, `--ja`（日本語の説明）, `--cwd <dir>`（別ディレクトリ対象）,
`--help`, `--version`。
終了コード: `0` 成立（確認できた依存について。後述）, `1` 成立しない・workspace パッケージが見つからない・
その他のエラー（読めない `.npmrc` など）, `2` 使い方の誤り
（未知のフラグ、引数不足、不正な範囲、存在しない `--cwd`、解釈できないレジストリ設定）,
`3` `registry.npmjs.org` に接続できなかった（障害をパッケージ不在と報告することはありません）。

`check` / `plan` / `explain` は workspace パッケージ自身の依存が対象で、ルートと
`devDependencies` は対象外です。`map` と同じく「1 パッケージ 1 バージョン」を前提とし、
`dependencies` だけを読みます（peer / optional / dev dependencies は読みません）。そのため、
パッケージマネージャなら複数バージョンを並べてインストールできるツリーが衝突と報告されることがあり、
peer dependency の衝突は検出しません。workspace パッケージは常にディスク上のバージョンで扱うため、
兄弟パッケージがその公開済みの古いバージョンを求めている場合（ローカルが 2.0.0 なのに `^1.0.0`）は
衝突と報告されます。semver の範囲でない指定（`catalog:`、`npm:` エイリアス、git / `github:` /
`file:` / `link:`、URL、`latest` などの dist-tag）は解決せずに外し、
`not checked (unsupported spec): <name> (<spec>)` として報告します。公開パッケージのメタデータ内に
ある同種の指定は、報告せずに外します。`plan pkg@range` は、`pkg` を宣言しているすべての
workspace パッケージでその範囲を置き換えます。どこも宣言していなければ、`pkg@range` を追加の要求として加えます。

レジストリが `registry.npmjs.org` 以外に設定されたパッケージ（`.npmrc`、`pnpm-workspace.yaml`、
pnpm のグローバル設定で指定）の名前は、どのコマンドでもそこへ送らずソルブから外します。
`check` / `plan` / `explain` はそれを「未確認（not checked）」として報告します。既定のレジストリ自体が
`registry.npmjs.org` でない場合（社内ミラーなど）はスコープなしの依存がすべて該当し、各コマンドはその
レジストリ名を挙げてそう伝えます。未確認のものが 1 つでもあると、成功時の行は
`✓ workspace constraints are satisfiable` ではなく `✓ satisfiable for the checked dependencies; N not checked`
になります（終了コードは `0` のまま）。読む設定の一覧は [SECURITY.md](./SECURITY.md) を参照。

実際にインストールされている依存ツリーを見たいときは `map` を使います。`pnpm-lock.yaml`
（lockfile v9 のみ。npm / yarn の lockfile は非対応）を読み、展開できるツリーとマインドマップを
持つ自己完結の HTML を 1 ファイル書き出します。

```bash
# ./dependency-map.html を書き出す。直接依存には「もっと上げられるか」のソルバ説明が付く
# （registry.npmjs.org に問い合わせます）
npx pubgrub-ts-workspace map

# 通信ゼロ。ソルバ説明なし
npx pubgrub-ts-workspace map --offline

# 持ち主のアバターも表示（依存パッケージの持ち主一覧が GitHub に伝わります）
npx pubgrub-ts-workspace map --icons
```

`map` のフラグ: `--out <file>`（カレントディレクトリ基準。既定は `--cwd` のディレクトリの
`dependency-map.html`）, `--offline`,
`--icons`（`--offline` とは併用不可）, `--json`（モデルを出力し HTML は書かない）。
生成した HTML を開いても通信は発生しません。読むもの・送るものの詳細は
[SECURITY.md](./SECURITY.md) を参照。`map` の終了コードは `0` 書き出し成功, `1` lockfile や
ファイルのエラー, `2` 使い方の誤り（存在しない `--cwd`、解釈できないレジストリ設定を含む。
その場合も `--offline` なら動きます）です。レジストリに接続できないときは、影響を受ける依存の説明にそう書き、
`map` は `0` で終了します。

> **`--icons` について:** アイコンは、各パッケージが自分で書いた `repository`
> 欄をもとに選んでおり、その内容が正しいかは誰も確かめていません。どのパッケージでも
> 任意の GitHub アカウントを名乗れば、そのアカウントのアバターが表示されます。アイコンは
> 公開者の証明にはなりません。また、アバターの権利は各持ち主にあり、生成した HTML には
> その画像が埋め込まれます。`--icons` 付きで作ったマップを人に渡すときは注意してください。

### 2. ライブラリ — 自分のバージョン問題を解く

コアと semver `VersionSet` を組み合わせます。完全な例は
[`packages/semver`](./packages/semver) を参照してください。

### 3. 汎用コア — semver 以外のバージョン

コアは semver を知りません。完全な例は [`packages/core`](./packages/core) を参照してください。

## 仕組み

PubGrub はバージョン範囲に対する CDCL（矛盾駆動の節学習）です。部品は 5 つ:
**term**（範囲の要求/禁止）, **incompatibility**（同時に成り立たない term の集合）,
**unit propagation**（充足寸前の incompatibility の最後の term を強制）,
**conflict resolution**（根本原因を合成しバックジャンプ、同じ袋小路を再訪しない）,
**エラー生成**（学習した導出木を文章として読み上げる）。
アルゴリズムの詳細は、下記[クレジット](#クレジット)に挙げた一次資料を参照してください。

## セキュリティ

サプライチェーン衛生を重視しています。脅威モデル・脆弱性の報告方法・本リポジトリ CI の
ハードニング（アクションの SHA 固定、最小権限トークン、egress 監査、npm provenance、
シークレットを持つ外部 CI サービスを使わない方針）は [SECURITY.md](./SECURITY.md) を参照。

## コントリビュート

プルリクエストは共同作業者だけが作れます。バグの報告や変更の提案は issue でお願いします。
セットアップ・コマンド・changeset の流れは [CONTRIBUTING.md](./CONTRIBUTING.md)、
メンテナ向けリリース手順は [RELEASING.md](./RELEASING.md) にあります。

## クレジット

一次資料からの自力実装です（移植ではありません）:

- Natalie Weizenbaum の [PubGrub 紹介記事](https://nex3.medium.com/pubgrub-2fb6470504f)
- Dart [`pub` ソルバ仕様](https://github.com/dart-lang/pub/blob/master/doc/solver.md)（実装ガイド）
- [`pubgrub-rs`](https://github.com/pubgrub-rs/pubgrub) — API 設計の参考に読了。**コードの流用なし**（MPL-2.0）
- [`node-semver`](https://github.com/npm/node-semver) は **テストのオラクルとしてのみ** 使用（dev 依存）

## ライセンス

[MIT](./LICENSE) © yamoto95
