const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isDefinition = (value) => isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && Array.isArray(value.entries);

function asCard(value) {
  if (!isRecord(value)) return [];
  if (isDefinition(value.definition)) return [value];
  if (isDefinition(value.worldDefinition)) {
    const { openings, presentation, ...definition } = value.worldDefinition;
    return [{ ...value, definition, openings, presentation, worldDefinition: undefined }];
  }
  if (!isDefinition(value)) return [];
  const { openings, presentation, ...definition } = value;
  return [{ definition, openings, presentation }];
}

export function cardsIn(value) {
  return (Array.isArray(value) ? value : [value]).flatMap(asCard);
}
