export function normalizeIban(value: string) {
  return value.replace(/\s+/g, '').toUpperCase()
}

// Format général + clé de contrôle mod 97 (ISO 13616). Attend un IBAN normalisé.
export function isValidIban(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false

  // Les 4 premiers caractères passent à la fin, puis A=10 … Z=35
  const digits = (iban.slice(4) + iban.slice(0, 4))
    .replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55))

  // Reste calculé chiffre par chiffre : le nombre est trop grand pour un Number
  let remainder = 0
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97
  return remainder === 1
}

// Seuls le début et la fin restent lisibles
export function maskIban(iban: string) {
  return `${iban.slice(0, 4)} •••• •••• ${iban.slice(-4)}`
}
