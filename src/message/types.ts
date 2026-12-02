export interface PhoneCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface MessagePhone {
  id: string;
  assetId: string;
  title: string;
  characterId: string;
  audioUrl: string | null;
  durationMs?: number | null;
  cues: PhoneCue[];
  sourceSha256: string;
}

export interface MessageLine {
  id: string;
  characterId: string;
  text: string;
  choiceText: string;
  nextIds: string[];
  stampUrl: string | null;
  imageUrl: string | null;
  phoneId: string | null;
}

export interface MessageThread {
  id: string;
  contactId: string;
  title: string;
  rootId: string | null;
  messages: MessageLine[];
  phones: MessagePhone[];
  sourceSha256: string;
}

export interface MessageThreadSummary {
  id: string;
  title: string;
  messageCount: number;
  phones: { id: string; title: string }[];
  url: string;
}

export interface MessageSpeaker {
  id: string;
  name: string;
  enName?: string;
  avatar: string | null;
  chatAvatar?: string | null;
  portraitUrl?: string | null;
  backgroundPortraitUrl?: string | null;
  facePositionX?: number;
  facePositionY?: number;
  color?: string | null;
}

export interface MessageContact {
  id: string;
  name: string;
  avatar: string | null;
  kind: 'character' | 'group';
  characterIds: string[];
  threads: MessageThreadSummary[];
}

export interface MessageCatalog {
  schemaVersion: 1;
  contacts: MessageContact[];
  speakers: Record<string, MessageSpeaker>;
  uiImages?: Record<string, string>;
}
