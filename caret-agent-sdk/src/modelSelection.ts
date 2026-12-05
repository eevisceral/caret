const COMPOSER_STANDARD = { id: "composer-2.5", params: [{ id: "fast", value: "false" }] };

export function modelSelection(model?: string | null) {
  const id = model?.trim();
  if (!id) return undefined;
  return id === COMPOSER_STANDARD.id ? COMPOSER_STANDARD : { id };
}

export function defaultModel() {
  return COMPOSER_STANDARD;
}
