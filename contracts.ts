import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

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
});
