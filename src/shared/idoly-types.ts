import type { SpeakerAvatar } from './speaker-avatars';
export type CharacterProfile = Partial<Record<
  'description' | 'shortProfile' | 'catchphrase' | 'firstName' | 'cv' | 'age' | 'birthday' |
  'height' | 'weight' | 'threeSize' | 'zodiacSign' | 'hometown' | 'favorite' | 'unfavorite' |
  'groupName' | 'idiom', string>>;
export type Character={id:string;name:string;originalName:string;translatedName?:string;enName:string;group:string;color:string;image:string;profile?:CharacterProfile;portraits?:{url:string;label:string}[];signature?:string};
export type ActivityStory = {kind:'excursion'|'surprise'; label:string; episode:number; placeId?:string};
export type Story={id:string;path:string;category:string;title:string;originalTitle:string;translatedTitle?:string;activity?:ActivityStory;characters:string[];lines:number;aiLines:number;humanLines:number;reviewedLines?:number;translationStatus?:'empty'|'human'|'completed';masterId:string|null;references:{table:string;label:string;episode:number}[];sourceHash:string;sourceFileHash:string};
export type Row={id:string;name:string;text:string;trans:string;ai:string;human:string;reviewed?:string;start:number;end:number;character:string};
export type Document=Story&{rows:Row[];script:string;metadata:{id:string;name:string;text:string;trans:string}[];names:Record<string,string>};
export type Catalog={speakerAvatars?:SpeakerAvatar[];stories:Story[];characters:Character[];groups:{id:string;name:string;color:string;order:number}[];filterImages?:Record<string,string>;provenance:{revision:string;sourceCommit:string;translationCommit:string;validationWarnings:number;translationMismatches:number}};
export type RosterGroup = Catalog['groups'][number] & {cover?:string;coverThumb?:string;emblem?:string;wordmark?:string};
export type CharacterRoster = {characters:Character[];groups:RosterGroup[];revision?:string|number;storyCounts?:Record<string,number>};
