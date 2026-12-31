import { type FormEvent, useState } from 'react'
import { useSendPasswordLink, useSignIn, useSignUp } from '../domains/auth/mutations'
import s from './Login.module.css'

type Mode = 'signin' | 'signup' | 'forgot'

const COPY: Record<Mode, { sub: string; submit: string }> = {
  signin: { sub: 'Sign in to your planner', submit: 'Sign in' },
  signup: { sub: 'Create an account', submit: 'Sign up' },
  forgot: { sub: 'Choose a new password', submit: 'Email me a link' },
}

/**
 * The way in: signing in, signing up, or asking for a link to choose a new
 * password. `linkExpired` is for someone who came from such a link and it no
 * longer works: they start where a new one can be asked for.
 */
export function Login({ linkExpired = false }: { linkExpired?: boolean }) {
  const signIn = useSignIn()
  const signUp = useSignUp()
  const sendPasswordLink = useSendPasswordLink()
  const [mode, setMode] = useState<Mode>(linkExpired ? 'forgot' : 'signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(
    linkExpired ? 'That link has expired or was already used. Ask for a new one.' : null,
  )
  const [notice, setNotice] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (mode === 'signin') {
        await signIn.mutateAsync({ email, password })
      } else if (mode === 'forgot') {
        await sendPasswordLink.mutateAsync({ email })
        setNotice('If this email has an account, a link is on its way. It can take a minute.')
      } else {
        const { needsConfirmation } = await signUp.mutateAsync({ email, password })
        if (needsConfirmation) setNotice('Check your email to confirm your account, then sign in.')
      }
    } catch (e) {
      // A refused sign-in arrives as an error with the reason as its message.
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  function switchTo(next: Mode) {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  return (
    <div className={s.page}>
      <form className={s.card} onSubmit={onSubmit}>
        <h1 className={s.title}>Planner</h1>
        <p className={s.sub}>{COPY[mode].sub}</p>

        <label className={s.field}>
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {mode !== 'forgot' && (
          <label className={s.field}>
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}

        {error && <p className={s.error}>{error}</p>}
        {notice && <p className={s.notice}>{notice}</p>}

        <button className={s.submit} type="submit" disabled={busy}>
          {busy ? '…' : COPY[mode].submit}
        </button>

        {mode === 'signin' && (
          <button type="button" className={s.switch} onClick={() => switchTo('forgot')}>
            Forgot password?
          </button>
        )}
        <button
          type="button"
          className={s.switch}
          onClick={() => switchTo(mode === 'signin' ? 'signup' : 'signin')}
        >
          {mode === 'signin'
            ? 'Need an account? Sign up'
            : mode === 'signup'
              ? 'Have an account? Sign in'
              : 'Back to sign in'}
        </button>
      </form>
    </div>
  )
}
