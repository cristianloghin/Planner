/**
 * A note that a series may or may not have, edited alongside the series.
 *
 * Adding one is a deliberate act and removing one is a single tap, both
 * held here until the form is saved: the route asks what a save should do to
 * the stored note, and writes an insert, an update or a delete. The
 * editor follows whatever the note was opened on — the series' own note,
 * or the note of a template just picked — and starts empty on "add".
 */
import type { SerializeOptions } from '@mikrostack/notes'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type NoteBody, emptyBody } from '../../client/notes'
import { optionalNoteWrite } from './session'
import { useNoteSession } from './useNoteSession'

/** What a note editor opens on when there is no note: held once, so it never reseeds. */
const EMPTY_BODY = emptyBody()

export function useOptionalNote({
  body,
  deletes,
  seedKey = 'opened',
}: {
  /** The note as opened, or undefined when there is none. Read once, and again when `seedKey` changes. */
  body: NoteBody | undefined
  deletes: SerializeOptions['deletes']
  seedKey?: string
}) {
  const session = useNoteSession({ title: '', body: body ?? EMPTY_BODY, deletes, seedKey })
  const [present, setPresent] = useState(body !== undefined)
  const [openedWithNote, setOpenedWithNote] = useState(present)
  // Present because the user asked for it just now, as opposed to opened
  // with — the one case the editor should take the caret on appearing.
  const [added, setAdded] = useState(false)

  // A new seed decides presence afresh: a template with a note brings it,
  // one without takes it away.
  const hasBody = useRef(body !== undefined)
  hasBody.current = body !== undefined
  const seededFrom = useRef(seedKey)
  useEffect(() => {
    if (seededFrom.current === seedKey) return
    seededFrom.current = seedKey
    setPresent(hasBody.current)
    setOpenedWithNote(hasBody.current)
    setAdded(false)
  }, [seedKey])

  const add = useCallback(() => {
    session.reseed({ title: '', body: EMPTY_BODY })
    setPresent(true)
    setAdded(true)
  }, [session.reseed])
  const remove = useCallback(() => {
    setPresent(false)
    setAdded(false)
  }, [])

  return {
    ...session,
    present,
    added,
    add,
    remove,
    /** What a save does to the stored note, given whether there is one. */
    writeFor: (exists: boolean) =>
      optionalNoteWrite({
        openedWithNote,
        present,
        exists,
        changed: session.changed,
        body: session.draft().body,
      }),
  }
}
