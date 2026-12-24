import PageLoading from '../motion/PageLoading';
import { t } from '../i18n';
import type { ChapterSpeakerAvatar } from '../shared/speaker-avatars';
import {resourceJson} from '../shared/resource-snapshot';
import {useEffect,useState} from 'react';
import {ChapterWorkbench} from '../workbench/Workbench';
export type IdolyVoices={lines:{row_id:string;text:string;speaker:string;clips:{url:string;label:string}[]}[]};
export default function StoryChapter({scriptId}:{scriptId:string}){
 const [media,setMedia]=useState<{voices:IdolyVoices;speakerAvatars?:ChapterSpeakerAvatar[]}|null>(null);
 const [failed,setFailed]=useState(false);
 useEffect(()=>{let active=true;setMedia(null);setFailed(false);resourceJson<{voices:IdolyVoices;speakerAvatars?:ChapterSpeakerAvatar[]}>('/data/media/'+encodeURIComponent(scriptId)+'.json').then(d=>{if(active)setMedia(d)}).catch(()=>{if(active)setFailed(true)});return()=>{active=false}},[scriptId]);
 return <>{!media&&!failed&&<PageLoading/>}{failed&&<p className="work-notice">{t('语音索引暂时无法读取，刷新页面可重试。')}</p>}<ChapterWorkbench key={scriptId} scriptId={scriptId} idolyVoices={media?.voices} speakerAvatars={media?.speakerAvatars}/></>;
}
