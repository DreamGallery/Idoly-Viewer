import { t } from '../i18n';
import { usePickerDialog } from '../motion/usePickerDialog';
import { mediaDisplayLabel } from '../story/story-labels';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { X, Play } from 'lucide-react';
import type { Entry } from './catalog';
export type CardVideo={url:string;label:string;poster?:string;aspect_ratio?:number};

function PreviewImage({image,alt,expanded=false}:{image:NonNullable<Entry['group_images']>[number];alt:string;expanded?:boolean}){
 const style:CSSProperties={aspectRatio:image.aspect_ratio||undefined,objectFit:image.aspect_ratio?'fill':'contain'};
 const width=expanded&&image.aspect_ratio?`min(86vw, ${70*image.aspect_ratio}dvh)`:undefined;
 const picture=<img style={{...style,width:image.frame_url?undefined:width}} src={image.url} alt={alt} loading={expanded?undefined:'lazy'}/>;
 return image.frame_url?<span className="photo-preview-image" style={{width}}>{picture}<span className="photo-rarity-frame" style={{borderImageSource:`url(${image.frame_url})`}} aria-hidden="true"/></span>:picture;
}

export default function CardPreview({images,title,sourceTitle,videos=[],compact=false,portrait=false,zoomable=true}:{images:NonNullable<Entry['group_images']>;title:string;sourceTitle?:string;videos?:CardVideo[];compact?:boolean;portrait?:boolean;zoomable?:boolean}){
 const player=useRef<HTMLVideoElement>(null);
 const [visible,setVisible]=useState(false),[selected,setSelected]=useState(0),[movie,setMovie]=useState(false),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false);
 const [showLoading,setShowLoading]=useState(false);
 useEffect(()=>{
  if(!loading){setShowLoading(false);return}
  const timer=window.setTimeout(()=>setShowLoading(true),300);
  return ()=>window.clearTimeout(timer);
 },[loading]);
 const {dialogProps,show,close:dismiss}=usePickerDialog(()=>{
   player.current?.pause();
   setMovie(false);
   setVisible(false);
   setLoading(false);
 });
 const open=(index:number,video=false)=>{
   if(movie===video && selected===index && visible)return;
   player.current?.pause();
   setVisible(true);
   setSelected(index);
   setMovie(video);
   setLoading(video);
   setFailed(false);
   show();
 };
 const close=()=>{player.current?.pause();dismiss()};
 const image=images[selected]||images[0],video=videos[selected]||videos[0];
 const videoRatio=video?.aspect_ratio && Number.isFinite(video.aspect_ratio) && video.aspect_ratio>0 ? video.aspect_ratio : 16/9;
 const stageLabel=(label:string)=>mediaDisplayLabel(label,title,sourceTitle);
 const stageButton=(source:string)=>{
  const label=stageLabel(source);
  // The title remains visible above the picture. Keep full labels for assistive technology.
  const prefix=title+' · ';
  return label.startsWith(prefix)?<><span className="lightbox-prefix">{prefix}</span>{label.slice(prefix.length)}</>:label;
 };
 const imageLabel=(source:string)=>{
  const label=stageLabel(source);
  return label.startsWith(title)?label:t('{title} {label}',{title,label});
 };
 const selectedLabel=movie?video?.label:image?.label;
 const previewTitle=selectedLabel&&stageLabel(selectedLabel).startsWith(title)?stageLabel(selectedLabel):title;
 const Preview = zoomable ? 'button' : 'div';
 return <>
  <div className={(compact?'group-cover-preview':'card-previews')+(portrait?' character-portrait-preview':'')}>
   {(compact?images.slice(0,portrait?2:1):images).map((item,index)=><Preview key={item.url} className={'card-preview'+(zoomable?'':' card-preview-static')} aria-label={zoomable?t('放大 {imageLabel}', {imageLabel:imageLabel(item.label)}):undefined} onClick={zoomable?()=>open(index):undefined}>
    <PreviewImage image={item} alt={imageLabel(item.label)}/>
    {!compact&&images.length>1&&<span>{stageLabel(item.label)}</span>}
   </Preview>)}
   {zoomable&&videos.length>0&&<button className="animated-card-button" onClick={()=>open(0,true)} aria-label={t('播放 {title} 动态卡面',{title})}><Play size={15}/>{t('动态卡面')}</button>}
  </div>
  {zoomable&&<dialog {...dialogProps} className="card-lightbox" aria-label={t('{title} 图片与动态卡面预览',{title})} onCancel={event=>{player.current?.pause();dialogProps.onCancel(event)}} onClick={event=>{if(event.target===event.currentTarget)close()}}>
   <div className="lightbox-toolbar"><span>{movie?t('{title} · 动态卡面',{title:previewTitle}):previewTitle}</span><button autoFocus aria-label={t('关闭卡面预览')} onClick={close}><X/></button></div>
   {visible&&(movie&&video?
    <div key={video.url} className="card-video-stage" style={{'--card-video-ratio':videoRatio,'--card-video-max-width':`${70*videoRatio}svh`} as CSSProperties}>
     <video ref={player} src={video.url} poster={video.poster} controls autoPlay muted loop playsInline preload="auto"
      onWaiting={()=>setLoading(true)} onCanPlay={()=>setLoading(false)} onPlaying={()=>setLoading(false)} onError={()=>{setFailed(true);setLoading(false)}}/>
     {((loading&&showLoading)||failed)&&<div className={'card-video-status'+(failed?' is-error':'')} role="status" aria-live="polite">
      {failed?<><span>{t('动态卡面暂时无法读取。')}</span><button onClick={()=>{setFailed(false);setLoading(true);player.current?.load();player.current?.play().catch(()=>{setFailed(true);setLoading(false)})}}>{t('重试')}</button></>:<span>{t('正在读取动态卡面…')}</span>}
     </div>}
    </div>
    :image&&<PreviewImage key={image.url} image={image} alt={imageLabel(image.label)} expanded/>)}
   {(images.length+videos.length>1)&&<div className="lightbox-stages">{images.map((item,index)=><button key={item.url} aria-label={stageLabel(item.label)} aria-pressed={!movie&&selected===index} onClick={()=>open(index)}>{stageButton(item.label)}</button>)}{videos.map((item,index)=><button key={item.url} aria-label={t('播放 {title} 动态卡面',{title:stageLabel(item.label)})} aria-pressed={movie&&selected===index} onClick={()=>open(index,true)}><Play size={13}/>{stageButton(item.label)}</button>)}</div>}
  </dialog>}
 </>;
}
