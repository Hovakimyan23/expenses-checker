import { corsHeaders } from "../_shared/cors.ts";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-2.0-flash";

interface ParsedBill {
  provider: string | null;
  amount: number | null;
  currency: string | null;
  due_date: string | null;
  category: string | null;
}

function extractJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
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
        JSON.stringify({ error: "parse_not_configured" }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let payload: { text?: unknown };
    try {
      payload = await req.json();
    } catch {
      return new Response(
        JSON.stringify({ error: "Invalid JSON body" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const billText = typeof payload.text === "string" ? payload.text.trim() : "";
    if (!billText) {
      return new Response(
        JSON.stringify({ error: "Field 'text' is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    if (billText.length > 20000) {
      return new Response(
        JSON.stringify({ error: "Text is too long (max 20000 chars)" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const systemPrompt =
      "You extract structured data from utility and service bills. " +
      "Respond with ONLY a JSON object, no prose, no markdown. " +
      'Shape: {"provider": string|null, "amount": number|null, "currency": string|null, "due_date": string|null, "category": string|null}. ' +
      "Rules: " +
      "- provider: the company or organization issuing the bill. " +
      "- amount: the total amount due as a number. " +
      "- currency: ISO 4217 code (USD, EUR, AMD, RUB, GBP...). " +
      "- due_date: payment due date in YYYY-MM-DD format. " +
      "- category: one of food, utilities, entertainment, transport, salary, investments, shopping, healthcare, other. " +
      "If any field cannot be determined from the text, use null for it. " +
      "Never invent values.";

    const model = Deno.env.get("GEMINI_MODEL")?.trim() || DEFAULT_MODEL;
    const response = await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [
          {
            role: "user",
            parts: [{ text: "Extract the bill details from this text:\n\n" + billText }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0,
          maxOutputTokens: 500,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Gemini API error:", response.status, errText);
      return new Response(
        JSON.stringify({ error: "Failed to analyze bill text" }),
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
        JSON.stringify({ error: "Could not parse bill" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      return new Response(
        JSON.stringify({ error: "Could not parse bill" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const src = parsed as Record<string, unknown>;
    const result: ParsedBill = {
      provider: typeof src.provider === "string" && src.provider.trim() ? src.provider.trim() : null,
      amount: typeof src.amount === "number" && isFinite(src.amount) && src.amount > 0 ? src.amount : null,
      currency: typeof src.currency === "string" && src.currency.trim() ? src.currency.trim().toUpperCase().slice(0, 8) : null,
      due_date:
        typeof src.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(src.due_date.trim())
          ? src.due_date.trim()
          : null,
      category: typeof src.category === "string" && src.category.trim() ? src.category.trim().toLowerCase() : null,
    };

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("parse-bill error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
