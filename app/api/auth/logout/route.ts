import { NextRequest, NextResponse } from 'next/server';
import {
  clearAllAuthCookies,
  createSupabaseRouteClient,
  getSessionFromRequest,
  writeAuthAuditLog,
} from '@/lib/authSession';

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);

  if (session) {
    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'LOGOUT',
      authMethod: 'SYSTEM',
      request,
    });
  }

  const { supabase, applyCookies } = createSupabaseRouteClient(request);
  try {
    await supabase.auth.signOut();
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
