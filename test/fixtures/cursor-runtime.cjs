exports.Agent = {
  create: async ({ local, model } = {}) => ({
    agentId: "cursor-agent",
    model: "test-model",
    async send(prompt, options) {
      if (prompt === "verify-standard") {
        const isStandard = (selection) => selection?.id === "composer-2.5" &&
          selection.params?.some(({ id, value }) => id === "fast" && value === "false");
        if (!isStandard(model) || !isStandard(options.model)) {
          throw new Error("fixture received the wrong Composer speed variant");
        }
      }
      if (prompt === "assignment" && local?.sandboxOptions?.enabled !== true) {
        throw new Error("fixture assignment was not sandboxed");
      }
      let finish;
      const result = new Promise((resolve) => { finish = resolve; });
      return {
        async *stream() { await result; },
        async wait() {
          if (prompt === "success" || prompt === "assignment" || prompt === "verify-standard") {
            finish({ status: "finished" });
          } else if (prompt === "failure") {
            finish({ status: "error", error: { message: "fixture failure" } });
          }
          return result;
        },
        async cancel() {
          if (prompt === "reject-cancel") {
            throw new Error("fixture rejected cancellation");
          }
          finish({ status: "cancelled" });
        },
      };
    },
  }),
};

exports.Agent.resume = exports.Agent.create;
exports.Agent.messages = {
  async list(agentId) {
    return [{
      uuid: `${agentId}:0`,
      agent_id: agentId,
      type: "user",
      message: {
        type: "agentConversationTurn",
        turn: {
          userMessage: { text: "previous prompt" },
          steps: [
            { type: "thinkingMessage", message: { text: "private fixture reasoning" } },
            { type: "assistantMessage", message: { text: "previous answer" } },
          ],
        },
      },
    }];
  },
};

exports.Cursor = {
  async me({ apiKey }) {
    if (apiKey !== "accepted-key") {
      throw new Error("fixture rejected credential");
    }
    return { id: "fixture-user" };
  },
};
