/**
 * Stardance GitHub Importer - Background Service Worker
 * Handles AI API calls, dynamic model fetching, and OAuth Device Flow
 */

// OAuth Device Flow state — stored in chrome.storage.session so it survives
// MV3 service worker suspensions (Chrome can kill the SW after ~30s of inactivity).
// chrome.storage.session is cleared on browser close, never written to disk.
async function getDeviceFlowState() {
    const { deviceFlowState = null } =
        await chrome.storage.session.get("deviceFlowState");
    return deviceFlowState;
}

async function setDeviceFlowState(state) {
    if (state === null) {
        return chrome.storage.session.remove("deviceFlowState");
    }
    return chrome.storage.session.set({ deviceFlowState: state });
}

const OPENAI_OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const OPENAI_AUTH_STORAGE_KEY = "openaiCodexAuth";
const OPENAI_AUTH_BASE_URL = "https://auth.openai.com";
const OPENAI_CODEX_API_BASE = "https://chatgpt.com/backend-api/codex";
const OPENAI_CODEX_CLIENT_VERSION = "0.146.0";

async function getOpenAIDeviceFlowState() {
    const { openAIDeviceFlowState = null } =
        await chrome.storage.session.get("openAIDeviceFlowState");
    return openAIDeviceFlowState;
}

async function setOpenAIDeviceFlowState(state) {
    if (state === null) {
        return chrome.storage.session.remove("openAIDeviceFlowState");
    }
    return chrome.storage.session.set({ openAIDeviceFlowState: state });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "AI_GENERATE_DESCRIPTION") {
        handleAIGeneration(message)
            .then(sendResponse)
            .catch((e) =>
                sendResponse({ description: null, error: e.message }),
            );
        return true;
    }

    if (message.type === "AI_TEST_CONNECTION") {
        testConnection(message.settings, message.githubToken)
            .then(sendResponse)
            .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;
    }

    if (message.type === "AI_FETCH_MODELS") {
        fetchModels(message.settings, message.githubToken)
            .then(sendResponse)
            .catch((e) => sendResponse({ models: [], error: e.message }));
        return true;
    }

    if (message.type === "AI_GENERATE_DECLARATION") {
        handleAIDeclarationGeneration(message)
            .then(sendResponse)
            .catch((e) =>
                sendResponse({ declaration: null, error: e.message }),
            );
        return true;
    }

    if (message.type === "OPENAI_AUTH_STATUS") {
        getOpenAIAuthStatus()
            .then(sendResponse)
            .catch((e) => sendResponse({ connected: false, error: e.message }));
        return true;
    }

    if (message.type === "OPENAI_AUTH_START") {
        startOpenAIDeviceFlow()
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OPENAI_AUTH_POLL") {
        pollOpenAIDeviceFlow()
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OPENAI_AUTH_LOGOUT") {
        clearOpenAIAuth()
            .then(() => sendResponse({ success: true }))
            .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;
    }

    if (message.type === "CREATE_GITHUB_ISSUE") {
        createGitHubIssue(message.githubToken, message.issue)
            .then(sendResponse)
            .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;
    }

    // OAuth Device Flow handlers
    if (message.type === "OAUTH_START_DEVICE_FLOW") {
        startDeviceFlow(message.clientId, message.scopes)
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OAUTH_POLL_TOKEN") {
        pollForToken(message.clientId)
            .then(sendResponse)
            .catch((e) => sendResponse({ error: e.message }));
        return true;
    }

    if (message.type === "OAUTH_CANCEL") {
        setDeviceFlowState(null); // fire-and-forget, no need to await
        sendResponse({ cancelled: true });
        return true;
    }
});

// ─── OAuth Device Flow ──────────────────────────────────────────────────────

