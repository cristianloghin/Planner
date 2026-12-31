import { NoteProvider } from '@mikrostack/notes'
import { notFound, useDirty, useLocation, useNavigation, useParams } from '@mikrostack/router'
import { useMemo, useState } from 'react'
import { useAccount } from '../account'
import { PageLoader } from '../assets/ui/Spinner'
import { uid } from '../assets/utils/id'
import { TemplateForm } from '../domains/events/components/TemplateForm'
import {
  type TemplateDraft,
  templateDraftChanged,
  templateDraftFor,
  templateDraftForNew,
  templateDraftValid,
  templateFromTemplateDraft,
} from '../domains/events/draft'
import { useEventsWrite } from '../domains/events/mutations'
import { useTemplates } from '../domains/events/queries'
import { NoteEditor } from '../domains/notes/components/NoteEditor'
import { NoteSection } from '../domains/notes/components/NoteSection'
import { NoteToolbar } from '../domains/notes/components/NoteToolbar'
import { useNotesWrite } from '../domains/notes/mutations'
import { useNotes } from '../domains/notes/queries'
import { noteForSeries } from '../domains/notes/selectors'
import { useOptionalNote } from '../services/notes/useOptionalNote'
import { EditorPageView } from '../views/EditorPage'

/**
 * The template editor as a route: `/library/templates/new` and
 * `/library/templates/:id`. Loads the template and its note, hands the form
 * a draft and the note editor, and writes both on save. Closes by going
 * back to the list that opened it, or to the list outright from a deep link.
 */

function useClose() {
  const { navigate, back } = useNavigation()
  const { canGoBack } = useLocation()
  return () => {
    if (canGoBack) back()
    else navigate('/library/templates', { replace: true })
  }
}

export function NewTemplateRoute() {
  const close = useClose()
  return <TemplateSession key="new" initial={templateDraftForNew()} onClose={close} />
}

export function EditTemplateRoute() {
  const { id } = useParams('/library/templates/:id')
  const { accountId } = useAccount()
  const { data: templates, isPending } = useTemplates(accountId)
  // The note seeds the form too. Loading only: offline it may never arrive,
  // and the template can still be edited without it.
  const noteSelect = useMemo(() => noteForSeries(id), [id])
  const { isLoading: noteLoading } = useNotes(accountId, noteSelect)
  const close = useClose()
  const template = templates?.find((t) => t.id === id)
  if (!template) {
    if (isPending) return <PageLoader />
    notFound()
  }
  if (noteLoading) return <PageLoader />
  return (
    <TemplateSession
      key={template.id}
      initial={templateDraftFor(template)}
      id={template.id}
      onClose={close}
    />
  )
}

/** One editing session: holds the draft and the note, writes both on save, composes the page. */
function TemplateSession({
  initial,
  id,
  onClose,
}: {
  initial: TemplateDraft
  /** The template being edited; absent for a new one. */
  id?: string
  onClose: () => void
}) {
  const { accountId, userId } = useAccount()
  const events = useEventsWrite()
  const notes = useNotesWrite()
  // The draft as opened, held: `initial` follows the data, and a partner's
  // change arriving mid-edit is not an edit made here.
  const [opened] = useState(initial)
  const [draft, setDraft] = useState(opened)

  // The template's note, if it has one, edited under its fields. Ticks are
  // not offered: a template's note is content, never state (NOTE_MODEL
  // Decision 10).
  const noteSelect = useMemo(() => noteForSeries(id), [id])
  const { data: existingNote } = useNotes(accountId, noteSelect)
  const note = useOptionalNote({ body: existingNote?.body, deletes: 'tombstone' })
  // The note is edited on a page of its own over the form: open it on
  // "add" (with the caret in it) and on a tap on the note; Back closes it.
  const [noteOpen, setNoteOpen] = useState(false)

  function save() {
    // A new template's id is minted here, so editing it again before the
    // first write lands still names a real row — and so its note can name it.
    const templateId = id ?? uid()
    if (templateDraftChanged(draft, opened) || !id) {
      events.mutate({
        accountId,
        userId,
        change: {
          kind: 'saveTemplate',
          isNew: !id,
          template: { ...templateFromTemplateDraft(draft), id: templateId },
        },
      })
    }
    // Second in the app's ordered write queue, so the template exists first.
    if (noteWrite === 'remove') {
      notes.mutate({ accountId, userId, change: { kind: 'removeNote', id: existingNote!.id } })
    } else if (noteWrite === 'save') {
      notes.mutate({
        accountId,
        userId,
        change: {
          kind: 'saveNote',
          isNew: !existingNote,
          note: {
            id: existingNote?.id ?? uid(),
            title: '',
            body: note.draft().body,
            ownerSeriesId: templateId,
            authorId: existingNote?.authorId ?? userId,
            updatedAt: new Date().toISOString(),
          },
        },
      })
    }
    return true
  }

  // Something to save: the template differs from what was opened, or its
  // note does — added, removed, or edited.
  const noteWrite = note.writeFor(!!existingNote)
  const changed = templateDraftChanged(draft, opened) || noteWrite !== null
  const valid = templateDraftValid(draft)
  // Leaving with changes asks first, and offers to save what can be saved.
  const markSaved = useDirty(changed, valid ? { save } : {})

  function submit() {
    if (!valid || !changed) return
    save()
    markSaved()
    onClose()
  }

  return (
    <NoteProvider store={note.store}>
      <EditorPageView
        onCancel={onClose}
        onSubmit={submit}
        submitLabel="Save"
        // Nothing to save until the form names a template and something
        // differs from what was opened.
        submitDisabled={!valid || !changed}
      >
        <EditorPageView.Title>{id ? 'Edit template' : 'New template'}</EditorPageView.Title>
        <EditorPageView.Body>
          <TemplateForm
            draft={draft}
            onChange={setDraft}
            note={
              <NoteSection
                present={note.present}
                onAdd={() => {
                  note.add()
                  setNoteOpen(true)
                }}
                onEdit={() => setNoteOpen(true)}
                onRemove={note.remove}
              />
            }
          />
        </EditorPageView.Body>
      </EditorPageView>
      {/* The note's own page, stacked over the form: the rows get the whole
          screen and the row toolbar sits under them, above the keyboard.
          Ticks are not offered (NOTE_MODEL Decision 10). Save is the form's;
          the edits made here wait in the note's store until then. */}
      {note.present && noteOpen && (
        <EditorPageView onCancel={() => setNoteOpen(false)} cancelLabel="Back to template">
          <EditorPageView.Title>Note</EditorPageView.Title>
          <EditorPageView.Body>
            <NoteEditor ticks={false} autoFocus={note.added} />
          </EditorPageView.Body>
          <EditorPageView.Dock>
            <NoteToolbar />
          </EditorPageView.Dock>
        </EditorPageView>
      )}
    </NoteProvider>
  )
}
