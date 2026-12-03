export type Member = { memberId: string; userId: string; displayName: string; role: string };

export type Group = {
  id: string;
  name: string;
  role: string;
  memberCount: number;
  members: Member[];
  receivable: string;
  payable: string;
  lastMessage?: { content: string };
};

export type PlanSummary = { id: string; title: string; stage: string; progress: number };

export type GroupDetail = Group & {
  myMemberId: string;
  plans: PlanSummary[];
  aiConsent: boolean;
};

export type Plan = {
  id: string;
  groupId: string;
  title: string;
  stage: string;
  buyerMemberId: string;
  myMemberId?: string;
  aiConsent: boolean;
  canChangeAiConsent: boolean;
  orderId?: string;
  confirmedOrderId?: string;
};

export type Message = {
  id: string;
  type: string;
  content: string;
  senderName?: string;
  senderUserId?: string;
  senderMemberId?: string;
  createdAt: string;
  plan?: { id: string; title: string };
};

export type ChatPage = {
  messages: Message[];
  myMemberId: string;
  olderCursor?: string;
  hasMoreAfter: boolean;
  live: boolean;
};

export type HomeTask = {
  type: string;
  groupId: string;
  groupName: string;
  planId?: string;
  title?: string;
  amount?: string;
  counterpart?: { displayName: string };
};

export type Menu = {
  id: string;
  merchantName?: string;
  processingStatus: string;
  items: { id: string; name: string; basePrice: string; isAvailable: boolean }[];
};

export type Order = {
  id: string;
  status: string;
  processingStatus: string;
  revision?: string;
  subtotal: string;
  hasNewMessages: boolean;
  items: {
    id: string;
    memberId: string;
    itemName: string;
    quantity: number;
    totalPrice: string;
    selectedOptions: { name: string }[];
    note?: string;
  }[];
  ambiguities: { id: string; status: string; question: string }[];
};

export type Bill = {
  id: string;
  orderId: string;
  status: string;
  processingStatus: string;
  revision: string;
  merchantName?: string;
  totalAmount: string;
  subtotal: string;
  totalDiscount: string;
  totalFee: string;
  splitStatus: string;
  discrepancies: { id: string; type: string; status: string }[];
  duplicateCandidates: { id: string }[];
  items: { id: string; itemName: string; quantity: number; totalAmount: string }[];
  splits: { memberId: string; finalAmount: string }[];
};