async function startDeviceFlow(clientId, scopes = "public_repo read:user") {
    const resp = await fetch("https://github.com/login/device/code", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
        },
        body: JSON.stringify({
            client_id: clientId,
            scope: scopes,
        }),
    });

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(
            err.error_description || `GitHub error: ${resp.status}`,
        );
    }

    const data = await resp.json();
    await setDeviceFlowState({
        deviceCode: data.device_code,
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        expiresIn: data.expires_in,
        interval: data.interval || 5,
        expiresAt: Date.now() + data.expires_in * 1000,
    });

    return {
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        expiresIn: data.expires_in,
        interval: data.interval || 5,
    };
}

async function pollForToken(clientId) {
    const state = await getDeviceFlowState();

    if (!state) {
        throw new Error("No active device flow. Please start again.");
    }

    if (Date.now() > state.expiresAt) {
        await setDeviceFlowState(null);
        throw new Error("Device code expired. Please start again.");
    }

    const resp = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
        },
        body: JSON.stringify({
            client_id: clientId,
            device_code: state.deviceCode,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        }),
    });

    if (!resp.ok) {
        throw new Error(`GitHub token request failed (${resp.status}).`);
    }

    const data = await resp.json();

    if (data.error) {
        if (data.error === "authorization_pending") {
            return { pending: true, interval: state.interval };
        }
        if (data.error === "slow_down") {
            const newInterval = (state.interval || 5) + 5;
            await setDeviceFlowState({ ...state, interval: newInterval });
            return { pending: true, interval: newInterval };
        }
        if (data.error === "expired_token") {
            await setDeviceFlowState(null);
            throw new Error("Device code expired. Please start again.");
        }
        if (data.error === "access_denied") {
            await setDeviceFlowState(null);
            throw new Error("Authorization was denied by the user.");
        }
        throw new Error(data.error_description || data.error);
    }

    // Success! We got the token
    await setDeviceFlowState(null);
    return {
        accessToken: data.access_token,
        tokenType: data.token_type,
        scope: data.scope,
    };
}

// ─── OpenAI / Codex device authentication ───────────────────────────────────

function decodeJwtPayload(token) {
    try {
        const payload = token.split(".")[1];
        const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
        const padded = normalized.padEnd(
            normalized.length + ((4 - (normalized.length % 4)) % 4),
            "=",
        );
        return JSON.parse(atob(padded));
    } catch (_) {
        return {};
    }
}

function getChatGPTAccountId(idToken) {
    const claims = decodeJwtPayload(idToken || "");
    return (
        claims.chatgpt_account_id ||
        claims["https://api.openai.com/auth"]?.chatgpt_account_id ||
        null
    );
}

async function readOpenAIAuth() {
    const stored = await chrome.storage.local.get(OPENAI_AUTH_STORAGE_KEY);
    return stored[OPENAI_AUTH_STORAGE_KEY] || null;
}

async function writeOpenAIAuth(auth) {
    return chrome.storage.local.set({ [OPENAI_AUTH_STORAGE_KEY]: auth });
}

async function clearOpenAIAuth() {
    await Promise.all([
        chrome.storage.local.remove(OPENAI_AUTH_STORAGE_KEY),
        setOpenAIDeviceFlowState(null),
    ]);
}

async function startOpenAIDeviceFlow() {
    const resp = await fetch(
        `${OPENAI_AUTH_BASE_URL}/api/accounts/deviceauth/usercode`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ client_id: OPENAI_OAUTH_CLIENT_ID }),
        },
    );
    if (!resp.ok) {
        throw new Error(
            resp.status === 404
                ? "ChatGPT device login is unavailable for this account."
                : `OpenAI sign-in failed (${resp.status}).`,
        );
    }

    const data = await resp.json();
    const interval = Math.max(Number.parseInt(data.interval, 10) || 5, 3);
    await setOpenAIDeviceFlowState({
        deviceAuthId: data.device_auth_id,
        userCode: data.user_code || data.usercode,
        interval,
        expiresAt: Date.now() + 15 * 60 * 1000,
    });
    return {
        userCode: data.user_code || data.usercode,
        verificationUri: `${OPENAI_AUTH_BASE_URL}/codex/device`,
        expiresIn: 15 * 60,
        interval,
    };
}

