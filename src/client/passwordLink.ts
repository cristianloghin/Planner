/**
 * What the address says when the app is opened from a "choose a new password"
 * email: the link worked (`valid`), or it is too old or was used before
 * (`expired`). Null when the app was opened any other way.
 *
 * The auth server puts its answer in the part after the `#`.
 */
export type PasswordLink = 'valid' | 'expired'

export function readPasswordLink(hash: string): PasswordLink | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  if (params.get('error_code') === 'otp_expired') return 'expired'
  return params.get('type') === 'recovery' && params.get('access_token') ? 'valid' : null
}
