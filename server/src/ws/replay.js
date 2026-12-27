import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { buildMatchSnapshot, toBallDto } from "../utils/cricket.js";

/**
 * Shared gapless replay & liveBuffer drain for both Node `ws` and Cloudflare `WebSocketPair`.
 */
export async function executeWsReplay({ matchId, since, client, sendText, isOpen }) {
  const missedBalls = await Ball.find({ matchId, seq: { $gt: since } })
    .sort({ seq: 1 })
    .lean();
  const latestMatch = await Match.findOne({ matchId }).lean();

  if (!isOpen()) {
    return false;
  }

  for (const ball of missedBalls) {
    if (!isOpen()) {
      return false;
    }
    if (ball.seq > client.highestSentSeq) {
      sendText(
        JSON.stringify({
          type: "ball",
          seq: ball.seq,
          ball: toBallDto(ball),
        })
      );
      client.highestSentSeq = ball.seq;
    }
  }

  const bufferedBalls = [];
  const bufferedLifecycle = [];
  for (const evt of client.liveBuffer) {
    if (evt?.type === "ball") {
      bufferedBalls.push(evt);
    } else if (evt) {
      bufferedLifecycle.push(evt);
    }
  }
  client.liveBuffer.length = 0;

  bufferedBalls.sort((a, b) => a.seq - b.seq);
  let latestScorecard = latestMatch ? buildMatchSnapshot(latestMatch) : null;

  for (const evt of bufferedBalls) {
    if (!isOpen()) return false;
    if (evt.seq > client.highestSentSeq) {
      sendText(JSON.stringify(evt));
      client.highestSentSeq = evt.seq;
    }
    if (evt.scorecard) {
      latestScorecard = evt.scorecard;
    }
  }

  for (const evt of bufferedLifecycle) {
    if (!isOpen()) return false;
    sendText(JSON.stringify(evt));
    if (evt.scorecard) {
      latestScorecard = evt.scorecard;
    }
  }

  client.state = "live";
  if (latestScorecard && isOpen()) {
    sendText(
      JSON.stringify({
        type: "snapshot",
        matchId,
        scorecard: latestScorecard,
      })
    );
  }

  return true;
}