async function exchangeOpenAICode(codeData) {
    const body = new URLSearchParams({
        grant_type: "authorization_code",
        code: codeData.authorization_code,
        redirect_uri: `${OPENAI_AUTH_BASE_URL}/deviceauth/callback`,
        client_id: OPENAI_OAUTH_CLIENT_ID,
        code_verifier: codeData.code_verifier,
    });
    const resp = await fetch(`${OPENAI_AUTH_BASE_URL}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
    });
    if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(
            data.error_description ||
                data.error?.message ||
                `OpenAI token exchange failed (${resp.status}).`,
        );
    }
    const tokens = await resp.json();
    const auth = {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        accountId: getChatGPTAccountId(tokens.id_token),
        expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
    };
    await writeOpenAIAuth(auth);
    return auth;
}

async function pollOpenAIDeviceFlow() {
    const state = await getOpenAIDeviceFlowState();
    if (!state) throw new Error("No OpenAI sign-in is in progress.");
    if (Date.now() > state.expiresAt) {
        await setOpenAIDeviceFlowState(null);
        throw new Error("The OpenAI sign-in code expired. Start again.");
    }

    const resp = await fetch(
        `${OPENAI_AUTH_BASE_URL}/api/accounts/deviceauth/token`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                device_auth_id: state.deviceAuthId,
                user_code: state.userCode,
            }),
        },
    );
    if (resp.status === 403 || resp.status === 404) {
        return { pending: true, interval: state.interval };
    }
    if (!resp.ok) {
        throw new Error(`OpenAI sign-in failed (${resp.status}).`);
    }

    const codeData = await resp.json();
    await exchangeOpenAICode(codeData);
    await setOpenAIDeviceFlowState(null);
    return { connected: true };
}

async function refreshOpenAIAuth(auth) {
    if (!auth?.refreshToken) {
        throw new Error("Your ChatGPT session expired. Sign in again.");
    }
    const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: auth.refreshToken,
        client_id: OPENAI_OAUTH_CLIENT_ID,
    });
    const resp = await fetch(`${OPENAI_AUTH_BASE_URL}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
    });
    if (!resp.ok) {
        await clearOpenAIAuth();
        throw new Error("Your ChatGPT session expired. Sign in again.");
    }
    const tokens = await resp.json();
    const refreshed = {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || auth.refreshToken,
        idToken: tokens.id_token || auth.idToken,
        accountId:
            getChatGPTAccountId(tokens.id_token) || auth.accountId || null,
        expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
    };
    await writeOpenAIAuth(refreshed);
    return refreshed;
}

async function getValidOpenAIAuth() {
    const auth = await readOpenAIAuth();
    if (!auth?.accessToken) return null;
    if ((auth.expiresAt || 0) > Date.now() + 60_000) return auth;
    return refreshOpenAIAuth(auth);
}

async function getOpenAIAuthStatus() {
    try {
        const auth = await getValidOpenAIAuth();
        return { connected: Boolean(auth) };
    } catch (e) {
        return { connected: false, error: e.message };
    }
}

// ─── AI Declaration Generation ──────────────────────────────────────────────

async function handleAIDeclarationGeneration({
    projectTitle,
    projectDescription,
    settings,
    githubToken,
}) {
    const prompt = buildDeclarationPrompt(projectTitle, projectDescription);
    const declaration = await callProvider(settings, prompt, githubToken);
    return { declaration, error: null };
}

function buildDeclarationPrompt(title, description) {
    const context = [
        title ? `Project: ${title}` : "",
        description ? `Description: ${description}` : "",
    ]
        .filter(Boolean)
        .join("\n");

    return `Help a developer draft an honest AI usage declaration for their Stardance project (a Hack Club program).

${context || "No project info provided."}

Write a concise AI declaration (2-4 sentences, max 300 chars) describing plausible ways AI tools were used during development of this project. Examples: code generation, debugging help, writing documentation, generating UI ideas, writing tests. Use first person ("I used..."). Be specific about the type of AI assistance. Do not invent usage that is clearly unrelated to the project type. English only. No markdown. Only output the declaration text.`;
}

