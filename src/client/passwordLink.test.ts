import { describe, expect, it } from 'vitest'
import { readPasswordLink } from './passwordLink'

describe('readPasswordLink', () => {
  it('knows a working link from one that is too old', () => {
    expect(
      readPasswordLink('#access_token=abc&expires_in=3600&refresh_token=r&type=recovery'),
    ).toBe('valid')
    expect(
      readPasswordLink(
        '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid',
      ),
    ).toBe('expired')
  })

  it('is nothing for any other way in', () => {
    expect(readPasswordLink('')).toBeNull()
    // Confirming a new account signs in too, with no password to choose.
    expect(readPasswordLink('#access_token=abc&refresh_token=r&type=signup')).toBeNull()
    // Without a token there is nobody signed in to set a password for.
    expect(readPasswordLink('#type=recovery')).toBeNull()
  })
})
