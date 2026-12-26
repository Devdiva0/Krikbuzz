import { Ball, LeaderboardEntry, Match } from '../db/types.js';
import { computeScorecard, MatchScorecard } from '../cricket/engine.js';
import { AIProvider } from './provider.js';

export const REFUSAL_MSG =
  'I can only answer questions using the recorded ball-by-ball data for this match, and that information is not available in the stored match data.';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasPhrase(text: string, phrase: string): boolean {
  const re = new RegExp(`\\b${escapeRegex(phrase)}\\b`, 'i');
  return re.test(text);
}

const UNANSWERABLE_PHRASES = [
  'weather',
  'rain',
  'temperature',
  'humidity',
  'pitch report',
  'toss',
  'umpire',
  'referee',
  'crowd',
  'attendance',
  'salary',
  'net worth',
  'age',
  'birthday',
  'wife',
  'career',
  'ipl',
  'world cup',
  'ranking',
  'ball speed',
  'km/h',
  'kmph',
  'mph',
  'next match',
  'tomorrow',
  'who will win',
  'predict the winner',
  'betting',
  'odds',
];

function isExplicitlyOutOfScope(question: string): boolean {
  return UNANSWERABLE_PHRASES.some((kw) => hasPhrase(question, kw));
}

function findPlayerMatchesInText(text: string, names: string[]): string[] {
  const exact = names.filter((name) => hasPhrase(text, name));
  if (exact.length > 0) return exact;
  return names.filter((name) =>
    name
      .split(/\s+/)
      .some((part) => part.length > 3 && hasPhrase(text, part))
  );
}

function buildGroundingContext(
  match: Match,
  balls: Ball[],
  leaderboard: LeaderboardEntry[]
) {
  const scorecard = computeScorecard(match, balls);
  const allBatters = [
    ...scorecard.innings1.batters.map((b) => ({ ...b, innings: 1, team: match.teamA })),
    ...(scorecard.innings2?.batters.map((b) => ({ ...b, innings: 2, team: match.teamB })) ?? []),
  ];
  const allBowlers = [
    ...scorecard.innings1.bowlers.map((b) => ({ ...b, innings: 1, team: match.teamB })),
    ...(scorecard.innings2?.bowlers.map((b) => ({ ...b, innings: 2, team: match.teamA })) ?? []),
  ];
  const dotBalls = balls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;
  const activeBalls = balls.filter((b) => b.innings === match.currentInnings);
  const activeDotBalls = activeBalls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;

  return {
    scorecard,
    allBatters,
    allBowlers,
    dotBalls,
    activeDotBalls,
    contextJson: {
      match: {
        id: match.id,
        title: match.title,
        format: match.format,
        venue: match.venue,
        teamA: match.teamA,
        teamB: match.teamB,
        maxOvers: match.maxOvers,
        status: match.status,
        currentInnings: match.currentInnings,
        resultText: match.resultText,
        totalBallsRecorded: balls.length,
        totalDotBalls: dotBalls,
        activeInningsDotBalls: activeDotBalls,
      },
      innings1: {
        battingTeam: scorecard.innings1.battingTeam,
        score: `${scorecard.innings1.runs}/${scorecard.innings1.wickets}`,
        runs: scorecard.innings1.runs,
        wickets: scorecard.innings1.wickets,
        overs: scorecard.innings1.overs,
        runRate: scorecard.innings1.runRate,
        extras: scorecard.innings1.extras,
        batters: scorecard.innings1.batters,
        bowlers: scorecard.innings1.bowlers,
        fallOfWickets: scorecard.innings1.fallOfWickets,
        oversSummary: scorecard.innings1.oversList,
      },
      innings2: scorecard.innings2
        ? {
            battingTeam: scorecard.innings2.battingTeam,
            score: `${scorecard.innings2.runs}/${scorecard.innings2.wickets}`,
            runs: scorecard.innings2.runs,
            wickets: scorecard.innings2.wickets,
            overs: scorecard.innings2.overs,
            runRate: scorecard.innings2.runRate,
            target: scorecard.target,
            runsNeeded: scorecard.runsNeeded,
            ballsRemaining: scorecard.ballsRemaining,
            requiredRunRate: scorecard.requiredRunRate,
            extras: scorecard.innings2.extras,
            batters: scorecard.innings2.batters,
            bowlers: scorecard.innings2.bowlers,
            fallOfWickets: scorecard.innings2.fallOfWickets,
            oversSummary: scorecard.innings2.oversList,
          }
        : null,
      liveCrease: {
        striker: scorecard.striker,
        nonStriker: scorecard.nonStriker,
        bowler: scorecard.bowler,
        recentBalls: scorecard.recentBalls,
      },
      leaderboardTop5: leaderboard.slice(0, 5),
    },
  };
}

