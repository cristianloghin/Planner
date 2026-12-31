import type { ConfirmLeaveProps } from '@mikrostack/router'
import { AlertDialog } from 'radix-ui'
import { Button } from '../assets/ui/Button'
import s from '../assets/ui/Dialog.module.css'

/**
 * Asked before leaving an editor with unsaved changes, by whichever way: the
 * back arrow, the browser's back button, the phone's back gesture. The router
 * shows it (`confirmLeave` in App) when an editor has reported itself dirty.
 *
 * Save is only offered when the editor has something it could save, so a
 * draft without a title is a choice between going on and giving it up.
 */
export function UnsavedDialog({ stay, discard, save }: ConfirmLeaveProps) {
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && stay()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={s.overlay} />
        <AlertDialog.Content className={s.content} aria-describedby={undefined}>
          <AlertDialog.Title className={s.title}>
            {save ? 'Save your changes?' : 'Discard your changes?'}
          </AlertDialog.Title>
          <div className={s.actions}>
            <Button label="Keep editing" onClick={stay}>
              Keep editing
            </Button>
            <Button danger label="Discard" onClick={discard}>
              Discard
            </Button>
            {save && (
              <Button primary label="Save" onClick={save}>
                Save
              </Button>
            )}
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
