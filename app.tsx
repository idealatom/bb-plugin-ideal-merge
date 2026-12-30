import { useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_THREAD_INFO_ROW_GROUPS as groups,
  experimental_ThreadContextCardRow as CardRow,
  experimental_showErrorToast as showError,
  experimental_useEnvironment as useEnvironment,
  experimental_useRpcKeyedQuery as useRpcKeyedQuery,
  experimental_useRpcQuery as useRpcQuery,
  experimental_useThread as useThread,
  useSdk,
  useSettings,
  type ExperimentalThreadContextSegmentInput as Context,
  type ExperimentalThreadRowMetadataDataInput as RowsInput,
  type ExperimentalThreadRowMetadataProps as RowProps,
} from "@get-bb/plugin-sdk/app";
import { contract, git, type MergeState } from "./contracts";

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

type MergeStates = Record<string, MergeState | null> | undefined;

function useMergeStates({ threads }: RowsInput): MergeStates {
  // Threads can share an environment.
  const keys = [...new Set(threads.flatMap((thread) => thread.environment?.id ?? []))];
  return useRpcKeyedQuery({ contract, method: "mergeStates", keys, enabled: keys.length > 0 }).data;
}

// A commit that is not made yet. bb's pencil already means a draft in the composer.
function DashedCommitIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className="size-3.5"
      aria-hidden
    >
      <path d="M1 12h4m14 0h4" strokeLinecap="round" />
      <circle
        cx="12"
        cy="12"
        r="7"
        pathLength="6"
        strokeDasharray="0.68 0.32"
        strokeDashoffset="0.34"
      />
    </svg>
  );
}

function MergeBadge({ thread, data }: RowProps<MergeStates>) {
  const state = data?.[thread.environment?.id ?? ""];
  if (!state) return null;
  const { base, dirty, ahead, merged } = state;
  if (!merged && !dirty && ahead === 0) return null;
  const label = merged
    ? "Merged into " + base
    : [
        dirty && "Uncommitted changes",
        ahead > 0 && `${ahead} ${ahead === 1 ? "commit" : "commits"} not in ${base}`,
      ]
        .filter(Boolean)
        .join(", ");
  const color = merged ? "text-success" : dirty ? "text-warning-text" : "text-muted-foreground";
  return (
    <span
      data-merge-state=""
      role="img"
      aria-label={label}
      className={"flex h-4 shrink-0 items-center " + color}
    >
      {!merged && dirty ? (
        <DashedCommitIcon />
      ) : (
        <Icon name={merged ? "GitMerge" : "GitBranch"} className="size-3.5" aria-hidden />
      )}
    </span>
  );
}

// bb draws thread row metadata under the title and has no slot beside it. In the sidebar,
// lift only this plugin's icon to the end of the title line; other plugins' items stay below.
// Every :has() is tied to a row's attribute: a bare one is checked for each element bb adds.
//
// bb also keeps a slot at the row's end for its buttons and status dot. While the buttons show,
// hide the icon. Otherwise shrink the slot to what is visible there, so the icon sits at the
// edge or next to a status badge.
const row = ".bb-sidebar-hover-actions-row";
const showsButtons = ":is(:hover, :has(:focus-visible, [data-sidebar-hover-actions-open=true]))";
const restingRow = `${row}:has([data-merge-state]):not(${showsButtons})`;
const titleLineCss = `
${row}${showsButtons} [data-merge-state] {
  display: none;
}
${restingRow} a[data-sidebar-thread-id] + span {
  padding-right: 24px;
}
a[data-sidebar-thread-id] ~ * > [data-thread-row-metadata]:has([data-merge-state]) {
  overflow: clip visible;
}
a[data-sidebar-thread-id] ~ * > [data-thread-row-metadata] [data-merge-state] {
  position: absolute;
  right: 4px;
  bottom: 100%;
  margin-bottom: 1px;
}
${restingRow} [data-sidebar-thread-trailing] {
  margin-left: -8px;
}
${restingRow} :has(> .bb-sidebar-hover-actions-fade) {
  width: auto;
}
${restingRow} .bb-sidebar-hover-actions-fade {
  position: static;
  height: 100%;
}
${restingRow} [data-sidebar-thread-trailing-indicator] {
  margin-inline: 6px;
}`;

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "title-line",
    mount() {
      const style = document.createElement("style");
      style.textContent = titleLineCss;
      document.head.append(style);
      return () => style.remove();
    },
  });
  app.slots.experimental_threadRowMetadata<MergeStates>({
    id: "merge-state",
    order: 20,
    useData: useMergeStates,
    component: MergeBadge,
  });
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
