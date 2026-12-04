import { NextRequest, NextResponse } from "next/server";
import { getClient } from "@/lib/clients";
import { hubspotAuth, listForms, HubspotError } from "@/lib/hubspot";

// The client's HubSpot forms, for the lead-event wizard's form picker.
export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("client");
  if (!slug) return NextResponse.json({ error: "Missing client param" }, { status: 400 });
  const config = await getClient(slug);
  if (!config) return NextResponse.json({ error: "Client not found" }, { status: 404 });

  const auth = hubspotAuth(config);
  if (!auth) return NextResponse.json({ connected: false, forms: [] });
  try {
    return NextResponse.json({ connected: true, forms: await listForms(auth.token) });
  } catch (err) {
    const message = err instanceof HubspotError ? err.message : "Couldn't reach HubSpot.";
    return NextResponse.json({ connected: true, forms: [], error: message }, { status: 502 });
  }
}
