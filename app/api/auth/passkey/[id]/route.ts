import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getSessionFromRequest, writeAuthAuditLog } from '@/lib/authSession';

function bilingualError(en: string, tr: string, status: number) {
  return NextResponse.json(
    {
      error: `${en} / ${tr}`,
      error_en: en,
      error_tr: tr,
    },
    { status }
  );
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return bilingualError(
        'Authentication required.',
        'Oturum doğrulanamadı.',
        401
      );
    }

    const { id } = await context.params;
    const passkeyId = (id || '').trim();
    if (!passkeyId) {
      return bilingualError(
        'Passkey id is required.',
        'Passkey kimliği (id) zorunludur.',
        400
      );
    }

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('user_passkeys')
      .select('id, user_id, credential_id, rp_id')
      .eq('id', passkeyId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return bilingualError(
        'Passkey record not found.',
        'Passkey kaydı bulunamadı.',
        404
      );
    }

    if (existing.user_id !== session.userId) {
      return bilingualError(
        'Forbidden (403): You can only remove your own passkeys.',
        'Yetkisiz işlem (403): Yalnızca kendi Passkey kayıtlarınızı silebilirsiniz.',
        403
      );
    }

    const { error: deleteErr } = await supabaseAdmin
      .from('user_passkeys')
      .delete()
      .eq('id', passkeyId)
      .eq('user_id', session.userId);

    if (deleteErr) {
      return bilingualError(
        `Failed to delete passkey: ${deleteErr.message}`,
        `Passkey silinemedi: ${deleteErr.message}`,
        500
      );
    }

    await writeAuthAuditLog({
      actorUserId: session.userId,
      actorEmail: session.email,
      eventType: 'MFA_RESET',
      authMethod: 'PASSKEY',
      targetRef: String(existing.credential_id),
      request,
      metadata: {
        action: 'PASSKEY_REMOVED_SELF',
        passkey_id: passkeyId,
        rp_id: existing.rp_id,
      },
    });

    return NextResponse.json({
      success: true,
      message_en: 'Passkey removed.',
      message_tr: 'Passkey kaydı kaldırıldı.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
