import { type FormEvent, useState } from 'react'
import { useUpdatePassword } from '../domains/auth/mutations'
import s from './Login.module.css'

/**
 * Where a "choose a new password" link leads. The link has signed the person
 * in already, so this only sets the password. It then says what to do on a
 * phone: the link opened in the browser, and the app on the Home Screen has a
 * session of its own that still wants the new password.
 */
export function NewPassword({ email, onDone }: { email: string | null; onDone: () => void }) {
  const updatePassword = useUpdatePassword()
  const [password, setPassword] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    // A refusal is shown from the mutation below.
    await updatePassword.mutateAsync({ password }).catch(() => {})
  }

  if (updatePassword.isSuccess) {
    return (
      <div className={s.page}>
        <div className={s.card}>
          <h1 className={s.title}>Planner</h1>
          <p className={s.notice} role="status">
            Your password is changed. If you keep Planner on your Home Screen, open it there and
            sign in with the new password.
          </p>
          <button type="button" className={s.submit} onClick={onDone}>
            Continue here
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={s.page}>
      <form className={s.card} onSubmit={onSubmit}>
        <h1 className={s.title}>Planner</h1>
        <p className={s.sub}>Choose a new password</p>

        {/* Whose password this is — for the person, and for a password manager,
            which saves the two together. */}
        <label className={s.field}>
          <span>Email</span>
          <input type="email" autoComplete="username" readOnly value={email ?? ''} />
        </label>

        <label className={s.field}>
          <span>New password</span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        {updatePassword.error && <p className={s.error}>{updatePassword.error.message}</p>}

        <button className={s.submit} type="submit" disabled={updatePassword.isPending}>
          {updatePassword.isPending ? '…' : 'Save password'}
        </button>
      </form>
    </div>
  )
}
