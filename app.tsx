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
    !thread ||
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
    idle: thread.status === "idle",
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

  return target !== null && available === key;
}

function Merge({ context, card = false }: { context: Context; card?: boolean }) {
  const target = useTarget(context);
  if (!target) return null;
  return <MergeButton threadId={context.threadId} target={target} card={card} />;
}

function MergeButton({
  threadId,
  target,
  card,
}: {
  threadId: string;
  target: NonNullable<ReturnType<typeof useTarget>>;
  card: boolean;
}) {
  const sdk = useSdk();
  const [sending, setSending] = useState(false);
  const { base, source, provider, idle, skill, environmentId } = target;
  const mergeBaseBranch = "refs/heads/" + base;
  const { data, error, isFetching, isLoading } = useRpcQuery({
    pluginId: "bb--git",
    contract: git,
    method: "workspaceStatus",
    input: { environmentId, mergeBaseBranch },
  });
  const repo = data?.workspace;
  const dirty = repo?.workingTree.hasUncommittedChanges;
  function blockedReason() {
    if (sending || !idle) return "Wait for this thread to finish";
    if (isLoading || isFetching) return "Checking Git status…";
    if (
      error ||
      data?.outcome !== "available" ||
      repo?.branch.currentBranch !== source ||
      repo.mergeBase?.mergeBaseBranch !== mergeBaseBranch
    )
      return "Cannot compare with local " + base;
    if (!dirty && repo.mergeBase.aheadCount === 0) return "No new commits or changes to merge into " + base;
    return null;
  }
  const reason = blockedReason();
  const disabled = reason !== null;
  const label = "Merge → " + base;
  const title = reason ?? (dirty ? "Commit changes and merge" : "Merge") + " with project skill " + skill;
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
    if (disabled) return;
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
        disabled={disabled}
        onClick={send}
      />
    );
  }
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={send}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs hover:bg-state-hover disabled:opacity-50"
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