// ─── Description Generation ─────────────────────────────────────────────────

async function handleAIGeneration({ repo, settings, githubToken }) {
    let readmeContent = "";
    try {
        const readmeUrl = `https://raw.githubusercontent.com/${repo.full_name}/refs/heads/${repo.default_branch}/README.md`;
        const readmeResp = await fetch(readmeUrl);
        if (readmeResp.ok) {
            readmeContent = await readmeResp.text();
            readmeContent = readmeContent.substring(0, 3000);
        }
    } catch (_) {}

    const prompt = buildPrompt(
        repo,
        readmeContent,
        settings.promptPreset,
        settings.customPrompt,
    );
    const description = await callProvider(settings, prompt, githubToken);
    return { description, error: null };
}

function buildPrompt(repo, readmeContent, preset, customPrompt) {
    const context = `${repo.full_name} | ${repo.language || "Unknown language"} | ${repo.stars || 0} stars
${repo.description || "No description"}
${readmeContent ? `\nREADME excerpt:\n${readmeContent}` : ""}`;

    const rules = {
        detailed: `Write a thorough description of this GitHub project for a developer portfolio.\n\n${context}\n\nRules: 4-6 sentences, ~400-600 chars. Cover what the project does, the problem it solves, key technologies used, and notable features. Stay strictly factual based on the info above — do not invent features. English only. No project name, no markdown. Only output the description.`,

        normal: `Describe this GitHub project for a developer portfolio.\n\n${context}\n\nRules: 2-4 sentences, ~250-450 chars. Explain what THIS project does, the problem it solves, and mention its key technologies. Keep it factual based on the info above. English only. No project name, no markdown. Only output the description.`,

        minimal: `Briefly describe this GitHub project.\n\n${context}\n\nRules: 1-2 sentences, max 150 chars. What does it do in the simplest terms. English only. No project name, no markdown. Only output the description.`,

        custom: `${customPrompt || "Describe this project."}\n\n${context}\n\nEnglish only. No markdown. Only output the description.`,
    };

    return rules[preset] || rules.normal;
}

async function readApiError(resp, label) {
    const raw = await resp.text().catch(() => "");
    let data = {};
    try {
        data = raw ? JSON.parse(raw) : {};
    } catch (_) {}
    return (
        (typeof data.error === "string" ? data.error : data.error?.message) ||
        data.error_description ||
        data.message ||
        raw.trim() ||
        `${label} request failed (${resp.status}).`
    );
}

function requireApiKey(apiKey, label) {
    if (!apiKey) throw new Error(`${label} API key required.`);
    return apiKey;
}

function extractResponsesText(data) {
    if (typeof data?.output_text === "string" && data.output_text.trim()) {
        return data.output_text.trim();
    }
    const text = (data?.output || [])
        .flatMap((item) => item?.content || [])
        .filter((item) => item?.type === "output_text" || item?.type === "text")
        .map((item) => item?.text || "")
        .join("")
        .trim();
    if (!text) throw new Error("The model returned an empty response.");
    return text;
}

async function readResponsesBody(resp) {
    const contentType = resp.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        return extractResponsesText(await resp.json());
    }

    const body = await resp.text();
    const deltas = [];
    let completed = null;
    for (const line of body.split(/\r?\n/)) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === "[DONE]") continue;
        try {
            const event = JSON.parse(raw);
            if (event.type === "response.output_text.delta" && event.delta) {
                deltas.push(event.delta);
            }
            if (event.type === "response.completed") {
                completed = event.response;
            }
            if (event.type === "error") {
                throw new Error(event.error?.message || "The request failed.");
            }
        } catch (e) {
            if (e instanceof SyntaxError) continue;
            throw e;
        }
    }
    const text = deltas.join("").trim();
    if (text) return text;
    if (completed) return extractResponsesText(completed);
    throw new Error("The model returned an empty response.");
}

