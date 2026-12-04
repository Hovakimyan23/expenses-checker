import { corsHeaders } from "../_shared/cors.ts";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-2.0-flash";
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;

// Simple per-user in-memory rate limiting (per instance, best effort).
const rateLimits = new Map<string, { count: number; resetAt: number }>();

interface AdvicePayload {
  currency: string;
  daysUntilIncome: number;
  availableAmount: number | null;
  duePaymentsTotal: number;
  reserveAmount: number;
  dailyLimit: number | null;
  projectedTotal: number;
  projectedByCategory: { category: string; projected: number }[];
  budgets: { category: string; limit: number; projected: number }[];
  confidence: "low" | "medium" | "high";
  transactionsUsed: number;
  weeksUsed: number;
  language: string;
}

interface AdviceResult {
  summary: string;
  riskLevel: "low" | "medium" | "high" | "insufficient_data";
  observations: string[];
  suggestions: string[];
  limitations: string;
}

const LANG_NAMES: Record<string, string> = {
  en: "English",
  ru: "Russian",
  hy: "Armenian",
};

function extractJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

function validateAdvice(src: unknown): AdviceResult | null {
  if (typeof src !== "object" || src === null) return null;
  const s = src as Record<string, unknown>;

  const summary = typeof s.summary === "string" ? s.summary.trim().slice(0, 2000) : "";
  if (!summary) return null;

  const riskLevel =
    s.riskLevel === "low" || s.riskLevel === "medium" || s.riskLevel === "high" || s.riskLevel === "insufficient_data"
      ? s.riskLevel
      : null;
  if (!riskLevel) return null;

  const strList = (v: unknown): string[] | null => {
    if (!Array.isArray(v)) return null;
    const items = v
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 500));
    return items.length >= 0 && items.length <= 3 ? items : null;
  };

  const observations = strList(s.observations);
  const suggestions = strList(s.suggestions);
  if (observations === null || suggestions === null) return null;

  const limitations = typeof s.limitations === "string" ? s.limitations.trim().slice(0, 2000) : "";
  if (!limitations) return null;

  return { summary, riskLevel, observations, suggestions, limitations };
}

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimits.get(userId);
  if (!entry || entry.resetAt <= now) {
    rateLimits.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_LIMIT_MAX;
}

