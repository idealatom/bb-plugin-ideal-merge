import { useEffect, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_THREAD_INFO_ROW_GROUPS as groups,
  experimental_ThreadContextCardRow as CardRow,
  experimental_showErrorToast as showError,
  experimental_useEnvironment as useEnvironment,
  experimental_useThread as useThread,
  useSdk,
  type ExperimentalThreadContextSegmentInput as Context,
} from "@get-bb/plugin-sdk/app";

function useTarget({ threadId, environment }: Context) {
  const { thread } = useThread(threadId);
  const { environment: repo } = useEnvironment(environment?.id ?? "");
  if (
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
  const key = JSON.stringify([projectId, environmentId, provider, target?.source]);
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
          commands.some((c) => c.name === "merge" && c.source === "skill" && c.origin === "project")
        )
          setAvailable(key);
      })
      .catch((error) => {
        if (!signal.aborted) console.warn("Merge skill lookup failed", error);
      });
    return () => controller.abort();
  }, [sdk, projectId, environmentId, provider, key]);

  return target !== null && available === key;
}

function Merge({ context, card = false }: { context: Context; card?: boolean }) {
  const sdk = useSdk();
  const target = useTarget(context);
  const [sending, setSending] = useState(false);
  if (!target) return null;

  const { base, source, provider, idle } = target;
  const label = "Merge → " + base;
  const title = idle ? "Run the project merge skill in this thread" : "Wait for this thread to finish";
  const disabled = sending || !idle;

  async function send() {
    if (disabled) return;
    setSending(true);
    const trigger = provider === "codex" ? "$" : "/";
    const command = trigger + "merge";
    try {
      await sdk.threads.send({
        threadId: context.threadId,
        mode: "start",
        input: [
          {
            type: "text",
            text:
              command +
              " Run the full project merge skill for this thread. " +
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
                  name: "merge",
                  label: "merge",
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
      showError({ error, fallbackMessage: "Could not start the merge skill" });
    } finally {
      setSending(false);
    }
  }

  if (card) {
    return <CardRow icon="GitMerge" label={label} title={title} disabled={disabled} onClick={send} />;
  }
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={send}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs hover:bg-state-hover disabled:opacity-50"
    >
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
