import { useCallback, useMemo } from "react"
import { Button, Card, Flex, Stack, Text } from "@sanity/ui"
import { ArrowLeftIcon, CalendarIcon, SyncIcon } from "@sanity/icons"
import { useWorkspace } from "sanity"
import { useRouter } from "sanity/router"
import type { InputProps } from "sanity"
import { CUSTOMIZE_TOOL_NAME } from "../tools/customize-events/constants"
import { isRecurringInstanceId } from "@/lib/event-series"

interface EventDocValue {
  googleEventId?: string
  scope?: string
}

const SCOPE_NOTES = {
  series: {
    icon: SyncIcon,
    tone: "transparent",
    title: "Every date in this series",
    body: "These settings apply to every date of this repeating event, including dates added later. Any single date can override them from Customize Events.",
  },
  date: {
    icon: CalendarIcon,
    tone: "transparent",
    title: "One date of a repeating event",
    body: "Settings here apply to this date only. Anything left blank uses the series' settings, if the series has any.",
  },
} as const

export const EventFormHeader = (props: InputProps) => {
  const router = useRouter()
  const { basePath } = useWorkspace()

  // navigateUrl takes a browser path, so basePath has to be included
  // without it this hits the site's own /customize and Studio reports "Workspace not found".
  const customizeToolPath = useMemo(
    () => `${basePath === "/" ? "" : basePath}/${CUSTOMIZE_TOOL_NAME}`,
    [basePath]
  )

  const goBack = useCallback(() => {
    router.navigateUrl({ path: customizeToolPath })
  }, [customizeToolPath, router])

  const doc = props.value as EventDocValue | undefined
  const note =
    doc?.scope === "series"
      ? SCOPE_NOTES.series
      : doc?.googleEventId && isRecurringInstanceId(doc.googleEventId)
        ? SCOPE_NOTES.date
        : null

  return (
    <Stack space={4}>
      <Flex align="center">
        <Button
          mode="bleed"
          icon={ArrowLeftIcon}
          text="Back to Customize Events"
          fontSize={1}
          padding={2}
          onClick={goBack}
        />
      </Flex>

      {note && (
        <Card padding={3} radius={2} border tone={note.tone}>
          <Flex gap={3} align="flex-start">
            <Text size={1}>
              <note.icon />
            </Text>
            <Stack space={2} flex={1}>
              <Text size={1} weight="medium">
                {note.title}
              </Text>
              <Text size={1} muted>
                {note.body}
              </Text>
            </Stack>
          </Flex>
        </Card>
      )}

      {/* Studio renders the default form below the header */}
      {props.renderDefault(props)}
    </Stack>
  )
}
