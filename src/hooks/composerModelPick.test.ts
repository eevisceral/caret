import { describe, expect, it } from "vitest";
import { pickComposerModelId, PREFERRED_COMPOSER_MODELS } from "./composerModelPick";
import type { ModelOption } from "../types";

function opt(
  id: string,
  model: string,
  overrides: Partial<ModelOption> = {},
): ModelOption {
  return {
    id,
    model,
    displayName: model,
    description: "",
    supportedReasoningEfforts: [],
    defaultReasoningEffort: "",
    isDefault: false,
    ...overrides,
  };
}

describe("pickComposerModelId", () => {
  it("prefers composer-2.5 when present", () => {
    const list = [
      opt("auto", "default", { displayName: "Auto", isDefault: true }),
      opt("fast", "composer-2-fast"),
      opt("c25", "composer-2.5"),
    ];
    expect(pickComposerModelId(list, null, null)).toBe("c25");
  });

  it("falls back to gpt-5.2-codex when composer-2-fast is absent", () => {
    const list = [
      opt("auto", "default", { isDefault: true }),
      opt("codex", "gpt-5.2-codex"),
    ];
    expect(pickComposerModelId(list, null, null)).toBe("codex");
  });

  it("preserves previous id when still in list", () => {
    const list = [
      opt("auto", "default", { isDefault: true }),
      opt("fast", "composer-2-fast"),
      opt("other", "other-model"),
    ];
    expect(pickComposerModelId(list, "other", null)).toBe("other");
  });

  it("uses saved id when previous is invalid", () => {
    const list = [opt("fast", "composer-2-fast"), opt("x", "x")];
    expect(pickComposerModelId(list, "missing", "composer-2-fast")).toBe("fast");
  });

  it("exposes ordered preference slugs", () => {
    expect(PREFERRED_COMPOSER_MODELS[0]).toBe("composer-2.5");
  });
});
