import crypto from 'node:crypto';
import { Ball, InningsSummary, Match } from '../db/types.js';
import { computeScorecard } from '../cricket/engine.js';
import { AIProvider } from './provider.js';

export function buildGroundedHighlights(
  match: Match,
  innings: 1 | 2,
  battingTeam: string,
  runs: number,
  wickets: number,
  overs: string,
  inningsBalls: Ball[]
): string[] {
  const scorecard = computeScorecard(match, inningsBalls);
  const card = innings === 1 ? scorecard.innings1 : scorecard.innings2 ?? scorecard.innings1;

  const topBatter = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowler = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
  const boundaries = card.batters.reduce((sum, b) => sum + b.fours + b.sixes, 0);
  const bestOver = [...card.oversList].sort((a, b) => b.runs - a.runs)[0];

  const h1 = topBatter
    ? `${topBatter.name} top-scored for ${battingTeam} with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
    : `${battingTeam} posted ${runs}/${wickets} in ${overs} overs (RR ${card.runRate}).`;

  const h2 = topBowler
    ? `${topBowler.name} led the attack with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs (Econ ${topBowler.economy}).`
    : `${wickets} wickets fell across ${overs} overs.`;

  const h3 = bestOver
    ? `Momentum surge in Over ${bestOver.over} yielding ${bestOver.runs} runs; ${boundaries} total boundaries struck in the innings.`
    : `${battingTeam} finished at ${runs}/${wickets} (${overs} overs, RR ${card.runRate}).`;

  return [h1, h2, h3];
}

export async function generateInningsSummary(
  ai: AIProvider,
  match: Match,
  innings: 1 | 2,
  battingTeam: string,
  runs: number,
  wickets: number,
  overs: string,
  inningsBalls: Ball[]
): Promise<Omit<InningsSummary, 'createdAt'>> {
  const fallbackHighlights = buildGroundedHighlights(
    match,
    innings,
    battingTeam,
    runs,
    wickets,
    overs,
    inningsBalls
  );

  let highlights = fallbackHighlights;

  if (ai.hasExternalKey()) {
    const scorecard = computeScorecard(match, inningsBalls);
    const card = innings === 1 ? scorecard.innings1 : scorecard.innings2 ?? scorecard.innings1;
    const raw = await ai.complete(
      [
        {
          role: 'system',
          content:
            'Summarize the cricket innings into strictly 3 concise highlight bullet points as a JSON array of 3 strings: ["...", "...", "..."]. Use ONLY facts and numbers in the JSON.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            battingTeam,
            runs,
            wickets,
            overs,
            runRate: card.runRate,
            batters: card.batters,
            bowlers: card.bowlers,
            oversSummary: card.oversList,
          }),
        },
      ],
      { temperature: 0.2, maxTokens: 200, timeoutMs: 4500 }
    );

    if (raw) {
      try {
        const matchArr = /\[[\s\S]*\]/.exec(raw);
        if (matchArr) {
          const parsed = JSON.parse(matchArr[0]) as unknown[];
          const cleaned = parsed
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .slice(0, 3);
          if (cleaned.length === 3) {
            highlights = cleaned;
          }
        }
      } catch {
        // Keep deterministic grounded highlights
      }
    }
  }

  return {
    id: crypto.randomUUID(),
    matchId: match.id,
    cycle: match.currentCycle,
    innings,
    battingTeam,
    runs,
    wickets,
    overs,
    highlights,
  };
}
