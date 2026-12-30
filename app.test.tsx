// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import type { ExperimentalEnvironment, ExperimentalThread, PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { contract, MergeState } from "./contracts";
import register from "./server";

afterEach(cleanup);

async function mount({
  provider = "codex",
  base = "main",
  branch = "task",
  status = "idle",
  skill = true,
  skillName = "merge",
  registeredName = "merge",
  dirty = false,
  ahead = 1,
  unavailable = false,
  lookup = "ready" as "ready" | "pending" | "failed",
  card = false,
} = {}) {
  const app = await loadPluginApp(() => import("./app"));
  const item = app.threadContextItems[0]!;
  expect(item).toMatchObject({ group: "3_git", order: 20 });
  const context = { projectId: "project", threadId: "thread", environment: { id: "repo" } };
  const thread = { providerId: provider, status } as ExperimentalThread;
  const environment = {
    id: "repo",
    branchName: branch,
    defaultBranch: base,
    isGitRepo: true,
    mergeBaseBranch: "compare-only",
  } as ExperimentalEnvironment;
  const send = vi.fn(() => new Promise<never>(() => {}));
  const commands = vi.fn(async () => {
    if (lookup === "pending") await new Promise(() => {});
    if (lookup === "failed") throw new Error("Host offline");
    return {
      commands: [
        {
          name: registeredName,
          origin: skill ? ("project" as const) : ("user" as const),
          source: "skill" as const,
          argumentHint: null,
          description: null,
          submitOnSelect: false,
        },
      ],
    };
  });
  // The real server handler answers the lookup, so its skill filter is covered too.
  let server!: PluginRpcHandlers<typeof contract>;
  register({
    settings: { define: vi.fn() },
    rpc: {
      register: (_: unknown, handlers: typeof server) => (server = handlers),
      experimental_whileWatched: vi.fn(),
    },
    sdk: { projects: { commands }, subscribe: vi.fn() },
    hosts: { experimental_client: vi.fn() },
    onDispose: vi.fn(),
  } as unknown as BbPluginApi);

  function Banner() {
    const Action = item.banner!.action!;
    if (!item.banner!.useVisible!(context)) return null;
    return (
      <Action
        {...context}
        segments={[]}
        isExpanded={false}
        onToggle={vi.fn()}
        toggleRef={vi.fn()}
        collapseRef={vi.fn()}
      />
    );
  }

  const slot = renderSlot({ component: card ? item.card!.component : Banner }, context, {
    settings: { skillName },
    rpc: {
      hasProjectSkill: (input: unknown) =>
        server.hasProjectSkill(input as Parameters<typeof server.hasProjectSkill>[0]),
      workspaceStatus: () =>
        unavailable
          ? { outcome: "unavailable" }
          : {
              outcome: "available",
              workspace: {
                branch: { currentBranch: branch },
                workingTree: { hasUncommittedChanges: dirty },
                mergeBase: { mergeBaseBranch: "refs/heads/" + base, aheadCount: ahead },
              },
            },
    },
    threads: { thread: { status: "ready", thread } },
    environments: { repo: { status: "ready", environment } },
    sdk: { threads: { send } },
  });
  const eligible = branch && base && branch !== base && status === "idle";
  await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(eligible ? 2 : 0));
  if (eligible && !unavailable && lookup === "ready" && (dirty || ahead > 0)) {
    await slot.findByText("Merge → " + base);
  } else {
    await act(async () => {});
  }
  async function updateGit(count: number, hasChanges = false) {
    ahead = count;
    dirty = hasChanges;
    await slot.behavior.experimental_invalidateRpc(null, "bb--git");
  }
  async function failLookup() {
    lookup = "failed";
    await slot.behavior.experimental_invalidateRpc(null);
  }
  return { slot, send, commands, updateGit, failLookup };
}

it.each([
  ["codex", "$merge", "main"],
  ["claude-code", "/merge", "release"],
])("sends only the project skill call from %s", async (provider, command, base) => {
  const { slot, send, commands } = await mount({ provider, base });
  expect(commands).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: "project",
      environmentId: "repo",
      provider,
    })
  );
  const button = slot.getByRole("button", { name: "Merge → " + base });
  expect(slot.inspection.rpcCalls).toContainEqual({
    method: "workspaceStatus",
    input: { environmentId: "repo", mergeBaseBranch: "refs/heads/" + base },
  });
  fireEvent.click(button);
  expect(slot.queryByRole("button")).toBeNull();
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({
    mode: "start",
    threadId: "thread",
    input: [
      {
        type: "text",
        text: command,
        mentions: [
          {
            start: 0,
            end: command.length,
            resource: expect.objectContaining({
              kind: "command",
              origin: "project",
              source: "skill",
              name: "merge",
              trigger: command[0],
            }),
          },
        ],
      },
    ],
  });
  expect(slot.inspection.sdkCalls.map((call) => call.method)).toEqual(["threads.send"]);
});

