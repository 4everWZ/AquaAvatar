export const IM_CONTRACT_VERSION: 1;

export type ImChannelKind = 'telegram' | 'qq_onebot_v11' | 'wecom' | 'local_test';
export type ApprovalDecision = 'approve' | 'deny' | 'spit_undo';
export type ApprovalRiskLevel = 'low' | 'confirm' | 'restricted';

export const IM_CHANNEL_KINDS: readonly ImChannelKind[];
export const APPROVAL_DECISIONS: readonly ApprovalDecision[];

export interface ImAttachment {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly mimeType?: string;
  readonly digest?: string;
}

export interface InboundMessage {
  readonly version: 1;
  readonly channel: ImChannelKind;
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly text: string;
  readonly receivedAtMs: number;
  readonly attachments: readonly ImAttachment[];
  readonly replyToId?: string;
}

export interface ApprovalCard {
  readonly version: 1;
  readonly cardId: string;
  readonly actionType: string;
  readonly summary: string;
  readonly riskLevel: ApprovalRiskLevel;
  readonly expiresAtMs: number;
  readonly allowedDecisions: readonly ApprovalDecision[];
  readonly batchId?: string;
}

export interface OutboundMessage {
  readonly version: 1;
  readonly channel: ImChannelKind;
  readonly conversationId: string;
  readonly text: string;
  readonly requestId?: string;
  readonly replyToId?: string;
  readonly approvalCard?: ApprovalCard;
}

export interface ImChannelPlugin {
  readonly id: string;
  readonly domain: 'im_channel';
  readonly apiVersion: 1;
  readonly channel: ImChannelKind;
  start(context: { onMessage: (msg: InboundMessage) => void | Promise<void>; signal: AbortSignal }): void | Promise<void>;
  send(message: OutboundMessage): Promise<{ ok: boolean; externalId?: string; error?: string }>;
  sendApprovalCard?(conversationId: string, card: ApprovalCard): Promise<{ ok: boolean; externalId?: string; error?: string }>;
  stop(): void | Promise<void>;
}

export function isOwnerAllowed(allowlist: readonly string[] | ReadonlySet<string>, senderId: string): boolean;
export function validateInboundMessage(input: Omit<InboundMessage, 'version' | 'attachments'> & { version?: 1; attachments?: readonly ImAttachment[] }): Readonly<InboundMessage>;
export function validateOutboundMessage(input: Omit<OutboundMessage, 'version'> & { version?: 1 }): Readonly<OutboundMessage>;
export function validateApprovalCard(input: Omit<ApprovalCard, 'version' | 'riskLevel' | 'allowedDecisions'> & { version?: 1; riskLevel?: ApprovalRiskLevel; allowedDecisions?: readonly ApprovalDecision[] }): Readonly<ApprovalCard>;
export function validateImChannelPlugin(plugin: ImChannelPlugin): Readonly<ImChannelPlugin>;
