# Quint agent skill

The [Quint skill](quint/SKILL.md) helps you write and verify models, find bugs, and build model-based tests.
It includes a reference for Quint syntax and CLI commands.

## Upgrade from separate skills

The installer leaves existing copies of `quint-lang`, `quint-modeling`, `quint-verification`, and `quint-bug-finder` in place.
After installing `quint`, save any local edits and move the old folders outside your agent's skills directory.

## Install with the GitHub CLI

Use [GitHub CLI](https://cli.github.com) `v2.90.0` or later.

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

Replace `<agent>` with the name of your coding agent.

```
curl -fsSL https://raw.githubusercontent.com/quint-co/quint/main/skills/install.sh | bash -s -- <agent> [options]
```

```
Arguments:
  <agent>   Target agent: claude, cursor, codex, or gemini

Options:
  --user       Install into the home directory instead of the current project (default: project)
  --overwrite  Replace an already-installed skill of the same name
```