async function callChatCompletions(url, headers, model, prompt, label) {
    const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            max_tokens: 500,
            stream: false,
        }),
    });
    if (!resp.ok) throw new Error(await readApiError(resp, label));
    const data = await resp.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
        throw new Error(`${label} returned an empty response.`);
    }
    return text.trim();
}

async function callResponses(url, headers, model, prompt, label, stream = false) {
    const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
            model,
            input: [{ role: "user", content: prompt }],
            max_output_tokens: 500,
            store: false,
            stream,
        }),
    });
    if (!resp.ok) throw new Error(await readApiError(resp, label));
    return readResponsesBody(resp);
}

async function callMessages(url, headers, model, prompt, label) {
    const resp = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "anthropic-version": "2023-06-01",
            ...headers,
        },
        body: JSON.stringify({
            model,
            max_tokens: 500,
            messages: [{ role: "user", content: prompt }],
        }),
    });
    if (!resp.ok) throw new Error(await readApiError(resp, label));
    const data = await resp.json();
    const text = (data?.content || [])
        .filter((item) => item?.type === "text")
        .map((item) => item.text || "")
        .join("")
        .trim();
    if (!text) throw new Error(`${label} returned an empty response.`);
    return text;
}

async function callGemini(url, apiKey, model, prompt, label) {
    const resp = await fetch(`${url}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
            "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 500 },
        }),
    });
    if (!resp.ok) throw new Error(await readApiError(resp, label));
    const data = await resp.json();
    const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((part) => part?.text || "")
        .join("")
        .trim();
    if (!text) throw new Error(`${label} returned an empty response.`);
    return text;
}

function getOpenCodePlan(settings) {
    return settings.provider === "opencode-go" || settings.openCodePlan === "go"
        ? "go"
        : "zen";
}

function getOpenCodeRoute(settings, model) {
    const go = getOpenCodePlan(settings) === "go";
    if (!go && /^gemini-/i.test(model)) return "gemini";
    if (/^gpt-/i.test(model) || (!go && /^grok/i.test(model))) {
        return "responses";
    }
    if (/^(claude-|qwen)/i.test(model) || (go && /^minimax/i.test(model))) {
        return "messages";
    }
    return "chat";
}

async function callOpenCode(settings, prompt) {
    const go = getOpenCodePlan(settings) === "go";
    const label = go ? "OpenCode Go" : "OpenCode Zen";
    const apiKey = requireApiKey(settings.apiKey, label);
    const model = settings.model || (go ? "deepseek-v4-flash" : "mimo-v2.5-free");
    const baseUrl = `https://opencode.ai/zen${go ? "/go" : ""}/v1`;
    const bearerHeaders = { Authorization: `Bearer ${apiKey}` };
    const route = getOpenCodeRoute(settings, model);

    if (route === "gemini") {
        return callGemini(baseUrl, apiKey, model, prompt, label);
    }
    if (route === "messages") {
        return callMessages(
            `${baseUrl}/messages`,
            { ...bearerHeaders, "x-api-key": apiKey },
            model,
            prompt,
            label,
        );
    }
    if (route === "responses") {
        return callResponses(
            `${baseUrl}/responses`,
            bearerHeaders,
            model,
            prompt,
            label,
        );
    }
    return callChatCompletions(
        `${baseUrl}/chat/completions`,
        bearerHeaders,
        model,
        prompt,
        label,
    );
}

function normalizeOllamaBaseUrl(value) {
    const fallback = "http://localhost:11434";
    const candidate = String(value || fallback).trim() || fallback;
    let parsed;
    try {
        parsed = new URL(candidate);
    } catch (_) {
        throw new Error("Enter a valid Ollama server URL, such as http://localhost:11434.");
    }
    if (!/^https?:$/.test(parsed.protocol)) {
        throw new Error("Ollama server URL must use http:// or https://.");
    }
    parsed.search = "";
    parsed.hash = "";
    parsed.pathname = parsed.pathname
        .replace(/\/(?:api\/(?:chat|tags|generate|version)|v1\/chat\/completions)\/?$/i, "")
        .replace(/\/(?:api|v1)\/?$/i, "")
        .replace(/\/+$/, "");
    return parsed.toString().replace(/\/+$/, "");
}

async function fetchOllamaModels(ollamaUrl) {
    const baseUrl = normalizeOllamaBaseUrl(ollamaUrl);
    let resp;
    try {
        resp = await fetch(`${baseUrl}/api/tags`);
    } catch (_) {
        throw new Error(`Cannot reach Ollama at ${baseUrl}. Make sure Ollama is running.`);
    }
    if (resp.status === 403 || resp.status === 405) {
        throw new Error(`Ollama CORS error (${resp.status}). Run: OLLAMA_ORIGINS=chrome-extension://* ollama serve`);
    }
    if (resp.status === 404) {
        throw new Error(`Ollama API was not found at ${baseUrl}/api/tags. Enter the server root URL, for example http://localhost:11434.`);
    }
    if (!resp.ok) throw new Error(await readApiError(resp, "Ollama"));
    const data = await resp.json();
    const models = (data.models || [])
        .filter(
            (item) =>
                (item?.name || item?.model) &&
                !/embed/i.test(item.name || item.model) &&
                (!Array.isArray(item.capabilities) ||
                    item.capabilities.includes("completion")),
        )
        .map((item) => ({
            id: item.name || item.model,
            name: item.name || item.model,
            free: true,
            size: item.size,
        }));
    return { baseUrl, models: sortModels(models) };
}

function getCodexHeaders(auth) {
    return {
        Authorization: `Bearer ${auth.accessToken}`,
        ...(auth.accountId
            ? { "ChatGPT-Account-ID": auth.accountId }
            : {}),
        originator: "stardance-github-importer",
        version: OPENAI_CODEX_CLIENT_VERSION,
    };
}

async function callOpenAICodex(model, prompt, retry = true) {
    const auth = await getValidOpenAIAuth();
    if (!auth) throw new Error("Sign in with ChatGPT before using OpenAI.");
    const resp = await fetch(`${OPENAI_CODEX_API_BASE}/responses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getCodexHeaders(auth) },
        body: JSON.stringify({
            model: model || "gpt-5.6-terra",
            instructions:
                "Write concise, factual portfolio copy. Return only the requested text.",
            input: [
                {
                    type: "message",
                    role: "user",
                    content: [{ type: "input_text", text: prompt }],
                },
            ],
            tools: [],
            tool_choice: "auto",
            parallel_tool_calls: false,
            reasoning: null,
            store: false,
            stream: true,
            include: [],
        }),
    });
    if (resp.status === 401 && retry) {
        await refreshOpenAIAuth(auth);
        return callOpenAICodex(model, prompt, false);
    }
    if (!resp.ok) throw new Error(await readApiError(resp, "OpenAI Codex"));
    return readResponsesBody(resp);
}

async function callProvider(settings, prompt) {
    const { provider, apiKey, model, ollamaUrl, openaiAuthMode } = settings;
    switch (provider) {
        case "ollama": {
            const { baseUrl, models } = await fetchOllamaModels(ollamaUrl);
            if (!models.length) {
                throw new Error("No chat-capable Ollama models are installed. Install one with: ollama pull qwen3:4b");
            }
            const selectedModel = model
                ? models.find((item) => item.id === model)
                : models[0];
            if (!selectedModel) {
                throw new Error(
                    `Ollama model "${model}" is not installed. Refresh the catalog and choose an installed model.`,
                );
            }
            let resp;
            try {
                resp = await fetch(`${baseUrl}/api/chat`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        model: selectedModel.id,
                        messages: [{ role: "user", content: prompt }],
                        stream: false,
                        think: false,
                    }),
                });
            } catch (_) {
                throw new Error(`Cannot reach Ollama at ${baseUrl}. Make sure Ollama is running.`);
            }
            if (resp.status === 403 || resp.status === 405) {
                throw new Error(`Ollama CORS error (${resp.status}). Run: OLLAMA_ORIGINS=chrome-extension://* ollama serve`);
            }
            if (!resp.ok) throw new Error(await readApiError(resp, "Ollama"));
            const data = await resp.json();
            const text = data?.message?.content;
            if (typeof text !== "string" || !text.trim()) {
                throw new Error("Ollama returned an empty response.");
            }
            return text.trim();
        }
        case "openai":
            if (openaiAuthMode !== "apiKey") return callOpenAICodex(model, prompt);
            return callResponses(
                "https://api.openai.com/v1/responses",
                { Authorization: `Bearer ${requireApiKey(apiKey, "OpenAI")}` },
                model || "gpt-5-mini",
                prompt,
                "OpenAI",
            );
        case "anthropic":
            return callMessages(
                "https://api.anthropic.com/v1/messages",
                {
                    "x-api-key": requireApiKey(apiKey, "Anthropic"),
                    "anthropic-dangerous-direct-browser-access": "true",
                },
                model || "claude-haiku-4-5-20251001",
                prompt,
                "Anthropic",
            );
        case "openrouter":
            return callChatCompletions(
                "https://openrouter.ai/api/v1/chat/completions",
                {
                    Authorization: `Bearer ${requireApiKey(apiKey, "OpenRouter")}`,
                    "HTTP-Referer": "https://stardance.hackclub.com",
                    "X-Title": "Stardance GitHub Importer",
                },
                model || "openrouter/free",
                prompt,
                "OpenRouter",
            );
        case "hackclub":
            return callChatCompletions(
                "https://ai.hackclub.com/proxy/v1/chat/completions",
                { Authorization: `Bearer ${requireApiKey(apiKey, "Hack Club AI")}` },
                model || "qwen/qwen3-32b",
                prompt,
                "Hack Club AI",
            );
        case "opencode":
        case "opencode-go":
            return callOpenCode(settings, prompt);
        default:
            throw new Error(`Unknown AI provider: ${provider}`);
    }
}

