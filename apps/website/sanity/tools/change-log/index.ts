import type { Tool } from "sanity"
import { ActivityIcon } from "@sanity/icons"
import { ChangeLogTool } from "./ChangeLogTool"

/** Tool name, and therefore the URL segment: `<studioBasePath>/change-log`. */
const changeLogTool: Tool = {
  name: "change-log",
  title: "Change Log",
  icon: ActivityIcon,
  component: ChangeLogTool,
}

export { changeLogTool }
