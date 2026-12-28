/** What the chapter about agents shows: a chat, the parts of an agent, and views of a model. */
import type { Fact } from '../parts.tsx';

/** Where the chat stands. An admin has to say yes or no. */
export type ChatState = 'admin' | 'viewer' | 'yes' | 'no';

export interface Answer {
  readonly badge: string;
  readonly result: string;
  readonly text: string;
  /** The status that every caller gets. */
  readonly status: number;
  /** What the agent shows instead of the status, because it asks first. */
  readonly agent?: string;
}

/** The answers are recordings. The role in the session decides, and the way of the call does not. */
export const ANSWERS: Readonly<Record<ChatState, Answer>> = {
  viewer: {
    badge: 'Forbidden',
    result: '{ error: "FORBIDDEN", message: "authz.missing-role:admin" }',
    text: "I can't invite people for you. That needs the role admin, and you are a viewer.",
    status: 403,
  },
  admin: {
    badge: 'Waiting',
    result: 'approval-requested',
    text: 'I can invite Jonas. Do you want me to send it?',
    status: 200,
    agent: 'Waits',
  },
  yes: {
    badge: 'Done',
    result: '{ id: "c5a6ab52", email: "jonas@example.com" }',
    text: 'Jonas has an invitation. The email is on its way.',
    status: 200,
  },
  no: {
    badge: 'Rejected',
    result: '{ rejected: true }',
    text: "I didn't send it. Tell me if you change your mind.",
    status: 200,
    agent: 'Rejected',
  },
};

export const ROLES = [
  { value: 'admin', label: 'As an admin' },
  { value: 'viewer', label: 'As a viewer' },
] as const;

/** Three ways to send the same invitation. The agent is the last one. */
export const WAYS = [
  ['Typed client', 'members.invite({ email })'],
  ['HTTP', 'POST /api/members/invitations'],
  ['Agent tool', 'invite_member { email }'],
] as const;

export const TOOL_FACTS: readonly Fact[] = [
  {
    line: 'session',
    title: 'Session',
    text: 'The request brings the session of the user into every call.',
  },
  {
    line: 'model',
    title: 'Parameters',
    text: 'What the model reads before it calls the tool.',
  },
  {
    line: 'schema',
    title: 'Input',
    text: 'Checks what the model sent, before your code runs.',
  },
  {
    line: 'wait',
    title: 'Approval',
    text:
      'The service checks the role and saves the call. Nothing is sent until the user says yes.',
  },
  {
    line: 'loop',
    title: 'Loop',
    text:
      'Calls the model, runs your tools and stops at your limits. Each turn and tool call is traced.',
  },
  {
    line: 'call',
    title: 'Operation',
    text: 'After the approval, the same typed client your pages use.',
  },
];

/** A view that a model or an MCP server sends. The build renders it from `landing/views/`. */
export interface View {
  readonly value: string;
  readonly label: string;
  readonly file: string;
  readonly question: string;
  readonly author: string;
  /** Where the view comes from, when that is not its length. */
  readonly source?: string;
  readonly hint: string;
}

export const VIEWS: readonly View[] = [
  {
    value: 'report',
    label: 'Report',
    file: 'report.express',
    question: 'How many people joined this month?',
    author: 'What the model writes',
    hint: 'The click goes to your server.',
  },
  {
    value: 'form',
    label: 'Form',
    file: 'form.express',
    question: 'Invite Jonas as an admin.',
    author: 'What the model writes',
    hint: 'Change the form, and the data follows.',
  },
  {
    value: 'app',
    label: 'MCP App',
    file: 'app.json',
    question: 'Where does Jonas sit?',
    author: 'What the MCP server answers',
    source: 'office__find_desk',
    hint: 'Move Jonas to a free desk. The view can only call the tools you allow.',
  },
];

/** Place and size of a body: shares of the field, and the radius on a field of the full size. */
export type Place = readonly [x: number, y: number, r: number];

export interface AgentPart {
  readonly id: string;
  readonly name: string;
  /** The command, the import or the file that brings it. */
  readonly code: string;
  readonly text: string;
  /** It runs outside of your app. */
  readonly outside?: boolean;
  readonly wide: Place;
  readonly narrow: Place;
  readonly bend?: number;
}

/** The first part is the agent. The others are around it. */
export const AGENT_PARTS: readonly AgentPart[] = [
  {
    id: 'agent',
    name: 'Agent',
    code: 'netscript plugin install ai',
    text:
      'Adds a chat page, a streaming route, the model list, a first tool and a first agent. The files are yours.',
    wide: [.45, .47, 78],
    narrow: [.485, .455, 60],
  },
  {
    id: 'chat',
    name: 'Chat',
    code: 'netscript ui:add ai',
    text:
      'Copies the chat, the approval card and the renderers for views and MCP Apps into your app.',
    wide: [.12, .33, 58],
    narrow: [.15, .235, 45],
    bend: .14,
  },
  {
    id: 'views',
    name: 'Views',
    code: 'netscript ui:add a2ui mcp-apps --routes',
    text: 'Adds the routes for both kinds of view, and a second origin that isolates MCP Apps.',
    wide: [.235, .83, 48],
    narrow: [.16, .73, 39],
    bend: -.16,
  },
  {
    id: 'skills',
    name: 'Skills',
    code: 'ai/skills/onboarding/SKILL.md',
    text: 'Instructions that the agent loads only when a request needs them.',
    wide: [.35, .09, 37],
    narrow: [.52, .085, 32],
    bend: .12,
  },
  {
    id: 'tools',
    name: 'Tools',
    code: "defineAiTool('invite_member')",
    text:
      'Typed functions that call your API with the session of the user, and wait for an approval where you ask for it.',
    wide: [.56, .87, 50],
    narrow: [.5, .885, 41],
    bend: .12,
  },
  {
    id: 'model',
    name: 'Model',
    code: "import '@netscript/ai/anthropic'",
    text:
      'Adds the models of a provider. OpenRouter, Ollama and any OpenAI-compatible server work the same way.',
    outside: true,
    wide: [.715, .15, 50],
    narrow: [.87, .19, 40],
  },
  {
    id: 'mcp',
    name: 'MCP server',
    code: 'netscript plugin ai mcp add office --service=office-mcp',
    text: 'Gives the agent the tools of an MCP server. The address comes from Aspire.',
    outside: true,
    wide: [.88, .64, 62],
    narrow: [.855, .69, 47],
  },
];

/** What a reader can search for in the functions of the packages. */
export const SEARCHES = [
  'queue',
  'webhook',
  'cache',
  'saga',
  'rate limit',
  'push',
  'chart',
  'cdc',
] as const;

/** A function for the search: its module without `@netscript/`, its name and one sentence. */
export type FunctionEntry = readonly [module: string, name: string, text: string];
