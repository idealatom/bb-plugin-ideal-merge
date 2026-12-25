# Merge for bb

**Merge → main** starts your project's `merge` skill in the current [bb](https://getbb.app) thread. The agent keeps the conversation context and your draft stays untouched.

## Install

Requires bb 0.52 or later.

```sh
bb plugin install https://github.com/idealatom/bb-plugin-merge
```

Open a feature branch in a trusted project that exposes a project-level skill named `merge` to your agent, for example through `.agents/skills/merge/SKILL.md`. The plugin ships no skill of its own.

## Use

Click **Merge → branch** on the right of the Git context bar above the composer. In wide panes, bb puts the action in the thread context card. The label uses the environment's default branch, independent of the diff comparison.

One click sends a skill mention (`$merge` for Codex, `/merge` for Claude Code) and the source and target branch names. It asks the agent to run the full local workflow, stop on a missing skill or branch mismatch, and skip push and deployment. The agent works with the thread's existing permissions. Review your project's skill before using it. The plugin itself runs no Git commands.

The action is disabled while the thread is busy. It stays hidden on the default branch, on detached HEAD, in archived threads, and when bb cannot resolve the branches or the project skill.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
bb plugin install .
```

Tests use bb's app harness with a simulated agent. They never start a real merge.
