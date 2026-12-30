import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { contract, git, hostContract, mergeStateTag, type MergeState } from "./contracts";

// One commit or merge reports several changes in a row.
const SETTLE_MS = 100;
// A working agent changes files constantly, and every refresh runs git status.
const REFRESH_MS = 1000;

export default function register(bb: BbPluginApi) {
  bb.settings.define({
    skillName: {
      type: "string",
      label: "Merge skill",
      description: "Project skill name without the / or $ prefix. Applies to all projects.",
      default: "merge",
      experimental_schema: z.string().regex(/^[^\s/$]+$/, "Enter a skill name without spaces, / or $."),
    },
  });

  const host = bb.hosts.experimental_client({ contract: hostContract });

  // Expensive, but depends only on the branch and the two commits, so file edits reuse it.
  type Comparison = { of: string; ahead: number; landed: boolean };
  const comparisons = new Map<string, Comparison>();

  async function compare(environmentId: string, base: string, of: string, landed: () => Promise<boolean>) {
    const known = comparisons.get(environmentId);
    if (known?.of === of) return known;
    const mergeBaseBranch = "refs/heads/" + base;
    const { workspace } = await bb.sdk.plugins.callRpc({
      pluginId: "bb--git",
      method: "workspaceStatus",
      input: { environmentId, mergeBaseBranch },
      outputSchema: git.workspaceStatus.output,
    });
    const status = workspace?.mergeBase;
    if (status?.mergeBaseBranch !== mergeBaseBranch) return null;
    const ahead = status.aheadCount;
    const comparison = { of, ahead, landed: ahead === 0 && (await landed()) };
    // bb gives up on a slow squash check and may finish it next time.
    if (status.squashMergeCheckComplete) comparisons.set(environmentId, comparison);
    return comparison;
  }

  // Compares with the local default branch, like the Merge button.
  async function mergeState(environmentId: string): Promise<MergeState | null> {
    const env = await bb.sdk.environments.get({ environmentId });
    const { path, branchName, defaultBranch: base } = env;
    if (!env.isGitRepo || !path || !branchName || !base || branchName === base) return null;
    const machine = { hostId: env.hostId };
    const branch = await host.call("readBranch", { path, base }, machine);
    if (!branch) return null;
    const of = [branchName, branch.head, branch.baseHead].join(" ");
    const comparison = await compare(environmentId, base, of, () => host.call("hasOwnCommits", { path }, machine));
    if (!comparison) return null;
    const { dirty } = branch;
    return { base, dirty, ahead: comparison.ahead, merged: comparison.landed && !dirty };
  }

  bb.rpc.register(contract, {
    async hasProjectSkill({ projectId, environmentId, provider, name }) {
      const { commands } = await bb.sdk.projects.commands({ projectId, environmentId, provider });
      return commands.some((c) => c.name === name && c.source === "skill" && c.origin === "project");
    },
    async mergeStates({ keys }) {
      const rows = keys.map(async (id) => {
        const state = await mergeState(id).catch((error: unknown) => {
          // One unreadable environment must not hide the badges of all the others.
          bb.log.warn(`No merge state for ${id}: ${error}`);
          return null;
        });
        return [id, state] as const;
      });
      return Object.fromEntries(await Promise.all(rows));
    },
  });

  // bb watches a folder's files only for a subscriber that names its environment.
  bb.rpc.experimental_whileWatched("mergeStates", (read, signal) => {
    if (!("key" in read)) return;
    const { key: environmentId } = read;
    let timer: NodeJS.Timeout | undefined;
    let refreshedAt = 0;
    const unsubscribe = bb.sdk.subscribe({
      event: "environment:changed",
      environmentId,
      callback: ({ changes }) => {
        // Another worktree of the repository got or lost a branch.
        if (changes.every((change) => change === "git-branches-changed")) return;
        timer ??= setTimeout(
          () => {
            timer = undefined;
            refreshedAt = Date.now();
            bb.rpc.experimental_invalidate([mergeStateTag(environmentId)]);
          },
          Math.max(SETTLE_MS, refreshedAt + REFRESH_MS - Date.now())
        );
      },
    });
    signal.addEventListener("abort", () => {
      unsubscribe();
      clearTimeout(timer);
    });
  });
  // Reads that failed while a machine was away have no other reason to run again.
  bb.onDispose(
    bb.sdk.subscribe({
      event: "host:changed",
      callback: ({ changes }) => {
        if (changes.includes("host-connected")) bb.rpc.experimental_invalidateAll();
      },
    })
  );
}
