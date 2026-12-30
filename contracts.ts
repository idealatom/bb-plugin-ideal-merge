import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const mergeState = z.object({
  base: z.string(),
  dirty: z.boolean(),
  ahead: z.number(),
  merged: z.boolean(),
});

export type MergeState = z.infer<typeof mergeState>;

export const mergeStateTag = (environmentId: string) => "merge-state:" + environmentId;

export const contract = defineRpcContract({
  hasProjectSkill: {
    input: z.object({
      projectId: z.string(),
      environmentId: z.string(),
      provider: z.string(),
      name: z.string(),
      // Only keys the client cache: another branch can carry other skills.
      branch: z.string(),
    }),
    output: z.boolean(),
  },
  // Keys are environment ids. Null means there is no branch to merge, or bb cannot read it.
  mergeStates: {
    input: z.object({ keys: z.array(z.string()) }),
    output: z.record(z.string(), mergeState.nullable()),
    keyTags: (environmentId) => [mergeStateTag(environmentId)],
  },
});

export const hostContract = defineRpcContract({
  // Null means the repository has no local base branch.
  readBranch: {
    input: z.object({ path: z.string(), base: z.string() }),
    output: z.object({ dirty: z.boolean(), head: z.string(), baseHead: z.string() }).nullable(),
    experimental_retryable: true,
  },
  hasOwnCommits: {
    input: z.object({ path: z.string() }),
    output: z.boolean(),
    experimental_retryable: true,
  },
});

// The part of the built-in Git plugin that Ideal Merge reads.
export const git = defineRpcContract({
  workspaceStatus: {
    input: z.object({ environmentId: z.string(), mergeBaseBranch: z.string() }),
    output: z.object({
      outcome: z.string(),
      workspace: z
        .object({
          branch: z.object({ currentBranch: z.string().nullable() }),
          workingTree: z.object({ hasUncommittedChanges: z.boolean() }),
          mergeBase: z
            .object({
              mergeBaseBranch: z.string(),
              aheadCount: z.number(),
              squashMergeCheckComplete: z.boolean(),
            })
            .nullable(),
        })
        .optional(),
    }),
  },
});
