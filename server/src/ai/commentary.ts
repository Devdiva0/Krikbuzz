import { Ball } from '../db/types.js';
import { areNumbersGrounded } from './ask.js';
import { AIProvider } from './provider.js';

export function buildGroundedCommentary(ball: Ball): string {
  const scoreTag = `${ball.battingTeam} ${ball.totalInningsRuns}/${ball.totalInningsWickets} (${ball.oversDisplay} ov)`;

  if (ball.isWicket) {
    const kindLabel =
      ball.wicketKind === 'bowled'
        ? 'clean bowled'
        : ball.wicketKind === 'lbw'
          ? 'trapped LBW'
          : ball.wicketKind === 'stumped'
            ? 'stumped sharply'
            : ball.wicketKind === 'run_out'
              ? 'caught short of the crease (run out)'
              : 'caught out';
    return `WICKET! ${ball.bowler} strikes — ${ball.dismissedBatter ?? ball.striker} is ${kindLabel}; ${scoreTag}.`;
  }

  if (ball.extraType === 'wide') {
    return `Wide ball from ${ball.bowler}, ${ball.totalRuns} extra run${
      ball.totalRuns > 1 ? 's' : ''
    } to ${ball.battingTeam}; ${scoreTag}.`;
  }

  if (ball.extraType === 'no_ball') {
    return `No-ball by ${ball.bowler}! ${ball.striker} collects ${ball.runsBat} off the bat (${ball.totalRuns} total); ${scoreTag}.`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    const label = ball.extraType === 'bye' ? 'Bye' : 'Leg bye';
    return `${label}: ${ball.runsExtra} run${ball.runsExtra > 1 ? 's' : ''} as ${
      ball.striker
    } and ${ball.nonStriker} cross; ${scoreTag}.`;
  }

  if (ball.runsBat === 6) {
    const shot = ball.shotType ? `, ${ball.shotType}` : '';
    return `SIX! ${ball.striker} launches ${ball.bowler} over the ropes${shot} — ${scoreTag}.`;
  }

  if (ball.runsBat === 4) {
    const shot = ball.shotType ? `, ${ball.shotType}` : '';
    return `FOUR! ${ball.striker} puts ${ball.bowler} away to the boundary${shot} — ${scoreTag}.`;
  }

  if (ball.runsBat === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.striker} quiet; ${scoreTag}.`;
  }

  return `${ball.runsBat} run${ball.runsBat > 1 ? 's' : ''} as ${ball.striker} works ${
    ball.bowler
  }${ball.shotType ? ` (${ball.shotType})` : ''}; ${scoreTag}.`;
}

export async function generateBallCommentary(ai: AIProvider, ball: Ball): Promise<string> {
  const fallback = buildGroundedCommentary(ball);
  if (!ai.hasExternalKey()) {
    return fallback;
  }

  const factPayload = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    battingTeam: ball.battingTeam,
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    runsExtra: ball.runsExtra,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketKind: ball.wicketKind,
    dismissedBatter: ball.dismissedBatter,
    shotType: ball.shotType,
    scoreAfterBall: `${ball.totalInningsRuns}/${ball.totalInningsWickets}`,
    oversDisplay: ball.oversDisplay,
  };

  const result = await ai.complete(
    [
      {
        role: 'system',
        content:
          'You are a live cricket commentator. Write exactly ONE crisp sentence (max 24 words) using ONLY the facts in the JSON. Never invent player stats, ball speed, weather, or shot details not present in the JSON.',
      },
      {
        role: 'user',
        content: JSON.stringify(factPayload),
      },
    ],
    { temperature: 0.3, maxTokens: 70, timeoutMs: 3500 }
  );

  if (!result) return fallback;
  const singleLine = result.replace(/\s+/g, ' ').trim();
  if (!areNumbersGrounded(singleLine, factPayload)) {
    console.warn('[ai] rejected ungrounded numeric commentary, falling back to deterministic text');
    return fallback;
  }
  return singleLine;
}
