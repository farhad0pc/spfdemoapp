import { NextRequest, NextResponse } from 'next/server';
import {
  clearAllAuthCookies,
  computeSessionDurationSeconds,
  createSupabaseRouteClient,
  getSessionFromRequest,
  getSessionIdFromRequest,
  getSessionStartedAtFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';

export async function POST(request: NextRequest) {
  // Capture session identity & start timestamp BEFORE revoking cookies/session
  const sessionId = getSessionIdFromRequest(request);
  const startedAtSec = getSessionStartedAtFromRequest(request);
  const session = await getSessionFromRequest(request);

  if (session) {
    const effectiveStartSec = startedAtSec ?? session.sessionStartedAt;
    const loginAt =
      effectiveStartSec > 0 ? new Date(effectiveStartSec * 1000) : null;
    const logoutAt = new Date();
    const durationSec = loginAt
      ? computeSessionDurationSeconds(loginAt, logoutAt)
      : null;

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'LOGOUT',
      authMethod: 'SYSTEM',
      request,
      sessionId,
      loginAt,
      logoutAt,
      sessionDurationSeconds: durationSec,
    });
  }

  const { supabase, applyCookies } = createSupabaseRouteClient(request);
  try {
    // Strictly local scope so signing out on one device never revokes sessions on other devices
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // Always purge cookies even if upstream session was already invalidated
  }

  const response = NextResponse.json({
    success: true,
    message: 'Session terminated.',
  });

  applyCookies(response);
  clearAllAuthCookies(request, response);
  return response;
}
