
// netlify/functions/tp.js

const fa = require("../fa");
const crypto = require("crypto");
const { authenticate } = require("./auth");

const rtdb = fa.database();

const COLLECTION = "texture-packs";

const ALLOWED_VISIBILITY = [
    "public",
    "private"
];

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 2000;

// --------------------------------------------------
// Utilities
// --------------------------------------------------

function response(statusCode, data) {
    return {
        statusCode,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers":
                "Content-Type, Authorization",
            "Access-Control-Allow-Methods":
                "GET, POST, PATCH, DELETE, OPTIONS"
        },
        body: JSON.stringify(data)
    };
}

function getBody(event) {
    if (!event.body) return {};

    try {
        const body = event.isBase64Encoded
            ? Buffer.from(event.body, "base64").toString("utf8")
            : event.body;

        return JSON.parse(body);
    } catch {
        return null;
    }
}

function getPath(event) {
    return (event.path || "/")
        .replace(/^\/\.netlify\/functions\/tp/, "")
        .replace(/^\/tp/, "")
        .replace(/\/+$/, "") || "/";
}

function now() {
    return Math.floor(Date.now() / 1000);
}

function validText(value, maxLength) {
    return typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= maxLength;
}

function validURL(value) {
    if (value === undefined || value === null || value === "") {
        return true;
    }

    if (typeof value !== "string" || value.length > 2048) {
        return false;
    }

    try {
        return new URL(value).protocol === "https:";
    } catch {
        return false;
    }
}

function validTags(tags) {
    return tags === undefined ||
        (
            Array.isArray(tags) &&
            tags.length <= 20 &&
            tags.every(tag =>
                typeof tag === "string" &&
                tag.trim().length > 0 &&
                tag.length <= 40
            )
        );
}

function packRef(id) {
    return rtdb.ref(`${COLLECTION}/${id}`);
}

function validPackID(id) {
    return typeof id === "string" &&
        /^[a-f0-9-]{36}$/i.test(id);
}

function sanitizePack(pack) {
    return {
        id: pack.id,
        owner: pack.owner,
        name: pack.name,
        description: pack.description || "",
        version: pack.version,
        game: pack.game,
        platform: pack.platform,
        visibility: pack.visibility,
        download_url: pack.download_url || null,
        icon_url: pack.icon_url || null,
        tags: pack.tags || [],
        created_at: pack.created_at,
        updated_at: pack.updated_at
    };
}

// --------------------------------------------------
// Authentication
// --------------------------------------------------

async function requireAuth(event) {
    try {
        return await authenticate(event);
    } catch (error) {
        console.error("[Skunkian TP Auth]", error);
        return null;
    }
}

// --------------------------------------------------
// Create Texture Pack
// --------------------------------------------------

async function createPack(event, body) {
    const session = await requireAuth(event);

    if (!session) {
        return response(401, {
            error: "UNAUTHORIZED"
        });
    }

    const {
        name,
        description,
        version,
        game,
        platform,
        visibility,
        download_url,
        icon_url,
        tags
    } = body;

    if (!validText(name, MAX_NAME_LENGTH)) {
        return response(400, {
            error: "INVALID_NAME"
        });
    }

    if (
        description !== undefined &&
        (
            typeof description !== "string" ||
            description.length > MAX_DESCRIPTION_LENGTH
        )
    ) {
        return response(400, {
            error: "INVALID_DESCRIPTION"
        });
    }

    if (!validText(version, 32)) {
        return response(400, {
            error: "INVALID_VERSION"
        });
    }

    if (!validText(game, 100)) {
        return response(400, {
            error: "INVALID_GAME"
        });
    }

    if (!validText(platform, 100)) {
        return response(400, {
            error: "INVALID_PLATFORM"
        });
    }

    const packVisibility = visibility || "private";

    if (!ALLOWED_VISIBILITY.includes(packVisibility)) {
        return response(400, {
            error: "INVALID_VISIBILITY"
        });
    }

    if (
        !validURL(download_url) ||
        !validURL(icon_url)
    ) {
        return response(400, {
            error: "INVALID_URL",
            message: "Only HTTPS URLs are accepted."
        });
    }

    if (!validTags(tags)) {
        return response(400, {
            error: "INVALID_TAGS"
        });
    }

    const timestamp = now();
    const id = crypto.randomUUID();

    const pack = {
        id,
        owner: session.uid,

        name: name.trim(),
        description: (description || "").trim(),

        version: version.trim(),
        game: game.trim(),
        platform: platform.trim(),

        visibility: packVisibility,

        download_url: download_url || null,
        icon_url: icon_url || null,

        tags: (tags || []).map(tag => tag.trim()),

        created_at: timestamp,
        updated_at: timestamp
    };

    await packRef(id).set(pack);

    return response(201, {
        success: true,
        message: "Texture pack created successfully.",
        pack: sanitizePack(pack)
    });
}

