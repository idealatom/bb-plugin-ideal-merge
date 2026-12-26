// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, act, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ExperimentalEnvironment, ExperimentalThread } from "@get-bb/plugin-sdk/app";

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
  const commands = vi.fn(async () => ({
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
  }));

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
    sdk: { projects: { commands }, threads: { send } },
  });
  if (skill && registeredName === skillName && branch && base && branch !== base && status === "idle") {
    await waitFor(() => expect(slot.inspection.rpcCalls).toHaveLength(1));
  }
  if (slot.inspection.rpcCalls.length && !unavailable && (dirty || ahead > 0)) {
    await slot.findByText("Merge → " + base);
  } else {
    await act(async () => {});
  }
  async function updateGit(count: number, hasChanges = false) {
    ahead = count;
    dirty = hasChanges;
    await slot.behavior.experimental_invalidateRpc(null, "bb--git");
  }
  return { slot, send, commands, updateGit };
}

it.each([
  ["codex", "$merge", "main"],
  ["claude-code", "/merge", "release"],
])("starts one %s turn with the project skill and the default branch", async (provider, command, base) => {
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
        text: expect.stringContaining(command + " Run"),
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
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        expect.objectContaining({ text: expect.stringContaining(`Merge "task" into the local "${base}"`) }),
      ],
    })
  );
  expect(slot.inspection.sdkCalls.map((call) => call.method)).toEqual(["projects.commands", "threads.send"]);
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
  expect(slot.inspection.rpcCalls).toHaveLength(4);
  expect(send).not.toHaveBeenCalled();
});

it.each([{ unavailable: true }, { status: "active" }, { ahead: 0 }, { card: true, ahead: 0 }])(
  "hides the action when it cannot run %o",
  async (options) => {
    const { slot, send } = await mount(options);
    expect(slot.queryByRole("button")).toBeNull();
    expect(slot.queryByText("Merge → main")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  }
);

it.each([0, 2])("marks the commit step with %i commits ahead", async (ahead) => {
  const { slot, send } = await mount({
    ahead,
    dirty: true,
    skillName: "integrate",
    registeredName: "integrate",
  });
  const button = slot.getByRole("button");
  expect(slot.getByLabelText("Commit changes first")).toBeTruthy();
  expect(button.title).toContain("Commit changes and merge");
  fireEvent.click(button);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        expect.objectContaining({
          text: expect.stringMatching(/^\$integrate .*commit step/),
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

it("never substitutes merge for a missing configured skill", async () => {
  const { slot } = await mount({ skillName: "integrate", registeredName: "merge" });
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

it.each([{ branch: "main" }, { branch: "" }, { base: "" }, { skill: false }])(
  "hides in an ineligible context %o",
  async (options) => {
    const { slot } = await mount(options);
    expect(slot.queryByRole("button")).toBeNull();
  }
);
