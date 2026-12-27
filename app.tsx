import { useState } from "react";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_THREAD_INFO_ROW_GROUPS as groups,
  experimental_ThreadContextCardRow as CardRow,
  experimental_showErrorToast as showError,
  experimental_useEnvironment as useEnvironment,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useThread as useThread,
  useSdk,
  useSettings,
  type ExperimentalThreadContextSegmentInput as Context,
} from "@get-bb/plugin-sdk/app";
import { contract } from "./contracts";

const git = defineRpcContract({
  workspaceStatus: {
    input: z.object({ environmentId: z.string(), mergeBaseBranch: z.string() }),
    output: z.object({
      outcome: z.string(),
      workspace: z
        .object({
          branch: z.object({ currentBranch: z.string().nullable() }),
          workingTree: z.object({ hasUncommittedChanges: z.boolean() }),
          mergeBase: z.object({ mergeBaseBranch: z.string(), aheadCount: z.number() }).nullable(),
        })
        .optional(),
    }),
  },
});

function useTarget({ projectId, threadId, environment }: Context) {
  const skill = useSettings().values?.skillName;
  const { thread } = useThread(threadId);
  const { environment: repo } = useEnvironment(environment?.id ?? "");
  if (
    typeof skill !== "string" ||
    !skill ||
    thread?.status !== "idle" ||
    thread.archivedAt ||
    !repo?.isGitRepo ||
    repo.unavailableLabel ||
    !repo.branchName ||
    !repo.defaultBranch ||
    repo.branchName === repo.defaultBranch
  ) {
    return null;
  }
  // The Git diff picker can point at an arbitrary ref or even a commit.
  return {
    projectId,
    skill,
    base: repo.defaultBranch,
    source: repo.branchName,
    provider: thread.providerId,
    environmentId: repo.id,
  };
}

// Only the visibility hook fetches. Mounting an action must not trigger another fetch.
function useReadyTarget(target: ReturnType<typeof useTarget>, mode: "watch" | "read") {
  const enabled = mode === "watch" && target !== null;
  const environmentId = target?.environmentId ?? "";
  const mergeBaseBranch = target ? "refs/heads/" + target.base : "";
  const lookup = useRpcQuery({
    contract,
    method: "hasProjectSkill",
    enabled,
    input: {
      projectId: target?.projectId ?? "",
      environmentId,
      provider: target?.provider ?? "",
      name: target?.skill ?? "",
      branch: target?.source ?? "",
    },
  });
  const { data, error, isFetching } = useRpcQuery({
    pluginId: "bb--git",
    contract: git,
    method: "workspaceStatus",
    enabled,
    input: { environmentId, mergeBaseBranch },
  });
  const repo = data?.workspace;
  if (
    !target ||
    // A pending or failed lookup is not a missing skill: a text request would bypass it.
    lookup.isFetching ||
    lookup.error ||
    lookup.data === undefined ||
    isFetching ||
    error ||
    data?.outcome !== "available" ||
    repo?.branch.currentBranch !== target.source ||
    repo.mergeBase?.mergeBaseBranch !== mergeBaseBranch
  ) {
    return null;
  }
  const dirty = repo.workingTree.hasUncommittedChanges;
  return dirty || repo.mergeBase.aheadCount > 0 ? { ...target, dirty, hasSkill: lookup.data } : null;
}

function useVisible(context: Context) {
  return useReadyTarget(useTarget(context), "watch") !== null;
}

function Merge({ context, card = false }: { context: Context; card?: boolean }) {
  const sdk = useSdk();
  const [sending, setSending] = useState(false);
  const target = useReadyTarget(useTarget(context), "read");
  if (!target || sending) return null;

  const { threadId } = context;
  const { base, source, provider, skill, hasSkill, dirty } = target;
  const label = "Merge → " + base;
  const title =
    (dirty ? "Uncommitted changes. " : "") +
    (hasSkill
      ? "Run project skill " + skill
      : "No project skill " + skill + ". Send the agent a plain text merge request");
  const commitIcon = dirty && (
    <svg
      role="img"
      aria-label="Commit changes first"
      viewBox="0 0 20 16"
      width="18"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M1 8h5m8 0h5" />
      <circle cx="10" cy="8" r="4" />
    </svg>
  );

  async function send() {
    setSending(true);
    const trigger = provider === "codex" ? "$" : "/";
    const command = trigger + skill;
    const request =
      (dirty ? "Commit this thread's changes first, then merge" : "Merge") +
      ` the current branch "${source}" into the default branch "${base}".`;
    try {
      await sdk.threads.send({
        threadId,
        mode: "start",
        input: [
          {
            type: "text",
            text: hasSkill ? command : request,
            mentions: hasSkill
              ? [
                  {
                    start: 0,
                    end: command.length,
                    resource: {
                      kind: "command",
                      name: skill,
                      label: skill,
                      origin: "project",
                      source: "skill",
                      trigger,
                      argumentHint: null,
                    },
                  },
                ]
              : [],
          },
        ],
      });
    } catch (error) {
      showError({ error, fallbackMessage: "Could not start the merge" });
    } finally {
      setSending(false);
    }
  }

  if (card) {
    return (
      <CardRow
        icon="GitMerge"
        label={label}
        trailing={commitIcon}
        title={title}
        onClick={send}
      />
    );
  }
  return (
    <button
      type="button"
      title={title}
      onClick={send}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs hover:bg-state-hover"
    >
      {commitIcon}
      <Icon name="GitMerge" className="size-3" />
      <span className="max-w-40 truncate">{label}</span>
    </button>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_threadContextItem({
    id: "merge",
    title: "Merge",
    group: groups.git,
    order: 20,
    banner: {
      useVisible,
      summary: () => null,
      action: (context) => <Merge context={context} />,
    },
    card: {
      row: function MergeRow(context) {
        return useVisible(context) ? <Merge context={context} card /> : null;
      },
    },
  });
});