// --------------------------------------------------
// List Texture Packs
// --------------------------------------------------

async function listPacks(event) {
    const session = await requireAuth(event);

    if (!session) {
        return response(401, {
            error: "UNAUTHORIZED"
        });
    }

    const snapshot = await rtdb
        .ref(COLLECTION)
        .orderByChild("owner")
        .equalTo(session.uid)
        .limitToLast(100)
        .once("value");

    const packs = [];

    snapshot.forEach(child => {
        packs.push(sanitizePack(child.val()));
    });

    packs.reverse();

    return response(200, {
        success: true,
        total: packs.length,
        packs
    });
}

// --------------------------------------------------
// Get Texture Pack
// --------------------------------------------------

async function getPack(event, id) {
    if (!validPackID(id)) {
        return response(400, {
            error: "INVALID_PACK_ID"
        });
    }

    const snapshot = await packRef(id).once("value");

    if (!snapshot.exists()) {
        return response(404, {
            error: "PACK_NOT_FOUND"
        });
    }

    const pack = snapshot.val();

    if (pack.visibility !== "public") {
        const session = await requireAuth(event);

        if (!session || session.uid !== pack.owner) {
            return response(404, {
                error: "PACK_NOT_FOUND"
            });
        }
    }

    return response(200, {
        success: true,
        pack: sanitizePack(pack)
    });
}

// --------------------------------------------------
// Update Texture Pack
// --------------------------------------------------

