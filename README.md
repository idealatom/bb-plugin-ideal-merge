# Ideal Merge

**Merge → main** runs your project's `merge` skill in the current [bb](https://getbb.app) thread. Without that skill, it asks the agent to merge in plain text. The agent keeps the conversation context and your draft stays untouched.

> **Push and deployment are up to your project.** The button adds no limits of its own. If the project's skill or rules say that a merge includes a push or a deployment, one click can lead to both. Review them before you use the button.

## Install

Requires bb 0.52 or later.

```sh
bb plugin install https://github.com/idealatom/bb-plugin-ideal-merge
```

Open a feature branch in a trusted project. To control how the agent merges, add a project-level skill, for example `.agents/skills/merge/SKILL.md`. The plugin ships no skill of its own.

In **Settings → Installed plugins → Ideal Merge → Merge skill**, enter the skill name without `/` or `$`. The default is `merge`. This setting applies to all projects. Each project supplies its own implementation of the selected skill.

## Use

Click **Merge → branch** on the right of the Git context bar above the composer. In wide panes, bb puts the action in the thread context card. The label uses the environment's default branch, independent of the diff comparison.

What one click sends depends on the project:

- **The project has the skill:** only the skill call, by default `$merge` for Codex or `/merge` for other agents. The skill decides everything else: the target branch, commits, checks, push and deployment.
- **The project has no such skill:** a short text request, such as `Merge the current branch "task" into the default branch "main".` With uncommitted changes, it asks the agent to commit this thread's changes first. The project's rules decide the rest. The button's tooltip says that the skill is missing.

The agent works with the thread's existing permissions. The plugin itself never changes a repository.

Claude Code reads the project's skills when its session starts. If the skill was added while the thread was already running, the agent may not recognize the call. Run `bb thread stop <thread-id>` once, then click the button again.

The built-in Git plugin compares the branch to the local default branch. With new commits, the button is active. With uncommitted changes, the button shows a commit icon **─○─**, even with zero new commits.

The button only appears when the agent is idle, bb has confirmed whether the project has the skill, and Git confirms there are new commits or uncommitted changes on a non-default branch. While the skill list loads or if it fails to load, the button stays hidden, so a text request never replaces an existing skill. It disappears after a merge leaves the branch clean with no new commits.

### Merge state in the sidebar

![A bb sidebar with five threads: one with an orange ring with a dot, one with a gray branch icon, two with a green merge icon, and one on main without an icon](screenshots/sidebar.jpg)

An icon at the right end of each thread's row shows what is left to do with its branch. It hides while you hover over the row and bb shows its buttons there.

- **Orange ring with a dot**: the folder has uncommitted changes.
- **Gray branch**: some commits are not in the default branch yet.
- **Green merge**: nothing left to do, the branch's commits are in the default branch, including after a squash merge.

Turn the icons on with **Organize → Rows → Metadata** in the sidebar, or run `bb thread-list prefs set showRowMetadata true`.

Like the button, the icons compare with the *local* default branch. A thread on the default branch, or on a branch that never had its own commits, shows nothing. Neither does a branch whose latest commits were dropped with `git reset` or `git rebase`, so the green merge icon never stands for lost work. A merged branch that you later rebase onto the default branch looks the same in Git and loses its icon too. The icons update within about a second of a change.

Git status can't tell a merged branch from an empty one, so the plugin also reads the branch's reflog. Git deletes old reflog entries (after 90 days by default), and then the green merge icon disappears.

bb draws plugin metadata under the title, so the plugin moves its icon up with a small style that relies on the sidebar's current markup. Metadata from other plugins stays under the title.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
bb plugin install .
```

Tests use bb's app harness with a simulated agent. They never start a real merge.
