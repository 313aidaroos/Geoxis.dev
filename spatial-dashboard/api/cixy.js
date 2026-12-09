// Change note (Claude, Sep 2026): Rate limited. See docs/LAUNCH_NOTES.md.
// 2026-12-09: text calls try free providers before Anthropic. See lib/ai/cixy-llm.js.
import { cixyRequest, cixyPromptPair } from "../lib/core.js";
import { cixyUnavailableReply } from "../lib/apixis-cixy.js";
import { CixyLlmError, cixyComplete, cixyLlmConfigured, cixyTextIsSensitive } from "../lib/ai/cixy-llm.js";
import { authContext, listTenantAssets, sendJson } from "../lib/supabaseServer.js";
import { snapshot } from "../lib/fleetEngine.js";
import { clientIp, rateLimited } from "../lib/rateLimit.js";

/** Covers Cloudflare 15s + Gemini 15s + OpenRouter 6s + Groq 6s + Anthropic 12s. */
export const maxDuration = 60;

export const config = {
  maxDuration: 60,
};

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "method_not_allowed" });
  if (!cixyLlmConfigured()) {
    return sendJson(res, 503, { error: "cixy_unavailable", message: "Cixy is not connected yet on the server." });
  }

  try {
    const body = await readBody(req);
    let ctx = null;
    let assets = [];
    const signedIn = Boolean(req.headers.authorization || req.headers.Authorization);
    // Public demo chat is capped harder than signed-in tenants.
    if (rateLimited(`cixy:${clientIp(req)}`, signedIn ? 60 : 15, 10 * 60 * 1000)) {
      return sendJson(res, 429, { error: "rate_limited", message: "Too many messages. Please wait a few minutes." });
    }
    if (signedIn) {
      ctx = await authContext(req);
      if (!ctx) return sendJson(res, 401, { error: "unauthorized" });
      assets = await listTenantAssets(ctx.tenant.id);
    } else {
      const live = await snapshot();
      assets = live.assets;
    }
    const context = { tenant: ctx?.tenant?.slug || "public-demo", assets };
    // Any configured provider is enough. cixyRequest still checks the message shape.
    const reqSpec = cixyRequest({ apiKey: "configured", messages: body.messages, context });
    if (reqSpec.status !== 200) return sendJson(res, reqSpec.status, { error: reqSpec.error });

    const prompts = cixyPromptPair(context);
    const sensitive = cixyTextIsSensitive(prompts.system, reqSpec.body.messages);
    const result = await cixyComplete({
      system: prompts.system,
      systemFree: prompts.systemFree,
      messages: reqSpec.body.messages,
      maxTokens: reqSpec.body.max_tokens,
      sensitive,
    });
    return sendJson(res, 200, { text: result.text, provider: result.provider }, { "Cache-Control": "no-store" });
  } catch (err) {
    if (err instanceof CixyLlmError || err?.name === "CixyLlmError") {
      const fallback = cixyUnavailableReply(err.status === 429 ? 429 : 503);
      return sendJson(res, fallback.status, { error: "cixy_unavailable", message: fallback.reply, reply: fallback.reply });
    }
    return sendJson(res, err.status || 500, { error: "cixy_failed", message: String(err?.message || err) });
  }
}
