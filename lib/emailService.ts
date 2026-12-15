import nodemailer from 'nodemailer';
import { generateApprovalToken } from './tokenService';
import { RoleTier, DepartmentCode } from '@/types/requisition';
import { ROLE_METADATA } from './rbac';

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD,
  },
});

export interface RequisitionNotificationParams {
  ticketId: string;
  materialName: string;
  block: string;
  quantity: number;
  totalEur: number;
  overrunPct: number;
  approverEmail: string;
  approverName?: string;
}

export async function sendApprovalEmail(params: RequisitionNotificationParams) {
  const {
    ticketId,
    materialName,
    block,
    quantity,
    totalEur,
    overrunPct,
    approverEmail,
    approverName = 'Farhad Mokhtari',
  } = params;

  // Prioritize verified production domain, fallback to APP_BASE_URL or Vercel system headers
  let baseUrl = 'https://spfdemoapp.vercel.app';
  if (process.env.APP_BASE_URL && !process.env.APP_BASE_URL.includes('supabase.co')) {
    baseUrl = process.env.APP_BASE_URL.replace(/\/+$/, '');
  } else if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    baseUrl = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }

  const approveToken = generateApprovalToken({
    requisition_id: ticketId,
    approver_email: approverEmail,
    action: 'APPROVE',
  });

  const rejectToken = generateApprovalToken({
    requisition_id: ticketId,
    approver_email: approverEmail,
    action: 'REJECT',
  });

  const approveUrl = `${baseUrl}/api/approve?token=${approveToken}`;
  const rejectUrl = `${baseUrl}/api/approve?token=${rejectToken}`;

  const isOverrun = overrunPct > 5.0;
  const overrunBadgeColor = isOverrun ? '#e11d48' : '#10b981';

  const htmlContent = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Satınalma Talep Onayı - Caesar Governance</title>
