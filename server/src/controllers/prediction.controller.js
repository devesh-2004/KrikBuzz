import {
  createPrediction,
  getLeaderboard,
  getUserPredictions,
} from "../services/prediction.service.js";

/**
 * POST /api/matches/:id/predictions
 */
export async function postPrediction(req, res) {
  const { innings, over, bucket } = req.validated.body;
  const prediction = await createPrediction({
    matchId: req.params.id,
    userId: req.user.id,
    innings,
    over,
    bucket,
  });

  return res.status(201).json({ prediction });
}

/**
 * GET /api/matches/:id/predictions/me
 */
export async function getMyPredictions(req, res) {
  const result = await getUserPredictions({
    matchId: req.params.id,
    userId: req.user.id,
  });

  return res.status(200).json(result);
}

/**
 * GET /api/matches/:id/leaderboard
 */
export async function getMatchLeaderboard(req, res) {
  const scope = req.validated?.query?.scope || "round";
  const result = await getLeaderboard(req.params.id, { scope });

  return res.status(200).json(result);
}
