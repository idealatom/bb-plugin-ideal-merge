Run your project's **merge** skill from the right side of the Git context bar or the thread context card.

The button names the default branch and starts a turn in the current thread. It sends only the skill call, and your project skill decides how to review, check and merge. If the project has no such skill, the button sends a short text request to merge the current branch into the default one.

**Push and deployment are up to your project's skill or rules.** The button does not forbid them. Review the skill first and use the button only in trusted repositories.

The commit icon **─○─** means there are uncommitted changes. The button stays hidden when there is nothing to merge, the agent is busy or bb cannot check the project's skills.

An icon beside each thread title in the sidebar shows whether its branch has uncommitted changes, is not merged yet, or is merged. Turn on **Organize → Rows → Metadata** to see it.

Choose the project skill under **Merge skill** in the plugin settings. The default is **merge**.
