import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchChatMessages,
  fetchLeaderboard,
  fetchMatch,
  fetchMatchSummaries,
  fetchMyPredictions,
  getMatchWsUrl,
} from "../lib/api.js";

const MAX_ROUND_BALLS = 80;
const MAX_CHAT_MESSAGES = 100;

function getCacheStorageKey(matchId) {
  return `krikbuzz_offline_cache_${matchId}`;
}

function readOfflineCache(matchId) {
  try {
    const raw = window.localStorage.getItem(getCacheStorageKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeOfflineCache(matchId, payload) {
  try {
    window.localStorage.setItem(
      getCacheStorageKey(matchId),
      JSON.stringify(payload)
    );
  } catch {
    // ignore storage quota errors
  }
}

export function useMatchSocket({
  matchId = "demo",
  user,
  wicketNotificationsEnabled = false,
}) {
  const initialCache = useMemo(() => readOfflineCache(matchId), [matchId]);

  const [match, setMatch] = useState(() => initialCache?.scorecard || null);
  const [rawBalls, setRawBalls] = useState(() =>
    Array.isArray(initialCache?.recentBalls) ? initialCache.recentBalls : []
  );
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [lastScoredInfo, setLastScoredInfo] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [wsStatus, setWsStatus] = useState(() =>
    typeof navigator !== "undefined" && navigator.onLine === false
      ? "offline"
      : "connecting"
  );
  const [lastSeq, setLastSeq] = useState(() => initialCache?.scorecard?.lastSeq || 0);
  const [initialLoading, setInitialLoading] = useState(!initialCache?.scorecard);
  const [initialError, setInitialError] = useState("");
  const [lastHighlight, setLastHighlight] = useState(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [offlineSavedAt, setOfflineSavedAt] = useState(
    () => initialCache?.savedAt || null
  );

  const lastSeqRef = useRef(initialCache?.scorecard?.lastSeq || 0);
  const seenSeqsRef = useRef(
    new Set(
      (Array.isArray(initialCache?.recentBalls) ? initialCache.recentBalls : [])
        .map((b) => b?.seq)
        .filter((s) => typeof s === "number")
    )
  );
  const seenChatIdsRef = useRef(new Set());
  const hasSnapshotRef = useRef(false);
  const userRef = useRef(user);
  const wicketNotifyRef = useRef(wicketNotificationsEnabled);
  const onScoreRefreshPredictionsRef = useRef(null);
  const reconnectFnRef = useRef(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    wicketNotifyRef.current = wicketNotificationsEnabled;
  }, [wicketNotificationsEnabled]);

  const appendChatMessage = useCallback((message) => {
    if (!message?.id || seenChatIdsRef.current.has(message.id)) {
      return;
    }
    seenChatIdsRef.current.add(message.id);
    setChatMessages((prev) => [...prev, message].slice(-MAX_CHAT_MESSAGES));
  }, []);

  const loadInitialData = useCallback(async () => {
    setInitialError("");
    try {
      const [matchRes, lbRes, chatRes, sumRes] = await Promise.allSettled([
        fetchMatch(matchId),
        fetchLeaderboard(matchId, "round"),
        fetchChatMessages(matchId, 50),
        fetchMatchSummaries(matchId),
      ]);

      let anySucceeded = false;
      if (matchRes.status === "fulfilled" && matchRes.value?.match) {
        const serverMatch = matchRes.value.match;
        anySucceeded = true;
        setMatch((prev) => {
          if (
            !prev ||
            serverMatch.roundNumber !== prev.roundNumber ||
            serverMatch.lastSeq >= (prev.lastSeq || 0)
          ) {
            return serverMatch;
          }
          return prev;
        });

        const serverSeq = Number(serverMatch.lastSeq || 0);
        const minWindowSeq = Math.max(0, serverSeq - MAX_ROUND_BALLS);
        if (serverSeq < lastSeqRef.current) {
          seenSeqsRef.current.clear();
          setRawBalls([]);
          lastSeqRef.current = minWindowSeq;
          setLastSeq(minWindowSeq);
        } else if (lastSeqRef.current < minWindowSeq) {
          lastSeqRef.current = minWindowSeq;
          setLastSeq(minWindowSeq);
        }
      }
      if (lbRes.status === "fulfilled" && Array.isArray(lbRes.value?.leaderboard)) {
        anySucceeded = true;
        setLeaderboard(lbRes.value.leaderboard);
      }
      if (chatRes.status === "fulfilled" && Array.isArray(chatRes.value?.messages)) {
        anySucceeded = true;
        for (const msg of chatRes.value.messages) {
          appendChatMessage(msg);
        }
      }
      if (sumRes.status === "fulfilled" && Array.isArray(sumRes.value?.summaries)) {
        anySucceeded = true;
        setSummaries(sumRes.value.summaries);
      }

      if (!anySucceeded) {
        setInitialError(
          "Unable to reach the match server. Showing cached data if available."
        );
      }
    } catch (err) {
      setInitialError(err?.message || "Failed to load match data.");
    } finally {
      setInitialLoading(false);
    }
  }, [appendChatMessage, matchId]);

  useEffect(() => {
    let disposed = false;
    let ws = null;
    let reconnectTimer = null;
    let retryAttempt = 0;

    function clearTimer() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function connect(isManual = false) {
      if (disposed) return;
      clearTimer();
      hasSnapshotRef.current = false;

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setWsStatus("offline");
        return;
      }

      if (isManual) {
        retryAttempt = 0;
      }
      setWsStatus(retryAttempt === 0 ? "connecting" : "reconnecting");

      const wsUrl = getMatchWsUrl(matchId, lastSeqRef.current);
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setWsStatus("offline");
        return;
      }

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        retryAttempt = 0;
        setWsStatus("live");
        setInitialError("");
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "ball" && msg.ball) {
          const seq = msg.seq;
          if (typeof seq !== "number" || seenSeqsRef.current.has(seq)) {
            return;
          }
          seenSeqsRef.current.add(seq);
          if (seq > lastSeqRef.current) {
            lastSeqRef.current = seq;
            setLastSeq(seq);
          }

          setRawBalls((prev) => {
            const next = [msg.ball, ...prev];
            next.sort((a, b) => b.seq - a.seq);
            return next.slice(0, MAX_ROUND_BALLS);
          });

          if (msg.scorecard) {
            setMatch(msg.scorecard);
          }

          if (msg.ball.isWicket) {
            setLastHighlight({ seq, kind: "wicket" });
            setLiveAnnouncement(
              `Wicket! ${msg.ball.batter} out (${msg.ball.wicketType || "wicket"}). Score ${
                msg.scorecard?.score?.runs ?? ""
              } for ${msg.scorecard?.score?.wickets ?? ""}.`
            );

            // Notify ONLY on live (post-snapshot) wicket deliveries when opted in
            if (
              hasSnapshotRef.current &&
              wicketNotifyRef.current &&
              typeof Notification !== "undefined" &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification("WICKET! — Krikbuzz Live", {
                  body: `${msg.ball.batter} out (${msg.ball.wicketType || "wicket"}) b ${msg.ball.bowler} · ${
                    msg.scorecard?.battingTeam || ""
                  } ${msg.scorecard?.score?.runs ?? 0}/${msg.scorecard?.score?.wickets ?? 0}`,
                });
              } catch {
                // ignore notification display errors
              }
            }
          } else if (msg.ball.runsOffBat === 6 || msg.ball.runsOffBat === 4) {
            setLastHighlight({
              seq,
              kind: msg.ball.runsOffBat === 6 ? "six" : "four",
            });
            setLiveAnnouncement(
              `${msg.ball.runsOffBat === 6 ? "Six" : "Four"} by ${msg.ball.batter}! Score ${
                msg.scorecard?.score?.runs ?? ""
              } for ${msg.scorecard?.score?.wickets ?? ""}.`
            );
          }
          return;
        }

        if (msg.type === "commentary" && typeof msg.ballSeq === "number") {
          setRawBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.ballSeq
                ? {
                    ...b,
                    commentary: msg.commentary,
                    commentarySource: msg.source || "fallback",
                  }
                : b
            )
          );
          return;
        }

        if (msg.type === "innings_summary" && Array.isArray(msg.highlights)) {
          setSummaries((prev) => {
            const filtered = prev.filter(
              (s) =>
                !(s.roundNumber === msg.roundNumber && s.innings === msg.innings)
            );
            return [
              ...filtered,
              {
                roundNumber: msg.roundNumber,
                innings: msg.innings,
                highlights: msg.highlights,
              },
            ].sort((a, b) => a.innings - b.innings);
          });
          return;
        }

        if (msg.type === "leaderboard") {
          setLeaderboard(Array.isArray(msg.leaderboard) ? msg.leaderboard : []);
          if (msg.over !== undefined && msg.actualRuns !== undefined) {
            setLastScoredInfo({
              innings: msg.innings,
              over: msg.over,
              actualRuns: msg.actualRuns,
              actualBucket: msg.actualBucket,
            });
          } else {
            setLastScoredInfo(null);
          }
          if (userRef.current) {
            fetchMyPredictions(matchId)
              .then((data) => {
                if (!disposed && Array.isArray(data?.predictions)) {
                  onScoreRefreshPredictionsRef.current?.(data.predictions);
                }
              })
              .catch(() => {});
          }
          return;
        }

        if (msg.type === "chat" && msg.message) {
          appendChatMessage(msg.message);
          return;
        }

        if (
          (msg.type === "snapshot" ||
            msg.type === "status" ||
            msg.type === "innings_start" ||
            msg.type === "match_reset") &&
          msg.scorecard
        ) {
          if (msg.type === "snapshot") {
            hasSnapshotRef.current = true;
          }
          setMatch(msg.scorecard);
          if (msg.type === "innings_start") {
            setLiveAnnouncement(
              `Innings ${msg.innings} started. Target ${msg.scorecard.target ?? ""}.`
            );
          } else if (msg.type === "match_reset") {
            setRawBalls([]);
            setSummaries([]);
            setLastScoredInfo(null);
            onScoreRefreshPredictionsRef.current?.([]);
            setLiveAnnouncement(
              `New demo match round ${msg.roundNumber} started.`
            );
          }
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setWsStatus("offline");
          return;
        }
        setWsStatus("reconnecting");
        const baseDelay = Math.min(1000 * 2 ** retryAttempt, 15000);
        const jitter = Math.floor(Math.random() * 400);
        retryAttempt += 1;
        reconnectTimer = setTimeout(() => connect(false), baseDelay + jitter);
      };

      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    }

    reconnectFnRef.current = () => {
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      connect(true);
    };

    function handleOnline() {
      reconnectFnRef.current?.();
      void loadInitialData();
    }

    function handleOffline() {
      clearTimer();
      setWsStatus("offline");
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    void (async () => {
      await loadInitialData();
      if (!disposed) {
        connect(false);
      }
    })();

    return () => {
      disposed = true;
      clearTimer();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        } else if (ws.readyState === WebSocket.CONNECTING) {
          // Close cleanly once handshake finishes to avoid mid-upgrade TCP RST (Vite ECONNRESET)
          ws.onopen = () => {
            try {
              ws.close();
            } catch {
              // ignore
            }
          };
          ws.onerror = () => {};
        }
      }
    };
  }, [appendChatMessage, loadInitialData, matchId]);

  const activeRound = match?.roundNumber;
  const balls = useMemo(() => {
    if (!activeRound) return rawBalls;
    return rawBalls.filter((b) => b.roundNumber === activeRound);
  }, [activeRound, rawBalls]);

  const activeSummaries = useMemo(() => {
    if (!activeRound) return summaries;
    return summaries.filter((s) => s.roundNumber === activeRound);
  }, [activeRound, summaries]);

  useEffect(() => {
    if (!match) return;
    const savedAt = new Date().toISOString();
    setOfflineSavedAt(savedAt);
    writeOfflineCache(matchId, {
      scorecard: match,
      recentBalls: balls.slice(0, 20),
      roundNumber: match.roundNumber,
      savedAt,
    });
  }, [balls, match, matchId]);

  const reconnectNow = useCallback(() => {
    reconnectFnRef.current?.();
    void loadInitialData();
  }, [loadInitialData]);

  const setPredictionsSyncCallback = useCallback((fn) => {
    onScoreRefreshPredictionsRef.current = fn;
  }, []);

  return {
    match,
    balls,
    summaries: activeSummaries,
    leaderboard,
    lastScoredInfo,
    chatMessages,
    wsStatus,
    lastSeq,
    initialLoading,
    initialError,
    lastHighlight,
    liveAnnouncement,
    offlineSavedAt,
    reconnectNow,
    appendChatMessage,
    setPredictionsSyncCallback,
  };
}
