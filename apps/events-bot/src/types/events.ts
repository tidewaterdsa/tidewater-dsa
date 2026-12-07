/** An Action Network event after `toChapterEvent` normalizes it. */
export interface ChapterEvent {
  /** Action Network's ID, from the `action_network:` identifier. */
  id: string
  title: string
  url: string | null
  location: string | null
  startsAt: Date
  endsAt: Date | null
  status: string
  hidden: boolean
}
