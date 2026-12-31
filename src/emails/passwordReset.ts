// En test, aucun email n'est envoyé : ils sont rangés ici pour que les tests puissent lire le lien
export const testOutbox: { to: string; link: string }[] = []

// Lien de réinitialisation : PASSWORD_RESET_URL?token=<jeton>
export function buildPasswordResetLink(token: string) {
  const url = new URL(process.env.PASSWORD_RESET_URL || 'https://crx-market.fr/reset-password')
  url.searchParams.set('token', token)
  return url.toString()
}

export async function sendPasswordResetEmail(to: string, link: string) {
  if (process.env.NODE_ENV === 'test') {
    testOutbox.push({ to, link })
    return
  }

  // Import à l'envoi : le client Resend lève une erreur à sa création si RESEND_API_KEY est absente,
  // ce qui ferait planter tout le serveur au démarrage au lieu de n'échouer que pour cet email
  const { resend } = await import('../lib/resend')

  await resend.emails.send({
    from: 'CRX <onboarding@resend.dev>',
    to,
    subject: 'Réinitialise ton mot de passe CRX',
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #000;">Mot de passe oublié ?</h1>
        <p>Tu as demandé à réinitialiser ton mot de passe CRX. Ce lien est valable 1 heure.</p>
        <a href="${link}"
           style="background: #000; color: #fff; padding: 12px 24px;
                  text-decoration: none; border-radius: 4px; display: inline-block; margin: 16px 0;">
          Choisir un nouveau mot de passe
        </a>
        <p style="color: #999; font-size: 12px; margin-top: 30px;">
          Si tu n'es pas à l'origine de cette demande, ignore cet email : ton mot de passe ne changera pas.
        </p>
      </div>
    `,
  })
}
