
const ROBLOX_SERVERS_API =
  "https://games.roblox.com/v2/games";

const MAX_SERVERS = 50;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json"
};

function response(statusCode, data) {
  return {
    statusCode,
    headers: corsHeaders,
    body: JSON.stringify(data)
  };
}

function getRouteParams(event) {
  const segments = event.path
    .split("/")
    .filter(Boolean);

  const functionIndex = segments.findIndex(
    segment =>
      segment === "getserver" ||
      segment === "getservers"
  );

  if (functionIndex === -1) {
    return {};
  }

  return {
    placeId: segments[functionIndex + 1],
    jobId: segments[functionIndex + 2] || null
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: corsHeaders,
      body: ""
    };
  }

  if (event.httpMethod !== "GET") {
    return response(405, {
      error: "Method Not Allowed"
    });
  }

  try {
    const { placeId, jobId } = getRouteParams(event);

    if (!placeId || !/^\d+$/.test(placeId)) {
      return response(400, {
        error: "Invalid or missing placeId"
      });
    }

    const params = event.queryStringParameters || {};

    const nextpage = params.nextpage || "";
    const serverLimits = Math.min(
      Math.max(
        parseInt(params.server_limits || "50", 10) || 50,
        1
      ),
      MAX_SERVERS
    );

    if (nextpage.length > 2048) {
      return response(400, {
        error: "Invalid pagination cursor"
      });
    }

    const url = new URL(
      `${ROBLOX_SERVERS_API}/${placeId}/servers/Public`
    );

    url.searchParams.set("cursor", nextpage);
    url.searchParams.set("sortOrder", "Desc");
    url.searchParams.set("excludeFullGames", "true");
    url.searchParams.set("orderBy", "Recommended");
    url.searchParams.set("limit", String(serverLimits));

    const upstream = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(15000)
    });

    if (!upstream.ok) {
      return response(upstream.status, {
        error: "Roblox API request failed",
        upstream_status: upstream.status
      });
    }

    const result = await upstream.json();

    if (!Array.isArray(result.data)) {
      return response(502, {
        error: "Invalid Roblox server response"
      });
    }

    // Only expose public server information.
    // Ping, FPS and player tokens are intentionally excluded.
    const servers = result.data.map(server => ({
      id: server.id,
      maxPlayers: server.maxPlayers,
      playing: server.playing,
      languageMatchCount: server.languageMatchCount,
      friendCount: server.friendCount
    }));

    // Optional jobId lookup within the returned page.
    const selectedServer = jobId
      ? servers.find(server => server.id === jobId) || null
      : undefined;

    return response(200, {
      success: true,
      placeId,
      jobId,
      server_limits: serverLimits,

      total: servers.length,

      ...(jobId
        ? {
            found: selectedServer !== null,
            server: selectedServer
          }
        : {
            data: servers
          }),

      previouspage: result.previousPageCursor || null,
      nextpage: result.nextPageCursor || null
    });

  } catch (error) {
    console.error("Skunkian GetServers:", error.message);

    return response(500, {
      error: "Internal Server Error"
    });
  }
};