it.each([false, true])("follows commits and hides after merge (card=%s)", async (card) => {
  const { slot, send, updateGit } = await mount({ ahead: 0, card });
  expect(slot.container.textContent).toBe("");
  await updateGit(0, true);
  await slot.findByLabelText("Commit changes first");
  await updateGit(1);
  await slot.findByText("Merge → main");
  await waitFor(() => expect(slot.queryByLabelText("Commit changes first")).toBeNull());
  await updateGit(0);
  await waitFor(() => expect(slot.container.textContent).toBe(""));
  // One skill lookup; Git refreshes three more times.
  expect(slot.inspection.rpcCalls).toHaveLength(5);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { unavailable: true },
  { status: "active" },
  { ahead: 0 },
  { card: true, ahead: 0 },
  { lookup: "pending" as const },
  { lookup: "failed" as const },
  { lookup: "failed" as const, dirty: true, card: true },
])(
  "hides the action when it cannot run %o",
  async (options) => {
    const { slot, send } = await mount(options);
    expect(slot.queryByRole("button")).toBeNull();
    expect(slot.queryByText("Merge → main")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  }
);

it.each([0, 2])("marks uncommitted changes but still sends only the skill with %i commits ahead", async (ahead) => {
  const { slot, send } = await mount({
    ahead,
    dirty: true,
    skillName: "integrate",
    registeredName: "integrate",
  });
  const button = slot.getByRole("button");
  expect(slot.getByLabelText("Commit changes first")).toBeTruthy();
  expect(button.title).toBe("Uncommitted changes. Run project skill integrate");
  fireEvent.click(button);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        expect.objectContaining({
          text: "$integrate",
          mentions: [
            expect.objectContaining({
              end: "$integrate".length,
              resource: expect.objectContaining({ name: "integrate", label: "integrate" }),
            }),
          ],
        }),
      ],
    })
  );
});

it.each([
  [{ skill: false, skillName: "merge" }, 'Merge the current branch "task" into the default branch "main".'],
  [{ skillName: "integrate" }, 'Merge the current branch "task" into the default branch "main".'],
  [
    { skill: false, skillName: "merge", dirty: true, ahead: 0, base: "release" },
    'Commit this thread\'s changes first, then merge the current branch "task" into the default branch "release".',
  ],
])("asks in plain text when the project lacks the skill %o", async (options, text) => {
  const { slot, send } = await mount(options);
  const button = slot.getByRole("button");
  expect(button.title).toContain("No project skill " + options.skillName);
  expect(button.title).toContain("plain text");
  fireEvent.click(button);
  expect(send).toHaveBeenCalledWith({
    mode: "start",
    threadId: "thread",
    input: [{ type: "text", text, mentions: [] }],
  });
});

it("hides the text request when a later skill lookup fails", async () => {
  const { slot, failLookup } = await mount({ skill: false });
  await failLookup();
  await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(3));
  await act(async () => {});
  expect(slot.queryByRole("button")).toBeNull();
});

it("reports a refused start and shows the action again", async () => {
  const { slot, send } = await mount();
  const error = new Error("Busy");
  send.mockRejectedValueOnce(error);
  const button = slot.getByRole("button");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(slot.inspection.experimental_errorToasts).toMatchObject([{ error }]);
  expect(slot.getByRole("button", { name: "Merge → main" })).toBeTruthy();
});

it("shows the commit step in the wide pane too", async () => {
  const { slot } = await mount({ card: true, dirty: true, ahead: 0 });
  expect(slot.getByText("Merge → main")).toBeTruthy();
  expect(slot.getByLabelText("Commit changes first")).toBeTruthy();
});

it.each([{ branch: "main" }, { branch: "" }, { base: "" }])(
  "hides in an ineligible context %o",
  async (options) => {
    const { slot } = await mount(options);
    expect(slot.queryByRole("button")).toBeNull();
  }
);

it.each<[Partial<MergeState> | null, string[]]>([
  [{ merged: true }, ["Merged into main"]],
  [{ ahead: 1 }, ["1 commit not in main"]],
  [{ dirty: true }, ["Uncommitted changes"]],
  [{ dirty: true, ahead: 3 }, ["Uncommitted changes, 3 commits not in main"]],
  // A branch without its own work, and an environment without a branch to merge.
  [{}, []],
  [null, []],
])("shows %o in the sidebar as icon %o", async (state, labels) => {
  const app = await loadPluginApp(() => import("./app"));
  const { useData, component: Badge } = app.threadRowMetadata[0]!;
  const thread = { environment: { id: "repo" } } as PluginSidebarThread;
  const threads = [thread, thread, { environment: null } as PluginSidebarThread];
  const slot = renderSlot(
    { component: () => <Badge thread={thread} data={useData!({ threads })} /> },
    {},
    {
      rpc: {
        mergeStates: () => ({
          repo: state && { base: "main", dirty: false, ahead: 0, merged: false, ...state },
        }),
      },
    }
  );
  await waitFor(() => expect(slot.inspection.rpcCalls).toEqual([{ method: "mergeStates", input: { keys: ["repo"] } }]));
  await waitFor(() => {
    const icons = Array.from(slot.container.querySelectorAll("[data-merge-state]"));
    expect(icons.map((el) => el.getAttribute("aria-label"))).toEqual(labels);
  });
  expect(slot.container.textContent).toBe("");
});

it("removes its sidebar styles when the plugin stops", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const styles = document.head.querySelectorAll("style").length;
  const dispose = await app.contentScripts[0]!.mount({
    pluginId: "ideal-merge",
    generation: 1,
    signal: new AbortController().signal,
  });
  expect(document.head.querySelectorAll("style")).toHaveLength(styles + 1);
  await dispose!();
  expect(document.head.querySelectorAll("style")).toHaveLength(styles);
});
