# Merge for bb

**Merge → main** starts your project's `merge` skill in the current [bb](https://getbb.app) thread. The agent keeps the conversation context and your draft stays untouched.

## Install

Requires bb 0.52 or later.

```sh
bb plugin install https://github.com/idealatom/bb-plugin-merge
```

Open a feature branch in a trusted project that exposes a project-level skill to your agent, for example through `.agents/skills/merge/SKILL.md`. The plugin ships no skill of its own.

In **Settings → Installed plugins → Merge → Merge skill**, enter the skill name without `/` or `$`. The default is `merge`. This setting applies to all projects. Each project supplies its own implementation of the selected skill.

## Use

Click **Merge → branch** on the right of the Git context bar above the composer. In wide panes, bb puts the action in the thread context card. The label uses the environment's default branch, independent of the diff comparison.

One click sends a skill mention (by default, `$merge` for Codex or `/merge` for Claude Code) and the source and target branch names. It asks the agent to run the full local workflow, stop on a missing skill or branch mismatch, and skip push and deployment. The agent works with the thread's existing permissions. Review your project's skill before using it. The plugin itself runs no Git commands.

The built-in Git plugin compares the branch to the local default branch. With new commits, the button is active. With uncommitted changes, the button shows a commit icon **─○─** and asks the agent to commit the thread's changes first, even with zero new commits.

The button is disabled when there is nothing to merge, the agent is busy, or the Git comparison is pending or unavailable. Hover for the reason. It stays hidden on the default branch, on detached HEAD, in archived threads, and when bb cannot resolve the branches or the configured project skill.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
bb plugin install .
```

Tests use bb's app harness with a simulated agent. They never start a real merge.
