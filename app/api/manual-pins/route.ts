import { NextResponse } from "next/server";
import { addManualPin, listManualPinEntries, removeManualPin } from "@/lib/manual-pins";
import { getSteamSession } from "@/lib/session";

export const dynamic = "force-dynamic";

async function ownerOrNull(): Promise<{ steamId: string; storeCc?: string | null } | null> {
  const session = await getSteamSession();
  if (!session?.steamId) return null;
  return { steamId: session.steamId, storeCc: session.storeCc };
}

function unauthorized(): NextResponse {
  return NextResponse.json({ ok: false, error: "signed_out" }, { status: 401 });
}

export async function GET(): Promise<NextResponse> {
  const owner = await ownerOrNull();
  if (!owner) return unauthorized();
  return NextResponse.json({ ok: true, entries: await listManualPinEntries(owner) });
}

export async function POST(request: Request): Promise<NextResponse> {
  const owner = await ownerOrNull();
  if (!owner) return unauthorized();

  const body = (await request.json().catch(() => null)) as { input?: unknown } | null;
  const result = await addManualPin(owner, body?.input);
  return NextResponse.json(
    result.ok ? { ok: true, entry: result.entry } : { ok: false, error: result.error ?? "failed" },
    { status: result.ok ? 200 : 400 }
  );
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const owner = await ownerOrNull();
  if (!owner) return unauthorized();

  const body = (await request.json().catch(() => null)) as { appid?: unknown } | null;
  const ok = await removeManualPin(owner.steamId, body?.appid);
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}