// The platform already verifies the JWT; this only decodes the `sub` claim
// so rate limiting can be scoped per user.
function userIdFromAuthHeader(authHeader: string): string {
  const token = authHeader.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length < 2) return "unknown";
  try {
    const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as { sub?: unknown };
    return typeof claims.sub === "string" && claims.sub ? claims.sub : "unknown";
  } catch {
    return "unknown";
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return new Response(
        JSON.stringify({ error: "Method not allowed" }),
        { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Require an authenticated Supabase user (JWT verified by platform, but
    // double-check the user id claim exists).
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Missing authorization" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "advice_not_configured" }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const userId = userIdFromAuthHeader(authHeader);
    if (!checkRateLimit(userId)) {
      return new Response(
        JSON.stringify({ error: "rate_limited" }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let payload: AdvicePayload;
    try {
      payload = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid JSON body" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const num = (v: unknown): number | null =>
      typeof v === "number" && isFinite(v) && v >= 0 ? v : null;

    const daysUntilIncome = num(payload.daysUntilIncome);
    if (daysUntilIncome === null || daysUntilIncome > 400) {
      return new Response(
        JSON.stringify({ error: "Field 'daysUntilIncome' must be a number 0-400" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const projectedByCategory = Array.isArray(payload.projectedByCategory)
      ? payload.projectedByCategory
          .filter(
            (c: unknown): c is { category: string; projected: number } =>
              typeof (c as { category?: unknown })?.category === "string" &&
              typeof (c as { projected?: unknown })?.projected === "number" &&
              isFinite((c as { projected: number }).projected) &&
              (c as { projected: number }).projected >= 0,
          )
          .slice(0, 20)
          .map((c) => ({ category: String(c.category).slice(0, 40), projected: c.projected }))
      : [];
    const budgets = Array.isArray(payload.budgets)
      ? payload.budgets
          .filter(
            (b: unknown): b is { category: string; limit: number; projected: number } =>
              typeof (b as { category?: unknown })?.category === "string" &&
              typeof (b as { limit?: unknown })?.limit === "number" &&
              isFinite((b as { limit: number }).limit) &&
              (b as { limit: number }).limit >= 0,
          )
          .slice(0, 20)
          .map((b) => ({
            category: String(b.category).slice(0, 40),
            limit: b.limit,
            projected: typeof b.projected === "number" && isFinite(b.projected) && b.projected >= 0 ? b.projected : 0,
          }))
      : [];

    const clean: AdvicePayload = {
      currency: typeof payload.currency === "string" ? payload.currency.toUpperCase().slice(0, 8) : "USD",
      daysUntilIncome,
      availableAmount: num(payload.availableAmount),
      duePaymentsTotal: num(payload.duePaymentsTotal) ?? 0,
      reserveAmount: num(payload.reserveAmount) ?? 0,
      dailyLimit: num(payload.dailyLimit),
      projectedTotal: num(payload.projectedTotal) ?? 0,
      projectedByCategory,
      budgets,
      confidence:
        payload.confidence === "high" || payload.confidence === "medium" || payload.confidence === "low"
          ? payload.confidence
          : "low",
      transactionsUsed: num(payload.transactionsUsed) ?? 0,
      weeksUsed: num(payload.weeksUsed) ?? 0,
      language: ["en", "ru", "hy"].includes(payload.language) ? payload.language : "en",
    };

    const langName = LANG_NAMES[clean.language] ?? "English";
    const systemPrompt =
      "You are a calm personal-budgeting explainer inside an expense tracking app. " +
      "You explain numbers that the app already computed. You never perform or change financial calculations. " +
      "You are not a licensed financial advisor; your output is general information, not professional advice. " +
      "Style: short, calm, non-accusatory sentences. Never promise specific savings, never suggest taking a loan, " +
      "investing, or deferring payments as a trusted solution. If the data confidence is low or the data is thin, " +
      'say so and use riskLevel "insufficient_data" when the numbers cannot support any suggestion. ' +
      `Write ALL text fields in ${langName}. ` +
      "Respond with ONLY a JSON object, no prose, no markdown. " +
      'Shape: {"summary": string, "riskLevel": "low"|"medium"|"high"|"insufficient_data", ' +
      '"observations": string[<=3], "suggestions": string[<=3], "limitations": string}. ' +
      "Rules: " +
      "- summary: 1-3 sentences explaining what the forecast and plan show, mentioning the daily limit when present. " +
      "- observations: up to 3 short factual observations, e.g. which categories are closest to their budget. " +
      "- suggestions: up to 3 practical, immediately actionable options the user could consider. " +
      "- limitations: 1-2 sentences on data or forecast limitations (sample size, confidence).";

    const userContent =
      "Explain this situation to the user. Aggregated data only:\n" +
      JSON.stringify(clean);

    const model = Deno.env.get("GEMINI_MODEL")?.trim() || DEFAULT_MODEL;
    const response = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.4,
          maxOutputTokens: 800,
        },
      }),
    });

    if (!response.ok) {
      console.error("Gemini API error:", response.status);
      return new Response(
        JSON.stringify({ error: "AI service error" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const data = await response.json();
    const parts: { text?: unknown }[] = data?.candidates?.[0]?.content?.parts ?? [];
    const raw = parts
      .filter((p) => typeof p.text === "string")
      .map((p) => p.text as string)
      .join("\n");

    const jsonStr = extractJson(raw);
    if (!jsonStr) {
      return new Response(
        JSON.stringify({ error: "Invalid AI response" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid AI response" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const advice = validateAdvice(parsed);
    if (!advice) {
      return new Response(
        JSON.stringify({ error: "Invalid AI response" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify(advice), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("finch-advice error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
