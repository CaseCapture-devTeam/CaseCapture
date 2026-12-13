export function orderSpecialties<T extends { id: string }>(list: readonly T[], mainSpecialty: string | null): T[] {
  const own = list.find((s) => s.id === mainSpecialty);
  const rest = list.filter((s) => s.id !== mainSpecialty);
  return own ? [own, ...rest] : [...list];
}
