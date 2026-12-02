
const API = "https://api.football-data.org/v4";

const ALLOWED = ["PL", "PD", "CL", "SA", "BL1", "FL1"];

async function footballFetch(path) {
  const token = process.env.FOOTBALL_DATA_TOKEN;

  if (!token) {
    throw new Error("Football API token is missing in Vercel.");
  }

  const response = await fetch(API + path, {
    headers: {
      "X-Auth-Token": token
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || `Football API error: ${response.status}`
    );
  }

  return data;
}

function average(values) {
  return values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : null;
}

function probabilityOver15(expectedGoals) {
  return Math.round(
    (1 - Math.exp(-expectedGoals) *
    (1 + expectedGoals)) * 100
  );
}

async function makePredictions(matches) {
  const upcoming = matches
    .filter(m => ["SCHEDULED", "TIMED"].includes(m.status))
    .slice(0, 5);

  const predictions = await Promise.all(
    upcoming.map(async match => {
      try {
        const [homeData, awayData] = await Promise.all([
          footballFetch(
            `/teams/${match.homeTeam.id}/matches?status=FINISHED&limit=10`
          ),
          footballFetch(
            `/teams/${match.awayTeam.id}/matches?status=FINISHED&limit=10`
          )
        ]);

        const homeGames = (homeData.matches || [])
          .filter(m => m.homeTeam.id === match.homeTeam.id);

        const awayGames = (awayData.matches || [])
          .filter(m => m.awayTeam.id === match.awayTeam.id);

        const homeGoals = average(
          homeGames.map(m => m.score.fullTime.home)
            .filter(Number.isFinite)
        );

        const awayConceded = average(
          awayGames.map(m => m.score.fullTime.home)
            .filter(Number.isFinite)
        );

        if (
          homeGoals === null ||
          awayConceded === null ||
          homeGames.length < 3 ||
          awayGames.length < 3
        ) return null;

        const expected = (homeGoals + awayConceded) / 2;
        const probability = probabilityOver15(expected);

        return {
          matchId: match.id,
          competition: match.competition.name,
          homeTeam: match.homeTeam.name,
          awayTeam: match.awayTeam.name,
          utcDate: match.utcDate,
          selection: `${match.homeTeam.name} over 1.5 team goals`,
          probability,
          confidence:
            homeGames.length >= 6 && awayGames.length >= 6
              ? "Medium"
              : "Low",
          explanation:
            `Home team average home goals: ${homeGoals.toFixed(2)}. ` +
            `Opponent average away goals conceded: ${awayConceded.toFixed(2)}. ` +
            `Estimated goals: ${expected.toFixed(2)}.`
        };
      } catch {
        return null;
      }
    })
  );

  return predictions.filter(Boolean);
}

module.exports = async (req, res) => {
  const competition = String(
    req.query.competition || "PL"
  ).toUpperCase();

  const type = req.query.type || "matches";

  if (!ALLOWED.includes(competition)) {
    return res.status(400).json({
      error: "Invalid competition."
    });
  }

  try {
    if (type === "standings") {
      const data = await footballFetch(
        `/competitions/${competition}/standings`
      );

      return res.status(200).json(data);
    }

    if (!["matches", "predictions"].includes(type)) {
      return res.status(400).json({
        error: "Invalid request type."
      });
    }

    const now = new Date();
    const from = new Date(now.getTime() - 14 * 86400000);
    const to = new Date(now.getTime() + 30 * 86400000);

    const date = d => d.toISOString().slice(0, 10);

    const data = await footballFetch(
      `/competitions/${competition}/matches?dateFrom=${date(from)}&dateTo=${date(to)}`
    );

    if (type === "matches") {
      return res.status(200).json(data);
    }

    const predictions = await makePredictions(
      data.matches || []
    );

    return res.status(200).json({ predictions });

  } catch (error) {
    return res.status(502).json({
      error: error.message
    });
  }
};
      
