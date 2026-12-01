# Commit

The Barrels Grenada engineering blog at `commit.barrels.gd`: one post per release
describing what changed, written before the release cut so it reaches `main` with
the release (release notes ship with every release). See `AGENTS.md` for content
and code rules.

```bash
pnpm dev:web:commit  # http://localhost:3019
pnpm --filter @barrelsgd/web-commit test
pnpm --filter @barrelsgd/web-commit build  # static site in out/
```

Add a post as `content/posts/v<major>-<minor>-<patch>.mdx`.
