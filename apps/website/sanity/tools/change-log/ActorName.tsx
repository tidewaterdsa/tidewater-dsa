import { useUser } from "sanity"

// Not real users, so there's nobody to look up.
const SPECIAL_ACTORS = new Set(["<system>", "<anonymous>"])

const LiveActorName = ({ id }: { id: string }) => {
  const [user] = useUser(id)
  return <>{user?.displayName || user?.email || id}</>
}

interface ActorNameProps {
  id: string | null
  name: string | null
}

/**
 * The name stored with the entry, which is who they were at the time. Entries
 * recorded while Sanity's users API couldn't be reached have none, so the Studio
 * looks the person up instead.
 */
const ActorName = ({ id, name }: ActorNameProps) => {
  if (name) return <>{name}</>
  if (!id) return <>Someone</>
  if (SPECIAL_ACTORS.has(id)) return <>{id}</>
  return <LiveActorName id={id} />
}

export { ActorName, SPECIAL_ACTORS }