// ─── Dynamic model fetching ──────────────────────────────────────────────────

function isTextModel(model) {
    if (!model?.id || /embed|image|audio|tts|whisper|moderation/i.test(model.id)) {
        return false;
    }
    const outputs = model.architecture?.output_modalities;
    return !Array.isArray(outputs) || outputs.includes("text");
}

function humanizeModelId(id) {
    return String(id)
        .split("/")
        .pop()
        .split("-")
        .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join(" ");
}

function sortModels(models) {
    const unique = new Map();
    for (const model of models) {
        const id = String(model?.id || "").trim();
        if (!id) continue;
        const existing = unique.get(id);
        if (!existing) {
            unique.set(id, { ...model, id });
            continue;
        }
        unique.set(id, {
            ...existing,
            ...model,
            id,
            name:
                existing.name && existing.name !== existing.id
                    ? existing.name
                    : model.name || existing.name || id,
            free: Boolean(existing.free || model.free),
            context: Math.max(existing.context || 0, model.context || 0) || undefined,
        });
    }
    return [...unique.values()].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}

async function fetchCatalog(url, headers, label) {
    const resp = await fetch(url, { headers });
    if (!resp.ok) throw new Error(await readApiError(resp, label));
    const data = await resp.json();
    return Array.isArray(data) ? data : data.data || data.models || [];
}