async function updatePack(event, id, body) {
    const session = await requireAuth(event);

    if (!session) {
        return response(401, {
            error: "UNAUTHORIZED"
        });
    }

    if (!validPackID(id)) {
        return response(400, {
            error: "INVALID_PACK_ID"
        });
    }

    const ref = packRef(id);
    const snapshot = await ref.once("value");

    if (!snapshot.exists()) {
        return response(404, {
            error: "PACK_NOT_FOUND"
        });
    }

    const pack = snapshot.val();

    if (pack.owner !== session.uid) {
        return response(403, {
            error: "FORBIDDEN"
        });
    }

    const allowedFields = [
        "name",
        "description",
        "version",
        "game",
        "platform",
        "visibility",
        "download_url",
        "icon_url",
        "tags"
    ];

    const updates = {};

    for (const key of Object.keys(body)) {
        if (!allowedFields.includes(key)) {
            return response(400, {
                error: "INVALID_FIELD",
                field: key
            });
        }

        updates[key] = body[key];
    }

    if (Object.keys(updates).length === 0) {
        return response(400, {
            error: "EMPTY_UPDATE"
        });
    }

    if (
        updates.name !== undefined &&
        !validText(updates.name, MAX_NAME_LENGTH)
    ) {
        return response(400, {
            error: "INVALID_NAME"
        });
    }

    if (
        updates.description !== undefined &&
        (
            typeof updates.description !== "string" ||
            updates.description.length > MAX_DESCRIPTION_LENGTH
        )
    ) {
        return response(400, {
            error: "INVALID_DESCRIPTION"
        });
    }

    if (
        updates.version !== undefined &&
        !validText(updates.version, 32)
    ) {
        return response(400, {
            error: "INVALID_VERSION"
        });
    }

    if (
        updates.game !== undefined &&
        !validText(updates.game, 100)
    ) {
        return response(400, {
            error: "INVALID_GAME"
        });
    }

    if (
        updates.platform !== undefined &&
        !validText(updates.platform, 100)
    ) {
        return response(400, {
            error: "INVALID_PLATFORM"
        });
    }

    if (
        updates.visibility !== undefined &&
        !ALLOWED_VISIBILITY.includes(updates.visibility)
    ) {
        return response(400, {
            error: "INVALID_VISIBILITY"
        });
    }

    if (
        !validURL(updates.download_url) ||
        !validURL(updates.icon_url)
    ) {
        return response(400, {
            error: "INVALID_URL"
        });
    }

    if (!validTags(updates.tags)) {
        return response(400, {
            error: "INVALID_TAGS"
        });
    }

    if (updates.name !== undefined) {
        updates.name = updates.name.trim();
    }

    if (updates.description !== undefined) {
        updates.description = updates.description.trim();
    }

    if (updates.version !== undefined) {
        updates.version = updates.version.trim();
    }

    if (updates.game !== undefined) {
        updates.game = updates.game.trim();
    }

    if (updates.platform !== undefined) {
        updates.platform = updates.platform.trim();
    }

    if (updates.tags !== undefined) {
        updates.tags = updates.tags.map(tag => tag.trim());
    }

    updates.updated_at = now();

    await ref.update(updates);

    const updatedSnapshot = await ref.once("value");

    return response(200, {
        success: true,
        message: "Texture pack updated successfully.",
        pack: sanitizePack(updatedSnapshot.val())
    });
}

// --------------------------------------------------
// Delete Texture Pack
// --------------------------------------------------

async function deletePack(event, id) {
    const session = await requireAuth(event);

    if (!session) {
        return response(401, {
            error: "UNAUTHORIZED"
        });
    }

    if (!validPackID(id)) {
        return response(400, {
            error: "INVALID_PACK_ID"
        });
    }

    const ref = packRef(id);
    const snapshot = await ref.once("value");

    if (!snapshot.exists()) {
        return response(404, {
            error: "PACK_NOT_FOUND"
        });
    }

    const pack = snapshot.val();

    if (pack.owner !== session.uid) {
        return response(403, {
            error: "FORBIDDEN"
        });
    }

    await ref.remove();

    return response(200, {
        success: true,
        message: "Texture pack deleted successfully.",
        id
    });
}

// --------------------------------------------------
// Main Handler
// --------------------------------------------------

exports.handler = async event => {
    try {
        const method = (event.httpMethod || "GET").toUpperCase();

        if (method === "OPTIONS") {
            return response(204, {});
        }

        const path = getPath(event);
        const body = getBody(event);

        if (body === null) {
            return response(400, {
                error: "INVALID_JSON"
            });
        }

        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
        ) {
            return response(400, {
                error: "INVALID_BODY"
            });
        }

        // POST /create
        if (path === "/create" && method === "POST") {
            return await createPack(event, body);
        }

        // GET /list
        if (path === "/list" && method === "GET") {
            return await listPacks(event);
        }

        const match = path.match(/^\/([a-f0-9-]{36})$/i);

        if (match) {
            const id = match[1];

            // GET /:id
            if (method === "GET") {
                return await getPack(event, id);
            }

            // PATCH /:id
            if (method === "PATCH") {
                return await updatePack(event, id, body);
            }

            // DELETE /:id
            if (method === "DELETE") {
                return await deletePack(event, id);
            }
        }

        return response(404, {
            error: "ENDPOINT_NOT_FOUND",
            path
        });

    } catch (error) {
        console.error("[Skunkian TP]", error);

        return response(500, {
            error: "INTERNAL_SERVER_ERROR"
        });
    }
};
