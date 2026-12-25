# Quint agent skill

The [Quint skill](quint/SKILL.md) provides guidelines for modeling systems, selecting a verification backend for each property, finding bugs, and writing model-based tests.
The language reference covers Quint syntax and CLI commands.

## Upgrade from separate skills

The installer leaves existing copies of `quint-lang`, `quint-modeling`, `quint-verification`, and `quint-bug-finder` in place.
After installing `quint`, save any local edits and move the old folders outside your agent's skills directory.

## Install with `npx`

The [skills CLI](https://github.com/vercel-labs/skills) requires Node.js v22.20.0 or later.

```sh
npx skills add quint-co/quint --skill quint
```

By default, `npx skills` installs the skill in the current project.
Add `-g` to install it for all projects under your account.

## Install with [GitHub CLI](https://cli.github.com) v2.90.0 or later

```
gh skill install quint-co/quint quint --pin main
```

Choose an agent and a project or user installation when prompted.

## Install the plugin

Run these commands in Claude Code.

```
/plugin marketplace add quint-co/quint
/plugin install quint@quint
```

## Install with the shell script

This command installs the skill for Cursor in the current project.

```sh
curl -fsSL https://raw.githubusercontent.com/quint-co/quint/main/skills/install.sh | bash -s -- cursor
```

For another agent, replace `cursor` with `claude`, `codex`, or `gemini`.
Add `--user` to install the skill in your home directory.
Add `--overwrite` to replace an existing copy of the Quint skill.
