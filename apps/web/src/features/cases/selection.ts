/** Keep only the selected ids that are still in the list on screen; returns the same Set when nothing changed. */
export function pruneSelection(sel: ReadonlySet<string>, visibleIds: Iterable<string>): Set<string> {
  if (sel.size === 0) return sel as Set<string>;
  const visible = new Set(visibleIds);
  let changed = false;
  const next = new Set<string>();
  for (const id of sel) {
    if (visible.has(id)) next.add(id);
    else changed = true;
  }
  return changed ? next : (sel as Set<string>);
}
