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
