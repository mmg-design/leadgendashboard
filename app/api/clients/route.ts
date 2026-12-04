import { NextRequest, NextResponse } from "next/server";
import {
  getAllClients,
  getClient,
  createClient,
  updateClient,
  deleteClient,
  clientExists,
  type ClientConfig,
} from "@/lib/clients";
import { tokenSites, WebflowError } from "@/lib/webflow";
import { getLocation, GhlError } from "@/lib/ghl";
import { getAccountInfo, HubspotError } from "@/lib/hubspot";

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function GET() {
  const clients = await getAllClients();
  return NextResponse.json({ clients: clients.map(withoutSecrets) });
}

// Replace the Clarity, Webflow, GoHighLevel, and HubSpot tokens with yes/no flags before anything reaches the browser.
function withoutSecrets(client: ClientConfig): ClientConfig {
  const integrations = { ...client.integrations };
  if (integrations.clarity) {
    const { apiToken, ...rest } = integrations.clarity;
    integrations.clarity = { ...rest, hasApiToken: !!apiToken };
  }
  if (integrations.webflow) {
    const { apiToken, ...rest } = integrations.webflow;
    integrations.webflow = { ...rest, hasApiToken: !!apiToken };
  }
  if (integrations.gohighlevel) {
    const { apiToken, ...rest } = integrations.gohighlevel;
    integrations.gohighlevel = { ...rest, hasApiToken: !!apiToken };
  }
  if (integrations.hubspot) {
    const { apiToken, ...rest } = integrations.hubspot;
    integrations.hubspot = { ...rest, hasApiToken: !!apiToken };
  }
  return { ...client, integrations };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { name, domain, iconUrl, integrations } = body;

    if (!name || !domain) {
      return NextResponse.json(
        { error: "Name and domain are required" },
        { status: 400 }
      );
    }

    const slug = toSlug(name);

    if (await clientExists(slug)) {
      return NextResponse.json(
        { error: "A client with this name already exists" },
        { status: 409 }
      );
    }

    const clickupListIds = typeof integrations?.clickup?.listIds === "string"
      ? integrations.clickup.listIds.split(/[\s,]+/).map((s: string) => s.trim()).filter(Boolean)
      : Array.isArray(integrations?.clickup?.listIds)
      ? integrations.clickup.listIds
      : [];

    const config: Omit<ClientConfig, "goals" | "actionItemsState" | "displayPrefs"> = {
      name,
      slug,
      domain,
      iconUrl: iconUrl || undefined,
      integrations: {
        googleAnalytics: integrations?.googleAnalytics?.enabled
          ? { enabled: true, propertyId: integrations.googleAnalytics.propertyId || "" }
          : undefined,
        clarity: integrations?.clarity?.enabled
          ? {
              enabled: true,
              projectId: integrations.clarity.projectId || "",
              apiToken: integrations.clarity.apiToken || undefined,
            }
          : undefined,
        seRanking: integrations?.seRanking?.enabled
          ? { enabled: true, projectId: integrations.seRanking.projectId || "" }
          : undefined,
        searchConsole: integrations?.searchConsole?.enabled && integrations.searchConsole.property
          ? { enabled: true, property: String(integrations.searchConsole.property).trim() }
          : undefined,
        clickup:
          (integrations?.clickup?.enabled && clickupListIds.length > 0) || integrations?.clickup?.engagementStartDate
            ? {
                enabled: !!integrations.clickup.enabled && clickupListIds.length > 0,
                listIds: clickupListIds,
                engagementStartDate: integrations.clickup.engagementStartDate || undefined,
              }
            : undefined,
        site: ["github", "webflow", "other"].includes(integrations?.site?.platform) ? { platform: integrations.site.platform } : undefined,
      },
    };

    await createClient(config);

    return NextResponse.json({ client: withoutSecrets({ ...config, goals: [], actionItemsState: { dismissed: [], order: [] }, displayPrefs: { hiddenSources: [], hiddenPages: [] } }) }, { status: 201 });
  } catch (err) {
    console.error("Client creation error:", err);
    return NextResponse.json(
      { error: "Failed to create client" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { slug, name, domain, iconUrl, integrations, goals, actionItemsState, displayPrefs } = body;

    if (!slug) {
      return NextResponse.json({ error: "Missing slug" }, { status: 400 });
    }

    const current = await getClient(slug);
    if (!current) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 });
    }

    // The browser never sees the stored Clarity token, so a settings save
    // without a new one keeps the old one instead of wiping it.
    if (integrations?.clarity) {
      const { hasApiToken: _ignored, ...clarity } = integrations.clarity;
      void _ignored;
      if (!clarity.apiToken && current.integrations.clarity?.apiToken) {
        clarity.apiToken = current.integrations.clarity.apiToken;
      }
      integrations.clarity = clarity;
    }

    // Same for Webflow. A newly pasted token is checked against Webflow, and
    // the site it belongs to is stored with it.
    if (integrations?.webflow) {
      const newToken = typeof integrations.webflow.apiToken === "string" ? integrations.webflow.apiToken.trim() : "";
      if (newToken) {
        try {
          const sites = await tokenSites(newToken);
          if (sites.length === 0) return NextResponse.json({ error: "That Webflow token doesn't have access to any site." }, { status: 400 });
          integrations.webflow = { enabled: true, siteId: sites[0].id, siteName: sites[0].displayName, apiToken: newToken };
        } catch (err) {
          const message = err instanceof WebflowError ? err.message : "Couldn't reach Webflow to check the token.";
          return NextResponse.json({ error: message }, { status: 400 });
        }
      } else if (integrations.webflow.enabled === false) {
        integrations.webflow = { enabled: false, siteId: "" }; // disconnect
      } else {
        integrations.webflow = current.integrations.webflow ?? { enabled: false, siteId: "" };
      }
    }

    // Where the site is built. The GitHub repo itself is connected (and set up)
    // from settings through /api/github/setup, so a settings save keeps it as is.
    if (integrations?.site) {
      const platform = integrations.site.platform;
      if (!["github", "webflow", "other"].includes(platform)) return NextResponse.json({ error: "Pick where the website is built." }, { status: 400 });
      integrations.site = { platform };
    }
    if (integrations) delete integrations.github;

    // Same for GoHighLevel: a newly pasted token is checked against the
    // sub-account, whose name and timezone are stored with it.
    if (integrations?.gohighlevel) {
      const newToken = typeof integrations.gohighlevel.apiToken === "string" ? integrations.gohighlevel.apiToken.trim() : "";
      const locationId = typeof integrations.gohighlevel.locationId === "string" ? integrations.gohighlevel.locationId.trim() : "";
      if (newToken) {
        if (!locationId) return NextResponse.json({ error: "Add the GoHighLevel Location ID along with the token." }, { status: 400 });
        try {
          const location = await getLocation(newToken, locationId);
          integrations.gohighlevel = { enabled: true, locationId, locationName: location.name, timezone: location.timezone || undefined, apiToken: newToken };
        } catch (err) {
          const message = err instanceof GhlError ? err.message : "Couldn't reach GoHighLevel to check the token.";
          return NextResponse.json({ error: message }, { status: 400 });
        }
      } else if (integrations.gohighlevel.enabled === false) {
        integrations.gohighlevel = { enabled: false, locationId: "" }; // disconnect
      } else {
        integrations.gohighlevel = current.integrations.gohighlevel ?? { enabled: false, locationId: "" };
      }
    }

    // Same for HubSpot: a newly pasted token is checked against the account,
    // whose portal ID and timezone are stored with it. No location concept -
    // a Private App token is already scoped to one portal.
    if (integrations?.hubspot) {
      const newToken = typeof integrations.hubspot.apiToken === "string" ? integrations.hubspot.apiToken.trim() : "";
      if (newToken) {
        try {
          const account = await getAccountInfo(newToken);
          integrations.hubspot = { enabled: true, portalId: account.portalId, timezone: account.timezone || undefined, apiToken: newToken };
        } catch (err) {
          const message = err instanceof HubspotError ? err.message : "Couldn't reach HubSpot to check the token.";
          return NextResponse.json({ error: message }, { status: 400 });
        }
      } else if (integrations.hubspot.enabled === false) {
        integrations.hubspot = { enabled: false }; // disconnect
      } else {
        integrations.hubspot = current.integrations.hubspot ?? { enabled: false };
      }
    }

    await updateClient(slug, { name, domain, iconUrl, integrations, goals, actionItemsState, displayPrefs });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Client update error:", err);
    return NextResponse.json({ error: "Failed to update client" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const slug = req.nextUrl.searchParams.get("slug");

    if (!slug) {
      return NextResponse.json({ error: "Missing slug" }, { status: 400 });
    }

    if (!(await clientExists(slug))) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 });
    }

    await deleteClient(slug);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Client delete error:", err);
    return NextResponse.json({ error: "Failed to delete client" }, { status: 500 });
  }
}
