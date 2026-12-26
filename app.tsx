import { useEffect, useState } from "react";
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

function useTarget({ threadId, environment }: Context) {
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
    skill,
    base: repo.defaultBranch,
    source: repo.branchName,
    provider: thread.providerId,
    environmentId: repo.id,
  };
}

function useVisible(context: Context) {
  const sdk = useSdk();
  const target = useTarget(context);
  const { projectId } = context;
  const environmentId = target?.environmentId;
  const provider = target?.provider;
  const skill = target?.skill;
  const key = JSON.stringify([projectId, environmentId, provider, target?.source, skill]);
  const [available, setAvailable] = useState<string>();

  useEffect(() => {
    setAvailable(undefined);
    if (!environmentId || !provider) return;
    const controller = new AbortController();
    const { signal } = controller;
    sdk.projects
      .commands({ projectId, environmentId, provider, signal })
      .then(({ commands }) => {
        if (
          !signal.aborted &&
          commands.some((c) => c.name === skill && c.source === "skill" && c.origin === "project")
        )
          setAvailable(key);
      })
      .catch((error) => {
        if (!signal.aborted) console.warn("Merge skill lookup failed", error);
      });
    return () => controller.abort();
  }, [sdk, projectId, environmentId, provider, key, skill]);

  return useReadyTarget(available === key ? target : null, "watch") !== null;
}

// Only the visibility hook watches Git. Mounting an action must not trigger another fetch.
function useReadyTarget(target: ReturnType<typeof useTarget>, mode: "watch" | "read") {
  const mergeBaseBranch = target ? "refs/heads/" + target.base : "";
  const { data, error, isFetching } = useRpcQuery({
    pluginId: "bb--git",
    contract: git,
    method: "workspaceStatus",
    enabled: mode === "watch" && target !== null,
    input: { environmentId: target?.environmentId ?? "", mergeBaseBranch },
  });
  const repo = data?.workspace;
  if (
    !target ||
    isFetching ||
    error ||
    data?.outcome !== "available" ||
    repo?.branch.currentBranch !== target.source ||
    repo.mergeBase?.mergeBaseBranch !== mergeBaseBranch
  ) {
    return null;
  }
  const dirty = repo.workingTree.hasUncommittedChanges;
  return dirty || repo.mergeBase.aheadCount > 0 ? { ...target, dirty } : null;
}

function Merge({ context, card = false }: { context: Context; card?: boolean }) {
  const sdk = useSdk();
  const [sending, setSending] = useState(false);
  const target = useReadyTarget(useTarget(context), "read");
  if (!target || sending) return null;

  const { threadId } = context;
  const { base, source, provider, skill, dirty } = target;
  const label = "Merge → " + base;
  const title = (dirty ? "Commit changes and merge" : "Merge") + " with project skill " + skill;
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
    try {
      await sdk.threads.send({
        threadId,
        mode: "start",
        input: [
          {
            type: "text",
            text:
              command +
              " Run the full selected project skill for this thread. " +
              (dirty ? "Include the commit step for this thread's changes. " : "") +
              "Merge " +
              JSON.stringify(source) +
              " into the local " +
              JSON.stringify(base) +
              " branch. If the skill is missing, the branch changed or the target disagrees, stop. " +
              "No push or deployment. Reply in the language of this thread.",
            mentions: [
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
            ],
          },
        ],
      });
    } catch (error) {
      showError({ error, fallbackMessage: "Could not start skill " + skill });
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
