# Changesets

This folder is managed by [Changesets](https://github.com/changesets/changesets).
It records intended version bumps and changelog entries so releases stay
coordinated across the workspace.

When you make a user-facing change, add a changeset:

```bash
pnpm changeset
```

Answer the prompts (which packages changed, the bump level, a summary). This
writes a markdown file here that you commit alongside your change. On the
default branch, the release workflow turns accumulated changesets into a
"Version Packages" PR; merging that PR publishes the bumped packages.

See [RELEASING.md](../RELEASING.md) for the full release process.
