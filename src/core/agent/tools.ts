export const START_AGENT = "start_agent";
export const LIST_AGENTS = "list_agents";
export const INSPECT_AGENT = "inspect_agent";
export const MESSAGE_AGENT = "message_agent";
export const CANCEL_AGENT = "cancel_agent";
export const MESSAGE_PARENT = "message_parent";
export const REPORT = "report";
export const AGENT_EXTENSION = "kaeno-agent";

export const AGENT_TOOLS = {
  orchestration: [
    START_AGENT,
    LIST_AGENTS,
    INSPECT_AGENT,
    MESSAGE_AGENT,
    CANCEL_AGENT,
  ],
  parent: [MESSAGE_PARENT, REPORT],
  readOnly: [LIST_AGENTS, INSPECT_AGENT],
} as const;