/**
 * Post-check that every numeric value cited in an LLM answer actually appears
 * in the grounding JSON context (preventing invented/hallucinated stats).
 * Does NOT blindly allow 0-6 unless those numbers exist in the match context.
 */
export function areNumbersGrounded(answer: string, contextJson: unknown): boolean {
  const serialized = JSON.stringify(contextJson);
  const allowedNumbers = new Set<string>();
  for (const match of serialized.matchAll(/-?\d+(?:\.\d+)?/g)) {
    const num = match[0];
    allowedNumbers.add(num);
    if (num.includes('.')) {
      allowedNumbers.add(Number(num).toFixed(1));
      allowedNumbers.add(Number(num).toFixed(2));
      allowedNumbers.add(String(Math.round(Number(num))));
    }
  }

  const cited = answer.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of cited) {
    if (allowedNumbers.has(token)) continue;
    const asNum = Number(token);
    if (
      allowedNumbers.has(String(asNum)) ||
      allowedNumbers.has(asNum.toFixed(1)) ||
      allowedNumbers.has(asNum.toFixed(2))
    ) {
      continue;
    }
    return false;
  }
  return true;
}

function answerDeterministically(
  question: string,
  match: Match,
  balls: Ball[],
  scorecard: MatchScorecard,
  leaderboard: LeaderboardEntry[],
  dotBalls: number,
  activeDotBalls: number
): string {
  const q = question.toLowerCase().trim();

  if (isExplicitlyOutOfScope(q)) {
    return REFUSAL_MSG;
  }

  if (balls.length === 0) {
    if (hasPhrase(q, 'venue') || hasPhrase(q, 'where')) {
      return `${match.title} is being played at ${match.venue}. No deliveries have been bowled in the current cycle yet.`;
    }
    if (hasPhrase(q, 'team') || hasPhrase(q, 'who is playing')) {
      return `${match.teamA} vs ${match.teamB} (${match.format}, ${match.maxOvers} overs per side) at ${match.venue}. No balls have been recorded in the current cycle yet.`;
    }
    return `No balls have been recorded yet in the current cycle of ${match.shortTitle}, so I cannot report match statistics yet.`;
  }

  const allBatters = [
    ...scorecard.innings1.batters.map((b) => ({ ...b, innings: 1, team: match.teamA })),
    ...(scorecard.innings2?.batters.map((b) => ({ ...b, innings: 2, team: match.teamB })) ?? []),
  ];
  const allBowlers = [
    ...scorecard.innings1.bowlers.map((b) => ({ ...b, innings: 1, team: match.teamB })),
    ...(scorecard.innings2?.bowlers.map((b) => ({ ...b, innings: 2, team: match.teamA })) ?? []),
  ];

  // Collect unique player names across batters and bowlers for exact + ambiguity-aware matching
  const uniquePlayerNames = Array.from(
    new Set([...allBatters.map((b) => b.name), ...allBowlers.map((bw) => bw.name)])
  );

  const parts: string[] = [];
  const relationshipMatch = /\b(.+?)\s+(?:off|against)\s+(.+?)\??$/.exec(q);
  if (
    relationshipMatch &&
    (hasPhrase(q, 'run') || hasPhrase(q, 'runs') || hasPhrase(q, 'score'))
  ) {
    const batterMatches = findPlayerMatchesInText(relationshipMatch[1], uniquePlayerNames);
    const bowlerMatches = findPlayerMatchesInText(relationshipMatch[2], uniquePlayerNames);
    if (batterMatches.length === 1 && bowlerMatches.length === 1) {
      const batterName = batterMatches[0];
      const bowlerName = bowlerMatches[0];
      const facingBalls = balls.filter(
        (ball) => ball.striker === batterName && ball.bowler === bowlerName
      );
      if (facingBalls.length > 0) {
        const runs = facingBalls.reduce((sum, ball) => sum + ball.runsBat, 0);
        const ballsFaced = facingBalls.filter((ball) => ball.extraType !== 'wide').length;
        parts.push(
          `${batterName} scored ${runs} run${runs === 1 ? '' : 's'} off ${bowlerName} from ${ballsFaced} ball${ballsFaced === 1 ? '' : 's'}.`
        );
      }
    }
  }

  if (parts.length > 0) {
    return parts.join(' ');
  }

  const partialPlayerMatches = findPlayerMatchesInText(q, uniquePlayerNames);

  if (partialPlayerMatches.length > 1) {
    return `Multiple players match your question: ${partialPlayerMatches.join(
      ', '
    )}. Please specify the player's full name so I can pull the exact stats from the match data.`;
  }

  const summaryRequested =
    hasPhrase(q, 'quick summary') ||
    hasPhrase(q, 'summary') ||
    hasPhrase(q, 'summarize');

  if (
    hasPhrase(q, 'score') ||
    hasPhrase(q, 'runs are needed') ||
    hasPhrase(q, 'runs needed') ||
    hasPhrase(q, 'run rate') ||
    hasPhrase(q, 'average run rate') ||
    hasPhrase(q, 'crr') ||
    hasPhrase(q, 'rrr') ||
    hasPhrase(q, 'overs') ||
    hasPhrase(q, 'target') ||
    hasPhrase(q, 'status') ||
    hasPhrase(q, 'situation') ||
    hasPhrase(q, 'winning') ||
    hasPhrase(q, 'result') ||
    hasPhrase(q, 'quick summary') ||
    hasPhrase(q, 'summary') ||
    hasPhrase(q, 'summarize')
  ) {
    if (
      (hasPhrase(q, 'runs needed') || hasPhrase(q, 'runs are needed')) &&
      (match.currentInnings !== 2 || scorecard.target === null)
    ) {
      return REFUSAL_MSG;
    }

    if (
      (hasPhrase(q, 'required run rate') || hasPhrase(q, 'rrr')) &&
      (match.currentInnings !== 2 || scorecard.target === null)
    ) {
      return REFUSAL_MSG;
    }

    if (summaryRequested) {
      const active = scorecard.activeInnings;
      parts.push(
        `${active.battingTeam} are ${active.runs}/${active.wickets} in ${active.overs} overs (Run Rate: ${active.runRate}). ${
          scorecard.target !== null && scorecard.runsNeeded !== null
            ? `${scorecard.runsNeeded} runs are needed from ${scorecard.ballsRemaining} balls (RRR: ${scorecard.requiredRunRate ?? 0}).`
            : 'The innings is ongoing.'
        }`
      );
    }

    if (!summaryRequested) {
      const active = scorecard.activeInnings;
      let base = `${active.battingTeam} are ${active.runs}/${active.wickets} in ${active.overs} overs (Run Rate: ${active.runRate}).`;
      if (scorecard.target !== null && scorecard.runsNeeded !== null) {
        base = `${base} Chasing ${scorecard.target} (${scorecard.innings1.battingTeam} scored ${scorecard.innings1.runs}/${scorecard.innings1.wickets}); ${scorecard.runsNeeded} needed from ${scorecard.ballsRemaining} balls (RRR: ${scorecard.requiredRunRate ?? 0}).`;
      } else if (match.resultText) {
        base = `${base} Result: ${match.resultText}.`;
      }
      parts.push(base);
    }
  }

  if (partialPlayerMatches.length === 1) {
    const targetName = partialPlayerMatches[0];
    const batterMatch = allBatters.find((b) => b.name === targetName);
    const bowlerMatch = allBowlers.find((bw) => bw.name === targetName);

    if (batterMatch && bowlerMatch) {
      parts.push(
        `${batterMatch.name} (${batterMatch.team}, Innings ${batterMatch.innings}) has scored ${batterMatch.runs} runs off ${batterMatch.balls} balls (${batterMatch.fours} fours, ${batterMatch.sixes} sixes, SR ${batterMatch.strikeRate})${
          batterMatch.isOut ? ` — ${batterMatch.dismissalText}` : ' (not out)'
        }. With the ball: ${bowlerMatch.wickets} wicket(s) for ${bowlerMatch.runs} runs in ${bowlerMatch.overs} overs (Econ ${bowlerMatch.economy}).`
      );
    } else if (batterMatch) {
      parts.push(
        `${batterMatch.name} (${batterMatch.team}, Innings ${batterMatch.innings}) has scored ${batterMatch.runs} runs off ${batterMatch.balls} balls (${batterMatch.fours} fours, ${batterMatch.sixes} sixes, SR ${batterMatch.strikeRate})${
          batterMatch.isOut ? ` — ${batterMatch.dismissalText}` : ' (not out)'
        }.`
      );
    } else if (bowlerMatch) {
      parts.push(
        `${bowlerMatch.name} (${bowlerMatch.team}) has bowled ${bowlerMatch.overs} overs, conceding ${bowlerMatch.runs} runs and taking ${bowlerMatch.wickets} wicket(s) at an economy of ${bowlerMatch.economy}.`
      );
    }
  }

  if (hasPhrase(q, 'strike rate') && partialPlayerMatches.length === 0) {
    const qualified = allBatters.filter((b) => b.balls > 0);
    const best = [...qualified].sort((a, b) => b.strikeRate - a.strikeRate || b.runs - a.runs)[0];
    if (best) {
      parts.push(
        `Highest strike rate so far: ${best.name} (${best.team}) at SR ${best.strikeRate} (${best.runs} runs off ${best.balls} balls).`
      );
    }
  }

  if (hasPhrase(q, 'dot ball') || hasPhrase(q, 'dot balls') || hasPhrase(q, 'dots')) {
    parts.push(
      `There have been ${dotBalls} dot ball(s) in the match so far (${activeDotBalls} in the current innings).`
    );
  }

  if (
    hasPhrase(q, 'top scorer') ||
    hasPhrase(q, 'highest scorer') ||
    hasPhrase(q, 'most runs') ||
    hasPhrase(q, 'leading run') ||
    hasPhrase(q, 'best batter') ||
    hasPhrase(q, 'best batsman')
  ) {
    const sorted = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const top = sorted[0];
    if (top) {
      parts.push(
        `Top scorer: ${top.name} (${top.team}) with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`
      );
    }
  }

  if (
    hasPhrase(q, 'most wickets') ||
    hasPhrase(q, 'top bowler') ||
    hasPhrase(q, 'best bowler') ||
    hasPhrase(q, 'leading wicket') ||
    hasPhrase(q, 'wicket taker')
  ) {
    const sorted = [...allBowlers].sort(
      (a, b) => b.wickets - a.wickets || a.economy - b.economy
    );
    const top = sorted[0];
    if (top) {
      parts.push(
        `Leading bowler: ${top.name} (${top.team}) with ${top.wickets} wicket(s) for ${top.runs} runs in ${top.overs} overs (Economy ${top.economy}).`
      );
    }
  }

  if (hasPhrase(q, 'most sixes') || hasPhrase(q, 'sixes') || hasPhrase(q, 'six')) {
    const totalSixes = allBatters.reduce((s, b) => s + b.sixes, 0);
    const sorted = [...allBatters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs);
    const top = sorted[0];
    parts.push(
      `There have been ${totalSixes} six(es) in the match so far${
        top && top.sixes > 0 ? `, led by ${top.name} with ${top.sixes} six(es)` : ''
      }.`
    );
  }

  if (
    hasPhrase(q, 'most fours') ||
    hasPhrase(q, 'fours') ||
    hasPhrase(q, 'boundaries')
  ) {
    const totalFours = allBatters.reduce((s, b) => s + b.fours, 0);
    const sorted = [...allBatters].sort((a, b) => b.fours - a.fours || b.runs - a.runs);
    const top = sorted[0];
    parts.push(
      `There have been ${totalFours} four(s) hit so far${
        top && top.fours > 0 ? `, led by ${top.name} with ${top.fours} four(s)` : ''
      }.`
    );
  }

  const overMatch = /\bover\s+(\d+)\b/.exec(q);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const ov =
      scorecard.activeInnings.oversList.find((o) => o.over === overNum) ??
      scorecard.innings1.oversList.find((o) => o.over === overNum);
    if (!ov) {
      parts.push(`Over ${overNum} has not been bowled yet in the recorded match data.`);
    } else {
      parts.push(
        `In Over ${ov.over}, ${ov.runs} run(s) and ${ov.wickets} wicket(s) were recorded (${ov.balls.join(
          ', '
        )}).`
      );
    }
  }

  if (
    hasPhrase(q, 'who is batting') ||
    hasPhrase(q, 'on batting') ||
    hasPhrase(q, 'batting now') ||
    hasPhrase(q, 'crease') ||
    hasPhrase(q, 'striker') ||
    (hasPhrase(q, 'bowler') && !hasPhrase(q, 'top bowler') && !hasPhrase(q, 'best bowler'))
  ) {
    parts.push(
      `At the crease: ${scorecard.striker ?? 'N/A'} (striker) and ${
        scorecard.nonStriker ?? 'N/A'
      } (non-striker), facing ${scorecard.bowler ?? 'N/A'}.`
    );
  }

  if (hasPhrase(q, 'last ball') || hasPhrase(q, 'recent') || hasPhrase(q, 'latest')) {
    const last = balls[balls.length - 1];
    parts.push(
      `Latest delivery (Seq #${last.seq}, ${last.oversDisplay} ov): ${
        last.commentary ?? `${last.bowler} to ${last.striker}, ${last.totalRuns} run(s)`
      }`
    );
  }

  if (
    hasPhrase(q, 'last over') ||
    hasPhrase(q, 'latest over')
  ) {
    const latestOver = scorecard.activeInnings.oversList.at(-1);
    if (latestOver) {
      parts.push(
        `In the latest recorded over (Over ${latestOver.over}), ${latestOver.runs} run(s) and ${latestOver.wickets} wicket(s) were recorded (${latestOver.balls.join(', ')}).`
      );
    }
  }

  if (
    (hasPhrase(q, 'wicket') || hasPhrase(q, 'wickets') || hasPhrase(q, 'fall of wickets') || hasPhrase(q, 'fow')) &&
    !hasPhrase(q, 'most wickets') &&
    !hasPhrase(q, 'leading wicket') &&
    !hasPhrase(q, 'wicket taker')
  ) {
    const fow = scorecard.activeInnings.fallOfWickets;
    if (fow.length === 0) {
      parts.push(
        `No wickets have fallen yet in ${scorecard.activeInnings.battingTeam}'s innings (${scorecard.activeInnings.runs}/0 in ${scorecard.activeInnings.overs} overs).`
      );
    } else {
      const list = fow
        .map((f) => `${f.wicketNumber}-${f.score} (${f.batter}, ${f.overs} ov)`)
        .join('; ');
      parts.push(`Fall of wickets (${scorecard.activeInnings.battingTeam}): ${list}.`);
    }
  }

  if (hasPhrase(q, 'leaderboard') || hasPhrase(q, 'prediction')) {
    if (leaderboard.length === 0) {
      parts.push('No fan predictions have been scored on the leaderboard for this match yet.');
    } else {
      const top = leaderboard[0];
      parts.push(
        `Prediction leaderboard leader: ${top.name} with ${top.points} points (${top.exactHits} exact hit(s) across ${top.predictionsCount} prediction(s)).`
      );
    }
  }

  if (hasPhrase(q, 'venue') || hasPhrase(q, 'stadium') || hasPhrase(q, 'where')) {
    parts.push(`The match (${match.title}) is taking place at ${match.venue}.`);
  }

  if (hasPhrase(q, 'extra') || hasPhrase(q, 'extras')) {
    const ex = scorecard.activeInnings.extras;
    parts.push(
      `${scorecard.activeInnings.battingTeam} extras: ${ex.total} total (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes).`
    );
  }

  if (parts.length > 0) {
    return parts.join(' ');
  }

  return REFUSAL_MSG;
}