async function fetchCodexModels(retry = true) {
    const auth = await getValidOpenAIAuth();
    if (!auth) throw new Error("Sign in with ChatGPT to load Codex models.");
    const resp = await fetch(
        `${OPENAI_CODEX_API_BASE}/models?client_version=${encodeURIComponent(OPENAI_CODEX_CLIENT_VERSION)}`,
        { headers: getCodexHeaders(auth) },
    );
    if (resp.status === 401 && retry) {
        await refreshOpenAIAuth(auth);
        return fetchCodexModels(false);
    }
    if (!resp.ok) throw new Error(await readApiError(resp, "OpenAI Codex"));
    const data = await resp.json();
    return sortModels(
        (data.models || data.data || [])
            .filter((item) => item.slug || item.id)
            .filter((item) => item.visibility !== "hide")
            .map((item) => ({
                id: item.slug || item.id,
                name: item.display_name || item.name || item.slug || item.id,
                free: false,
            })),
    );
}

async function fetchModels(settings) {
    const { provider, apiKey, ollamaUrl, openaiAuthMode } = settings;
    let models;
    let normalizedUrl;
    switch (provider) {
        case "ollama": {
            ({ baseUrl: normalizedUrl, models } =
                await fetchOllamaModels(ollamaUrl));
            break;
        }
        case "openai":
            if (openaiAuthMode !== "apiKey") return { models: await fetchCodexModels(), error: null };
            models = await fetchCatalog(
                "https://api.openai.com/v1/models",
                { Authorization: `Bearer ${requireApiKey(apiKey, "OpenAI")}` },
                "OpenAI",
            );
            models = models
                .filter((item) => item.id?.startsWith("gpt-") && isTextModel(item))
                .map((item) => ({ id: item.id, name: item.id, free: false }));
            break;
        case "anthropic":
            models = await fetchCatalog(
                "https://api.anthropic.com/v1/models",
                {
                    "x-api-key": requireApiKey(apiKey, "Anthropic"),
                    "anthropic-version": "2023-06-01",
                    "anthropic-dangerous-direct-browser-access": "true",
                },
                "Anthropic",
            );
            models = models
                .filter(isTextModel)
                .map((item) => ({ id: item.id, name: item.display_name || item.id, free: false }));
            break;
        case "openrouter":
            models = await fetchCatalog(
                "https://openrouter.ai/api/v1/models",
                apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
                "OpenRouter",
            );
            models = models.filter(isTextModel).map((item) => ({
                id: item.id,
                name: item.name || item.id,
                free: item.pricing?.prompt === "0" && item.pricing?.completion === "0",
                context: item.context_length,
            }));
            break;
        case "hackclub":
            models = await fetchCatalog(
                "https://ai.hackclub.com/proxy/v1/models",
                {},
                "Hack Club AI",
            );
            models = models.filter(isTextModel).map((item) => ({
                id: item.id,
                name: item.name || item.id,
                free: item.pricing?.prompt === "0" && item.pricing?.completion === "0",
                context: item.context_length,
            }));
            break;
        case "opencode":
        case "opencode-go": {
            const go = getOpenCodePlan(settings) === "go";
            models = await fetchCatalog(
                `https://opencode.ai/zen${go ? "/go" : ""}/v1/models`,
                apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
                go ? "OpenCode Go" : "OpenCode Zen",
            );
            models = models.filter(isTextModel).map((item) => ({
                id: item.id,
                name: item.name || humanizeModelId(item.id),
                free: !go && /(?:^|-)free$/i.test(item.id),
            }));
            break;
        }
        default:
            throw new Error("This provider does not expose a model catalog.");
    }

    models = sortModels(models);
    if (models.length === 0) throw new Error("No compatible text models were found.");
    return { models, error: null, ...(normalizedUrl ? { normalizedUrl } : {}) };
}

// ─── Test Connection ────────────────────────────────────────────────────────

async function testConnection(settings, githubToken) {
    const testPrompt = "Reply with only the word: OK";
    try {
        const result = await callProvider(settings, testPrompt, githubToken);
        return { success: true, message: result.substring(0, 50) };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

// ─── GitHub Issue Creation ──────────────────────────────────────────────────

async function createGitHubIssue(githubToken, issue) {
    if (!githubToken) {
        throw new Error(
            "GitHub token required to create issues. Configure it in the extension settings.",
        );
    }

    const resp = await fetch(
        `https://api.github.com/repos/${issue.repo}/issues`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${githubToken}`,
                Accept: "application/vnd.github+json",
            },
            body: JSON.stringify({
                title: issue.title,
                body: issue.body,
                labels: issue.labels || [],
            }),
        },
    );

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.message || `GitHub API error: ${resp.status}`);
    }

    const data = await resp.json();
    return { success: true, url: data.html_url, number: data.number };
}
