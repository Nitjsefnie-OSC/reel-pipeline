/** Block lookup, kept free of React imports so `node --test` runs it. The components live in blocks.tsx. */

/** `legacy.<scene>` for every scene of scripts/studio/scene-catalog.json (as studio_api/blocks.py). */
export const legacyBlockIds = (catalog: {
  scenes: ReadonlyArray<{ id: string }>;
}): string[] => catalog.scenes.map((s) => `legacy.${s.id}`);

/** The registry's entry for a block id, or null; never an inherited key like "constructor". */
export const lookupBlock = <C>(
  registry: Readonly<Record<string, C>>,
  id: string,
): C | null => (Object.hasOwn(registry, id) ? registry[id] : null);

/** Throws when the components and the shared list (src/plan/blocks.json) name different blocks. */
export function sameIds(listed: readonly string[], built: readonly string[]) {
  const missing = listed.filter((id) => !built.includes(id));
  const extra = built.filter((id) => !listed.includes(id));
  if (missing.length || extra.length)
    throw new Error(
      `src/plan/blocks.json and blocks.tsx differ: no component for [${missing.join(", ")}], not listed [${extra.join(", ")}]`,
    );
}