</head>
<body style="margin: 0; padding: 0; background-color: #05080f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f8fafc;">
  <div style="width: 100%; max-width: 600px; margin: 30px auto; background-color: #090d16; border: 1px solid #f59e0b; border-radius: 18px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.8);">
    
    <div style="background: linear-gradient(135deg, rgba(245, 158, 11, 0.25) 0%, rgba(9, 13, 22, 0.95) 100%); padding: 28px 24px; text-align: center; border-bottom: 1px solid rgba(245, 158, 11, 0.3);">
      <div style="display: inline-block; background-color: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); padding: 4px 12px; border-radius: 9999px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; color: #f59e0b; margin-bottom: 10px;">
        AFIK GROUP &bull; CAESAR RESORT &amp; SPA
      </div>
      <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #ffffff; letter-spacing: 0.05em; text-transform: uppercase;">
        SATINALMA ONAY TALEBİ
      </h1>
      <div style="font-size: 12px; font-weight: 700; color: #94a3b8; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.05em;">
        EXECUTIVE PURCHASE REQUISITION AUTHORIZATION
      </div>
    </div>

    <div style="padding: 28px 24px;">
      <p style="margin-top: 0; font-size: 14px; color: #cbd5e1; line-height: 1.6;">
        Sayın <strong>${approverName}</strong>,<br>
        Şantiye operasyonları kapsamında onayınızı bekleyen yeni bir satınalma talebi alt-deftere kaydedilmiştir:
      </p>

      <table style="width: 100%; border-collapse: separate; border-spacing: 0; margin: 20px 0; font-size: 13px; background-color: #0d1322; border: 1px solid rgba(255,255,255,0.08); border-radius: 12px;">
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); color: #94a3b8;">Talep Kodu / Ticket ID</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); font-weight: 700; color: #ffffff; text-align: right; font-family: monospace;">${ticketId}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); color: #94a3b8;">Şantiye / Blok</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); font-weight: 700; color: #f59e0b; text-align: right; text-transform: uppercase;">${block}</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); color: #94a3b8;">Malzeme Kalemi</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); font-weight: 600; color: #ffffff; text-align: right;">${materialName} (${quantity} adet)</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); color: #94a3b8;">Bütçe Sapması / Variance</td>
          <td style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.06); font-weight: 800; color: ${overrunBadgeColor}; text-align: right;">+${overrunPct.toFixed(1)}%</td>
        </tr>
        <tr>
          <td style="padding: 12px 16px; color: #94a3b8;">Toplam Taahhüt / Total EUR</td>
          <td style="padding: 12px 16px; font-weight: 900; color: #10b981; font-size: 16px; text-align: right;">€${totalEur.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
        </tr>
      </table>

      <div style="margin: 32px 0 20px 0; text-align: center;">
        <table style="margin: 0 auto; border-collapse: separate; border-spacing: 12px 0;">
          <tr>
            <td>
              <a href="${approveUrl}" style="display: inline-block; background-color: #10b981; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; padding: 14px 24px; border-radius: 10px; box-shadow: 0 4px 12px rgba(16, 185, 129, 0.35);">
                ✓ TALEBİ ONAYLA (APPROVE)
              </a>
            </td>
            <td>
              <a href="${rejectUrl}" style="display: inline-block; background-color: #e11d48; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; padding: 14px 24px; border-radius: 10px; box-shadow: 0 4px 12px rgba(225, 29, 72, 0.35);">
                ✕ REDDET (REJECT)
              </a>
            </td>
          </tr>
        </table>
      </div>

      <p style="text-align: center; font-size: 11px; color: #64748b; margin-top: 16px;">
        Güvenlik: Bu bağlantılar HMAC-SHA256 ile imzalanmıştır ve 72 saat geçerlidir.<br>
        Giriş yapmadan tek tıkla onaylama/reddetme imkanı sunar.
      </p>
    </div>

    <div style="background-color: #05080f; padding: 14px 24px; border-top: 1px solid rgba(255, 255, 255, 0.08); text-align: center; font-size: 11px; color: #475569;">
      Caesar Resort &amp; Spa Sub-Ledger System &bull; Automated Governance Dispatcher
    </div>
  </div>
</body>
</html>`;

  return await transporter.sendMail({
    from: `"Caesar Governance Dispatcher" <${process.env.GMAIL_USER}>`,
    to: approverEmail,
    subject: `[ONAY TALEBİ] ${ticketId} — €${totalEur.toLocaleString('en-US')} (${materialName})`,
    html: htmlContent,
  });
}

const CAESAR_HUB_EMBLEM_URL =
  'https://res.cloudinary.com/iczztnnz/image/upload/v1796022626/caesar_hub_B_no_BG.png';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface UserInvitationNotificationParams {
  recipientEmail: string;
  recipientName: string;
  targetRole: RoleTier;
  targetDepartment: DepartmentCode;
  roleTitle?: string | null;
  targetTier?: number;
  inviterName: string;
  inviterRole: RoleTier;
  inviteUrl: string;
  expiresAt: string;
}

export async function sendUserInvitationEmail(
  params: UserInvitationNotificationParams
) {
  const {
    recipientEmail,
    recipientName,
    targetRole,
    targetDepartment,
    roleTitle,
    targetTier,
    inviterName,
    inviteUrl,
    expiresAt,
  } = params;

  const roleMeta = ROLE_METADATA[targetRole];
  const cleanCustomTitle = roleTitle?.trim() || '';
  const roleTitleTr = cleanCustomTitle || (roleMeta ? roleMeta.titleTr : targetRole);
  const roleTitleEn = cleanCustomTitle || (roleMeta ? roleMeta.titleEn : targetRole);
  const roleTierNum = targetTier ?? roleMeta?.tier ?? 4;

  const expiryDateObj = new Date(expiresAt);
  const expiryDateTr = expiryDateObj.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const expiryDateEn = expiryDateObj.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const safeRecipientName = escapeHtml(recipientName);
  const safeInviterName = escapeHtml(inviterName);
  const safeRoleTr = escapeHtml(roleTitleTr);
  const safeRoleEn = escapeHtml(roleTitleEn);
  const safeDepartment = escapeHtml(targetDepartment);
  const safeInviteUrl = escapeHtml(inviteUrl);

  const mfaNoticeTr =
    roleTierNum <= 1
      ? 'MFA Güvenlik Politikası: Kademe 0–1 (Tier 0–1) yetkili hesaplar için ilk oturum açılışında Passkey (WebAuthn) veya Doğrulayıcı Uygulama (TOTP) kurulumu zorunludur.'
      : 'MFA Güvenlik Politikası: Aktivasyon sonrası Profilim panelinden Passkey (WebAuthn) veya TOTP iki adımlı doğrulama ekleyerek hesabınızı güçlendirebilirsiniz.';
  const mfaNoticeEn =
    roleTierNum <= 1
      ? 'MFA Security Policy: Tier 0–1 executive accounts require mandatory Passkey (WebAuthn) or Authenticator App (TOTP) enrollment upon first sign-in.'
      : 'MFA Security Policy: After activation, you may strengthen account security anytime with Passkey (WebAuthn) or TOTP two-factor authentication in My Profile.';

  const htmlContent = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Caesar Central Hub v3.0.0 — Kurumsal Davet / Corporate Invitation</title>
</head>
<body style="margin: 0; padding: 0; background-color: #060913; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f8fafc;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #060913; padding: 32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 620px; background-color: #0B1120; border: 1px solid #1e293b; border-radius: 16px; overflow: hidden; box-shadow: 0 24px 48px rgba(0, 0, 0, 0.75);">
          <!-- Header -->
          <tr>
            <td style="padding: 28px 28px 24px 28px; background: linear-gradient(135deg, rgba(37, 99, 235, 0.16) 0%, #0B1120 65%, rgba(168, 85, 247, 0.14) 100%); border-bottom: 1px solid #1e293b; text-align: center;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 0 auto 14px auto;">
                <tr>
                  <td align="center" style="width: 60px; height: 60px; background-color: #060913; border: 1px solid rgba(245, 158, 11, 0.45); border-radius: 14px; padding: 8px;">
                    <img src="${CAESAR_HUB_EMBLEM_URL}" alt="Caesar Central Hub" width="44" height="44" style="display: block; width: 44px; height: 44px; object-fit: contain;" />
                  </td>
                </tr>
              </table>

              <div style="margin-bottom: 12px;">
                <span style="display: inline-block; background-color: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.45); color: #fbbf24; padding: 3px 10px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; margin-right: 6px;">
                  v3.0.0
                </span>
                <span style="display: inline-block; background-color: rgba(168, 85, 247, 0.16); border: 1px solid rgba(168, 85, 247, 0.45); color: #c084fc; padding: 3px 10px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;">
                  TIER ${roleTierNum}
                </span>
              </div>

              <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px;">
                CAESAR CENTRAL HUB &bull; INTERNAL OPERATIONS PORTAL
              </div>
              <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #ffffff; letter-spacing: 0.04em; text-transform: uppercase;">
                KURUMSAL DAVET &amp; ERİŞİM AKTİVASYONU
              </h1>
              <div style="margin-top: 4px; font-size: 12px; font-weight: 700; color: #93c5fd; letter-spacing: 0.06em; text-transform: uppercase;">
                CORPORATE INVITATION &amp; ACCESS ACTIVATION
              </div>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding: 28px;">
              <p style="margin: 0 0 10px 0; font-size: 14px; line-height: 1.65; color: #e2e8f0;">
                Merhaba <strong style="color: #ffffff;">${safeRecipientName}</strong>,<br />
                <strong style="color: #ffffff;">${safeInviterName}</strong> tarafından <strong style="color: #fbbf24;">Caesar Central Hub v3.0.0</strong> kurumsal operasyon platformuna katılmanız için davet edildiniz.
              </p>
              <p style="margin: 0 0 22px 0; font-size: 13px; line-height: 1.6; color: #94a3b8;">
                Hello <strong style="color: #e2e8f0;">${safeRecipientName}</strong>, you have been invited by <strong style="color: #e2e8f0;">${safeInviterName}</strong> to activate your access on the <strong style="color: #fbbf24;">Caesar Central Hub v3.0.0</strong> portal.
              </p>

              <!-- Metadata Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #060913; border: 1px solid #1e293b; border-radius: 12px; font-size: 13px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; color: #94a3b8;">
                    Atanan Rol / Assigned Role
                  </td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; text-align: right; font-weight: 700; color: #f8fafc;">
                    ${safeRoleTr}<br />
                    <span style="font-size: 11px; font-weight: 500; color: #94a3b8;">${safeRoleEn}</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; color: #94a3b8;">
                    Departman &amp; Kademe / Division &amp; Tier
                  </td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; text-align: right; font-weight: 700; color: #c084fc; text-transform: uppercase;">
                    ${safeDepartment} &bull; TIER ${roleTierNum}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; color: #94a3b8;">
                    Davet Eden / Invited By
                  </td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; text-align: right; font-weight: 600; color: #e2e8f0;">
                    ${safeInviterName}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; color: #94a3b8;">
                    Geçerlilik Süresi / Expires At
                  </td>
                  <td style="padding: 12px 16px; text-align: right; font-weight: 700; color: #fbbf24;">
                    48 Saat (${escapeHtml(expiryDateTr)})<br />
                    <span style="font-size: 11px; font-weight: 500; color: #94a3b8;">48 Hours (${escapeHtml(expiryDateEn)})</span>
                  </td>
                </tr>
              </table>

              <!-- Primary CTA -->
              <div style="text-align: center; margin: 28px 0 24px 0;">
                <a href="${safeInviteUrl}" style="display: inline-block; background-color: #2563EB; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; padding: 15px 28px; border-radius: 10px; box-shadow: 0 8px 20px rgba(37, 99, 235, 0.35);">
                  HESABI AKTİFLEŞTİR &amp; PAROLA BELİRLE<br />
                  <span style="font-size: 11px; font-weight: 700; opacity: 0.92;">ACTIVATE ACCOUNT &amp; SET PASSWORD</span>
                </a>
              </div>

              <!-- MFA Policy Notice -->
              <div style="background-color: rgba(168, 85, 247, 0.08); border: 1px solid rgba(168, 85, 247, 0.3); border-radius: 10px; padding: 14px 16px; margin-bottom: 20px;">
                <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #c084fc; margin-bottom: 6px;">
                  GÜVENLİK VE MFA POLİTİKASI / SECURITY &amp; MFA POLICY
                </div>
                <p style="margin: 0 0 6px 0; font-size: 12px; line-height: 1.55; color: #e2e8f0;">
                  ${escapeHtml(mfaNoticeTr)}
                </p>
                <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #94a3b8;">
                  ${escapeHtml(mfaNoticeEn)}
                </p>
              </div>

              <!-- Fallback URL -->
              <div style="background-color: #060913; border: 1px solid #1e293b; border-radius: 10px; padding: 12px 14px;">
                <div style="font-size: 11px; color: #94a3b8; margin-bottom: 6px; line-height: 1.5;">
                  Buton çalışmazsa aşağıdaki tek kullanımlık doğrulama bağlantısını tarayıcınıza yapıştırın / If the button does not work, copy and paste this single-use link into your browser:
                </div>
                <a href="${safeInviteUrl}" style="display: block; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; color: #60a5fa; word-break: break-all; text-decoration: none;">
                  ${safeInviteUrl}
                </a>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 16px 28px; background-color: #060913; border-top: 1px solid #1e293b; text-align: center; font-size: 11px; color: #64748b;">
              Caesar Central Hub v3.0.0 &bull; 2D RBAC Governance &amp; Enterprise Security<br />
              Bu bağlantı tek kullanımlıktır ve 48 saat içinde geçerliliğini yitirir. / Single-use cryptographic link valid for 48 hours.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
    // In local development without SMTP credentials, log the URL safely
    console.warn(
      '[EMAIL SERVICE] SMTP credentials not configured. Activation link:',
      inviteUrl
    );
    return { devMode: true, inviteUrl };
  }

  try {
    return await transporter.sendMail({
      from: `"Caesar Central Hub v3.0.4" <${process.env.GMAIL_USER}>`,
      to: recipientEmail,
      subject: `[CAESAR HUB v3.0.4] Kurumsal Davet & Aktivasyon / Account Invitation (${roleTitleTr})`,
      html: htmlContent,
    });
  } catch (err) {
    console.warn(
      '[EMAIL SERVICE] Failed to send email via SMTP, fallback to devMode:',
      err
    );
    return { devMode: true, inviteUrl };
  }
}

export interface PasswordRecoveryEmailParams {
  recipientEmail: string;
  recipientName: string;
  targetRole: RoleTier;
  targetDepartment: DepartmentCode;
  recoveryUrl: string;
  expiresAt: string;
  source: 'ADMIN_LINK' | 'SELF_EMAIL';
  issuedByName?: string | null;
}

export async function sendPasswordRecoveryEmail(
  params: PasswordRecoveryEmailParams
) {
  const {
    recipientEmail,
    recipientName,
    targetRole,
    targetDepartment,
    recoveryUrl,
    expiresAt,
    source,
    issuedByName,
  } = params;

  const roleMeta = ROLE_METADATA[targetRole];
  const roleTitleTr = roleMeta ? roleMeta.titleTr : targetRole;
  const roleTitleEn = roleMeta ? roleMeta.titleEn : targetRole;
  const roleTierNum = roleMeta?.tier ?? 4;

  const expiryDateObj = new Date(expiresAt);
  const expiryDateTr = expiryDateObj.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const expiryDateEn = expiryDateObj.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const safeRecipientName = escapeHtml(recipientName);
  const safeIssuer = escapeHtml(issuedByName || 'Caesar Central Hub');
  const safeRoleTr = escapeHtml(roleTitleTr);
  const safeRoleEn = escapeHtml(roleTitleEn);
  const safeDepartment = escapeHtml(targetDepartment);
  const safeRecoveryUrl = escapeHtml(recoveryUrl);

  const ttlLabelTr = source === 'ADMIN_LINK' ? '24 Saat' : '1 Saat';
  const ttlLabelEn = source === 'ADMIN_LINK' ? '24 Hours' : '1 Hour';

  const introTr =
    source === 'ADMIN_LINK'
      ? `<strong>${safeIssuer}</strong> tarafından <strong>Caesar Central Hub v3.0.4</strong> hesabınız için güvenli parola sıfırlama bağlantısı oluşturuldu.`
      : `<strong>Caesar Central Hub v3.0.4</strong> hesabınız için parola sıfırlama talebi alındı. Yeni bir parola belirlemek için aşağıdaki güvenli bağlantıyı kullanabilirsiniz.`;
  const introEn =
    source === 'ADMIN_LINK'
      ? `A secure password recovery link has been issued for your <strong>Caesar Central Hub v3.0.4</strong> account by <strong>${safeIssuer}</strong>.`
      : `We received a password reset request for your <strong>Caesar Central Hub v3.0.4</strong> account. Use the secure single-use link below to set a new password.`;

  const htmlContent = `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Caesar Central Hub v3.0.4 — Parola Sıfırlama / Password Recovery</title>
</head>
<body style="margin: 0; padding: 0; background-color: #060913; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f8fafc;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #060913; padding: 32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 620px; background-color: #0B1120; border: 1px solid #1e293b; border-radius: 16px; overflow: hidden; box-shadow: 0 24px 48px rgba(0, 0, 0, 0.75);">
          <!-- Header -->
          <tr>
            <td style="padding: 28px 28px 24px 28px; background: linear-gradient(135deg, rgba(37, 99, 235, 0.18) 0%, #0B1120 65%, rgba(245, 158, 11, 0.14) 100%); border-bottom: 1px solid #1e293b; text-align: center;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 0 auto 14px auto;">
                <tr>
                  <td align="center" style="width: 60px; height: 60px; background-color: #060913; border: 1px solid rgba(245, 158, 11, 0.45); border-radius: 14px; padding: 8px;">
                    <img src="${CAESAR_HUB_EMBLEM_URL}" alt="Caesar Central Hub" width="44" height="44" style="display: block; width: 44px; height: 44px; object-fit: contain;" />
                  </td>
                </tr>
              </table>

              <div style="margin-bottom: 12px;">
                <span style="display: inline-block; background-color: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.45); color: #fbbf24; padding: 3px 10px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; margin-right: 6px;">
                  v3.0.4
                </span>
                <span style="display: inline-block; background-color: rgba(37, 99, 235, 0.18); border: 1px solid rgba(96, 165, 250, 0.45); color: #93c5fd; padding: 3px 10px; border-radius: 9999px; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;">
                  TIER ${roleTierNum}
                </span>
              </div>

              <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px;">
                CAESAR CENTRAL HUB &bull; ACCOUNT SECURITY
              </div>
              <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #ffffff; letter-spacing: 0.04em; text-transform: uppercase;">
                PAROLA SIFIRLAMA &amp; GÜVENLİ ERİŞİM
              </h1>
              <div style="margin-top: 4px; font-size: 12px; font-weight: 700; color: #93c5fd; letter-spacing: 0.06em; text-transform: uppercase;">
                PASSWORD RECOVERY &amp; RESET AUTHORIZATION
              </div>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding: 28px;">
              <p style="margin: 0 0 10px 0; font-size: 14px; line-height: 1.65; color: #e2e8f0;">
                Merhaba <strong style="color: #ffffff;">${safeRecipientName}</strong>,<br />
                ${introTr}
              </p>
              <p style="margin: 0 0 22px 0; font-size: 13px; line-height: 1.6; color: #94a3b8;">
                Hello <strong style="color: #e2e8f0;">${safeRecipientName}</strong>, ${introEn}
              </p>

              <!-- Metadata Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #060913; border: 1px solid #1e293b; border-radius: 12px; font-size: 13px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; color: #94a3b8;">
                    Kurumsal Rol / Assigned Role
                  </td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; text-align: right; font-weight: 700; color: #f8fafc;">
                    ${safeRoleTr}<br />
                    <span style="font-size: 11px; font-weight: 500; color: #94a3b8;">${safeRoleEn}</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; color: #94a3b8;">
                    Departman &amp; Kademe / Division &amp; Tier
                  </td>
                  <td style="padding: 12px 16px; border-bottom: 1px solid #1e293b; text-align: right; font-weight: 700; color: #c084fc; text-transform: uppercase;">
                    ${safeDepartment} &bull; TIER ${roleTierNum}
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 16px; color: #94a3b8;">
                    Geçerlilik Süresi / Expires At
                  </td>
                  <td style="padding: 12px 16px; text-align: right; font-weight: 700; color: #fbbf24;">
                    ${ttlLabelTr} (${escapeHtml(expiryDateTr)})<br />
                    <span style="font-size: 11px; font-weight: 500; color: #94a3b8;">${ttlLabelEn} (${escapeHtml(expiryDateEn)})</span>
                  </td>
                </tr>
              </table>

              <!-- Primary CTA -->
              <div style="text-align: center; margin: 28px 0 24px 0;">
                <a href="${safeRecoveryUrl}" style="display: inline-block; background-color: #2563EB; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; padding: 15px 28px; border-radius: 10px; box-shadow: 0 8px 20px rgba(37, 99, 235, 0.35);">
                  YENİ PAROLA BELİRLE<br />
                  <span style="font-size: 11px; font-weight: 700; opacity: 0.92;">RESET &amp; SET NEW PASSWORD</span>
                </a>
              </div>

              <!-- Security Warning -->
              <div style="background-color: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 10px; padding: 14px 16px; margin-bottom: 20px;">
                <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #fbbf24; margin-bottom: 6px;">
                  GÜVENLİK UYARISI / SECURITY NOTICE
                </div>
                <p style="margin: 0 0 6px 0; font-size: 12px; line-height: 1.55; color: #e2e8f0;">
                  Bu işlemi siz talep etmediyseniz bağlantıya tıklamayınız; parolanız değişmeyecektir ve durumu Sistem Yöneticisine bildirebilirsiniz.
                </p>
                <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #94a3b8;">
                  If you did not request this reset, do not click the link — your password remains unchanged. Contact your System Administrator if unexpected.
                </p>
              </div>

              <!-- Fallback URL -->
              <div style="background-color: #060913; border: 1px solid #1e293b; border-radius: 10px; padding: 12px 14px;">
                <div style="font-size: 11px; color: #94a3b8; margin-bottom: 6px; line-height: 1.5;">
                  Buton çalışmazsa aşağıdaki tek kullanımlık sıfırlama bağlantısını tarayıcınıza yapıştırın / If the button does not work, copy and paste this single-use reset link:
                </div>
                <a href="${safeRecoveryUrl}" style="display: block; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; color: #60a5fa; word-break: break-all; text-decoration: none;">
                  ${safeRecoveryUrl}
                </a>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 16px 28px; background-color: #060913; border-top: 1px solid #1e293b; text-align: center; font-size: 11px; color: #64748b;">
              Caesar Central Hub v3.0.4 &bull; 2D RBAC Governance &amp; Enterprise Security<br />
              Bu bağlantı tek kullanımlıktır (${ttlLabelTr}). / Single-use SHA-256 protected link (${ttlLabelEn}).
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
    console.warn(
      '[EMAIL SERVICE] SMTP credentials not configured. Password recovery link:',
      recoveryUrl
    );
    return { devMode: true, sent: false, recoveryUrl };
  }

  try {
    await transporter.sendMail({
      from: `"Caesar Central Hub v3.0.4" <${process.env.GMAIL_USER}>`,
      to: recipientEmail,
      subject: '[CAESAR HUB v3.0.4] Parola Sıfırlama Bağlantısı / Password Recovery',
      html: htmlContent,
    });
    return { devMode: false, sent: true, recoveryUrl };
  } catch (err) {
    console.warn(
      '[EMAIL SERVICE] Failed to send recovery email via SMTP, fallback to devMode:',
      err
    );
    return { devMode: true, sent: false, recoveryUrl };
  }
}