export async function answerMatchQuestion(
  ai: AIProvider,
  match: Match,
  balls: Ball[],
  leaderboard: LeaderboardEntry[],
  question: string
): Promise<string> {
  const { scorecard, contextJson, dotBalls, activeDotBalls } = buildGroundingContext(
    match,
    balls,
    leaderboard
  );
  const deterministic = answerDeterministically(
    question,
    match,
    balls,
    scorecard,
    leaderboard,
    dotBalls,
    activeDotBalls
  );

  // Hard guardrail: NEVER let the LLM override an explicit out-of-scope refusal
  if (isExplicitlyOutOfScope(question)) {
    return REFUSAL_MSG;
  }

  if (!ai.hasExternalKey()) {
    return deterministic;
  }

  // If the question was ambiguous (multiple players match surname), return clarification directly
  if (deterministic.startsWith('Multiple players match your question:')) {
    return deterministic;
  }

  // For unmatched questions (when an LLM key IS configured), let the LLM attempt to answer
  // strictly from the JSON context, then validate every cited number with areNumbersGrounded.
  const llmReply = await ai.complete(
    [
      {
        role: 'system',
        content: `You are a strictly grounded cricket match analyst.
RULES:
1. Answer the user's question concisely (1-3 sentences) using ONLY the JSON match data.
2. NEVER invent, estimate, or extrapolate ANY number not present in the JSON.
3. If the data cannot answer the question, respond EXACTLY with: "${REFUSAL_MSG}"`,
      },
      {
        role: 'user',
        content: `MATCH DATA JSON:\n${JSON.stringify(contextJson)}\n\nQUESTION: ${question}`,
      },
    ],
    { temperature: 0, maxTokens: 180, timeoutMs: 4500 }
  );

  if (!llmReply) {
    return deterministic;
  }

  // Post-check: reject any LLM reply containing numbers absent from the context JSON
  if (!areNumbersGrounded(llmReply, contextJson)) {
    console.warn('[ai] rejected ungrounded numeric reply from LLM, falling back to deterministic answer');
    return deterministic;
  }

  return llmReply;
}
