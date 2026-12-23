import type { Marcatore, Match } from './seasons';

export const TEAM_NAME = 'Sporting Predappio';

export type Outcome = 'V' | 'N' | 'P';

export const OUTCOME_LABEL: Record<Outcome, string> = { V: 'Vittoria', N: 'Pareggio', P: 'Sconfitta' };

/** Drop the legal-form suffixes used in the official fixture lists */
export function shortName(name: string): string {
  return name.replace(/\s+(A\.S\.D\.|S\.S\.D\.\s?A\.?R\.?L\.?|SSDARL|S\.r\.l\.)$/i, '');
}

export function isHome(m: Match): boolean {
  return m.casa === TEAM_NAME;
}

export function opponent(m: Match): string {
  return shortName(isHome(m) ? m.trasferta : m.casa);
}

/** Goals as [home, away], or null when the match has no result */
export function score(m: Match): [number, number] | null {
  if (!m.risultato) return null;
  const [home, away] = m.risultato.split('-').map(Number);
  return [home, away];
}

/** Goals from our side: [scored, conceded] */
export function ourScore(m: Match): [number, number] | null {
  const s = score(m);
  if (!s) return null;
  return isHome(m) ? s : [s[1], s[0]];
}

export function outcome(m: Match): Outcome | null {
  const s = ourScore(m);
  if (!s) return null;
  return s[0] > s[1] ? 'V' : s[0] < s[1] ? 'P' : 'N';
}

const byDate = (a: Match, b: Match) => a.data.localeCompare(b.data);

export function lastMatch(partite: Match[]): Match | null {
  return partite.filter((m) => m.risultato !== null).sort(byDate).at(-1) ?? null;
}

/** First match without a result after the last one played (skips older matches never played) */
export function nextMatch(partite: Match[]): Match | null {
  const last = lastMatch(partite)?.data ?? '';
  return partite.filter((m) => m.risultato === null && !m.nota && m.data >= last).sort(byDate)[0] ?? null;
}

export function formatDate(data: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${data}T00:00:00`).toLocaleDateString('it-IT', options);
}

/** Matches in date order, grouped by calendar month */
export function groupByMonth(partite: Match[]): { label: string; partite: Match[] }[] {
  const groups = new Map<string, Match[]>();
  for (const m of [...partite].sort(byDate)) {
    const key = m.data.slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()].map((list) => ({
    label: formatDate(list[0].data, { month: 'long', year: 'numeric' }),
    partite: list,
  }));
}

/**
 * Our scorers ranked by goals, own goals excluded.
 * Worked out from the matches, so corrections to a match carry over; the published
 * ranking is used only for seasons where some matches have no scorers.
 */
export function scorerRanking(partite: Match[], published: Marcatore[] = []): Marcatore[] {
  const ourScorers = (m: Match) => (isHome(m) ? m.marcatoriCasa : m.marcatoriTrasferta) ?? [];
  const complete = partite.every((m) => ourScorers(m).length === (ourScore(m)?.[0] ?? 0));
  if (!complete && published.length > 0) return published;

  const ranking = new Map<string, Marcatore>();
  for (const m of partite) {
    for (const g of ourScorers(m)) {
      if (g.autorete) continue;
      const entry = ranking.get(g.nome) ?? { nome: g.nome, gol: 0 };
      entry.gol += 1;
      if (g.rigore) entry.rigori = (entry.rigori ?? 0) + 1;
      ranking.set(g.nome, entry);
    }
  }
  return [...ranking.values()].sort((a, b) => b.gol - a.gol || a.nome.localeCompare(b.nome));
}
