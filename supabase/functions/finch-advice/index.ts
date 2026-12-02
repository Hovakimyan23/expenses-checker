import { corsHeaders } from "../_shared/cors.ts";

interface AdviceRequest {
  currency?: string;
  daysAhead?: number;
  projected?: { category: string; projected: number; budget: number | null }[];
  projectedTotal?: number;
  projectedIncome?: number;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) {
      return new Response(JSON.stringify({ error: "advice_not_configured" }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let body: AdviceRequest;
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const projected = Array.isArray(body.projected) ? body.projected.slice(0, 12) : [];
    const currency = typeof body.currency === "string" ? body.currency.slice(0, 8) : "";
    const daysAhead = typeof body.daysAhead === "number" ? Math.min(Math.max(body.daysAhead, 1), 60) : 14;

    const dataSummary = {
      currency,
      daysAhead,
      projectedTotal: body.projectedTotal ?? null,
      projectedIncome: body.projectedIncome ?? null,
      categories: projected.map((c) => ({
        category: c.category,
        projected: c.projected,
        budget: c.budget,
      })),
    };

    const systemPrompt =
      "You are a practical budgeting assistant inside the Finch expense tracker app. " +
      "The app has ALREADY computed all numbers (forecasts, budgets, totals) — you must NOT invent, recalculate, or restate different figures. " +
      "Base your answer strictly on the JSON data provided. " +
      "Respond with ONLY a JSON object: {\"summary\": string, \"steps\": string[]} where summary is 1-2 sentences " +
      "and steps contains EXACTLY up to 3 short, concrete, realistic actions phrased as options (not orders). " +
      "Never promise specific savings, never suggest taking loans or deferring payments as solutions. " +
      "Do not mention being an AI or give financial advice beyond spending management options. " +
      "Respond in the same language the category names suggest is likely the user's locale — default to Armenian if unsure.";

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5-20250929",
        max_tokens: 400,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content:
              "Aggregated spending forecast data (no personal identifiers, no transaction descriptions):\n" +
              JSON.stringify(dataSummary),
          },
        ],
      }),
    });

    if (!response.ok) {
      console.error("Anthropic API error:", response.status);
      return new Response(JSON.stringify({ error: "advice_failed" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const data = await response.json();
    const content: { type: string; text?: string }[] = data?.content ?? [];
    const raw = content
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n");

    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end === -1) {
      return new Response(JSON.stringify({ error: "advice_bad_format" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return new Response(JSON.stringify({ error: "advice_bad_format" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const src = parsed as { summary?: unknown; steps?: unknown };
    if (typeof src.summary !== "string" || !Array.isArray(src.steps)) {
      return new Response(JSON.stringify({ error: "advice_bad_format" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        summary: src.summary.slice(0, 500),
        steps: src.steps.filter((s): s is string => typeof s === "string").slice(0, 3),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("finch-advice error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
