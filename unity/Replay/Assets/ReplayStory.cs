using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Networking;

public partial class Replay
{
    GameObject directSet;
    bool backdropFailed;
    [Serializable] class BoneTrack { public string[] names; public float[] values; }
    readonly List<(GameObject scene, Transform part, string name, Vector3 pivot)> hinges =
        new List<(GameObject,Transform,string,Vector3)>();
    void ApplyDoors(GameObject scene,BoneTrack track) {
        foreach(var door in hinges) {
            if(door.scene!=scene)continue;
            int i=track?.names!=null?Array.IndexOf(track.names,door.name):-1;
            var rotation=i<0?Quaternion.identity:Rot(track.values,10*i+3);
            door.part.localRotation=rotation;
            door.part.localPosition=door.pivot-rotation*door.pivot;
        }
    }
    static void ApplyBones(Cast cast,BoneTrack track) {
        // Props are pooled across seeks. Restore bones omitted by a new clip,
        // including the entire bind pose when seeking before the first motion.
        foreach(var node in cast.nodes) {
            var tr=cast.bones[node.name];
            tr.localPosition=Vec(node.position);
            tr.localRotation=Rot(node.rotation);
            tr.localScale=Vec(node.scale);
        }
        if(track?.names==null)return;
        for(int i=0;i<track.names.Length;i++) {
            if(!cast.bones.TryGetValue(track.names[i],out var bone))continue;
            bone.localPosition=Vec(track.values,10*i);
            bone.localRotation=Rot(track.values,10*i+3);
            bone.localScale=Vec(track.values,10*i+7);
        }
    }
    [Serializable] class Wind {
        public float windAngle, constantPower, wavePower, waveFrequency, windWaveAmplitude,
            windWaveFrequency, windWavePhase, randomPower, randomFrequency,
            windRangeMin, windRangeMax, windRangeFrequency, windRangePhase;
    }
    static Vector3 WindForce(Wind w,float time) {
        if(w==null)return Vector3.zero;
        float phase=time*2*Mathf.PI;
        float angle=w.windAngle*Mathf.Deg2Rad+w.windWaveAmplitude*Mathf.Sin(phase*w.windWaveFrequency+w.windWavePhase);
        float gust=w.wavePower*Mathf.Sin(phase*w.waveFrequency)+w.randomPower*(2*Mathf.PerlinNoise(time*w.randomFrequency,1)-1);
        float power=w.constantPower+gust;
        if(w.windRangeMax>0)power=Mathf.Clamp(power,-w.windRangeMax,w.windRangeMax);
        return .0025f*power*new Vector3(Mathf.Sin(angle),0,Mathf.Cos(angle));
    }

    [Serializable] class Settings { public int targetType, bones; public uint randomSeed; public string actorId; public TransformData transform; }
    [Serializable] class Effect { public string name; public int key; public float elapsed; public Settings setting; }
    class Playing { public GameObject root; public ParticleSystem[] emitters; public float elapsed=-1; public string name; }
    readonly Dictionary<string,GameObject> prefabs=new Dictionary<string,GameObject>();
    readonly Dictionary<int,Playing> particles=new Dictionary<int,Playing>();
    readonly HashSet<string> failedEffects=new HashSet<string>();
    GameObject standby;
    IEnumerator LoadEffect(string key) {
        prefabs[key]=null;
        using(var req=UnityWebRequest.Get(new Uri(new Uri(baseUrl),"../effects/"+key+".bundle").ToString())) {
            yield return SendAsset(req);
            if(req.result==UnityWebRequest.Result.Success) {
                var load=AssetBundle.LoadFromMemoryAsync(req.downloadHandler.data);
                yield return load;
                var bundle=load.assetBundle;
                if(bundle) {
                    var asset=bundle.LoadAssetAsync<GameObject>(key);
                    yield return asset;
                    prefabs[key]=asset.asset as GameObject;
                    bundle.Unload(false);
                }
            }
            if(!prefabs[key])failedEffects.Add(key);
        }
    }
    bool ShowEffects(Frame frame) {
        if(frame.effects==null && particles.Count==0)return false;
        var cues=frame.effects??Array.Empty<Effect>();
        foreach(var item in particles.ToArray()) {
            if(cues.Any(c=>c.key==item.Key && c.name==item.Value.name))continue;
            Destroy(item.Value.root);
            particles.Remove(item.Key);
        }
        bool waiting=false;
        foreach(var cue in cues) {
            if(!prefabs.TryGetValue(cue.name,out var prefab)) {
                if(episode){missing=true;continue;}
                StartCoroutine(LoadEffect(cue.name));
            }
            if(!prefab) {
                if(failedEffects.Contains(cue.name))missing=true;
                else waiting=true;
                continue;
            }
            Transform parent=null;
            var setting=cue.setting;
            if(setting?.targetType==1)parent=transform;
            if(setting?.targetType==2) {
                var actor=Array.Find(frame.actors,a=>a.id==setting.actorId);
                if(actor==null || !pool.TryGetValue(CastKey(actor),out var cast) || !cast.ready ||
                   !cast.bones.TryGetValue(((HumanBodyBones)setting.bones).ToString(),out parent)) {
                    if(particles.TryGetValue(cue.key,out var old) && old.root)old.root.SetActive(false);
                    continue;
                }
            }
            if(!particles.TryGetValue(cue.key,out var fx)||!fx.root) {
                if(!standby) { standby=new GameObject("Inactive effects");standby.SetActive(false); }
                var root=Instantiate(prefab,standby.transform,false);
                var systems=root.GetComponentsInChildren<ParticleSystem>(true);
                uint seed=setting?.randomSeed??0;
                if(seed==0)seed=(uint)cue.key+1;
                foreach(var system in systems) {
                    var main=system.main;
                    main.playOnAwake=false;
                    system.randomSeed=seed++;
                }
                particles[cue.key]=fx=new Playing {root=root,emitters=systems,name=cue.name};
            }
            var t=fx.root.transform;
            if(t.parent!=parent)t.SetParent(parent,false);
            var pose=setting?.transform;
            t.localPosition=pose?.position??Vector3.zero;
            t.localEulerAngles=pose?.rotation??Vector3.zero;
            t.localScale=pose==null || pose.scale==Vector3.zero?Vector3.one:pose.scale;
            if(!fx.root.activeSelf){ fx.root.SetActive(true);fx.elapsed=-1; }
            if(fx.elapsed==cue.elapsed)continue;
            bool restart=fx.elapsed<0 || cue.elapsed<fx.elapsed || cue.elapsed-fx.elapsed>.25f;
            foreach(var ps in fx.emitters) {
                ps.Simulate(restart?cue.elapsed:cue.elapsed-fx.elapsed,false,restart,false);
                ps.Pause(false);
            }
            fx.elapsed=cue.elapsed;
        }
        return waiting;
    }

    [Serializable] class Picture { public string name; public Layout layout; public float opacity; }
    [Serializable] class ProFlare { public string name; public FlareState state; public FlarePrefab prefab; }
    [Serializable] class FlareState { public TransformData transform; public Color color; }
    [Serializable] class FlarePrefab { public FlareElement[] Elements; public float GlobalScale,GlobalBrightness; }
    [Serializable] class FlareElement {
        public int Visible;
        public float Scale, Brightness, position, angle;
        public Vector2 size;
        public Color ElementTint;
        public Rect uv;
    }
    Material overlay;
    Frame storyFrame;
    Color storyFade;
    RenderTexture saved;
    double savedAt;
    readonly Dictionary<string,Texture2D> images=new Dictionary<string,Texture2D>();
    readonly HashSet<string> failedImages=new HashSet<string>();
    IEnumerator LoadPicture(string key) {
        images[key]=null;
        string url=key=="proflare"?new Uri(new Uri(baseUrl),"../effects/proflare.png").ToString():baseUrl+key+".png";
        using(var req=UnityWebRequestTexture.GetTexture(url,true)) {
            yield return SendAsset(req);
            if(req.result!=UnityWebRequest.Result.Success) {failedImages.Add(key);yield break;}
            var texture=DownloadHandlerTexture.GetContent(req);
            texture.wrapMode=TextureWrapMode.Clamp;
            images[key]=texture;
        }
    }
    bool PictureReady(string key) {
        if(!images.TryGetValue(key,out var image)) {
            if(episode){missing=true;return true;}
            StartCoroutine(LoadPicture(key));
        }
        if(failedImages.Contains(key)) {missing=true;return true;}
        return image;
    }
    bool PreparePictures(Frame frame, Color fade) {
        bool active=frame.saveCut>0 || frame.cut>0 || frame.pictures?.Length>0 || frame.proFlares?.Length>0;
        storyFrame=active?frame:null;
        storyFade=fade;
        composite.SetVector("_Fade",active?Color.clear:fade);
        if(!active) {
            if(saved) { saved.Release();Destroy(saved);saved=null;savedAt=0; }
            return false;
        }
        if(!overlay)overlay=new Material(Resources.Load<Shader>("StoryLayer"));
        bool waiting=false;
        if(frame.pictures!=null)foreach(var picture in frame.pictures)waiting|=!PictureReady(picture.name);
        if(frame.proFlares?.Length>0)waiting|=!PictureReady("proflare");
        return waiting;
    }
    void DrawLayer(RenderTexture target,Texture image,Vector4 layout,float angle,Color tint,Vector4 rect,bool additive=false) {
        overlay.SetVector("_Rect",rect);
        overlay.SetVector("_Layout",layout);
        overlay.SetFloat("_Angle",angle*Mathf.Deg2Rad);
        overlay.SetVector("_Tint",tint);
        Graphics.Blit(image,target,overlay,additive?1:0);
    }
    void StoryLayers(RenderTexture source,RenderTexture destination) {
        var f=storyFrame;
        var screen=new Vector4(0,0,1,1);
        var uv=new Vector4(0,0,1,1);
        var prev=RenderTexture.active;
        RenderTexture.active=source;
        if(f.proFlares!=null && images.TryGetValue("proflare",out var atlas) && atlas)
            foreach(var flare in f.proFlares) {
                var pose=flare.state?.transform;
                if(pose==null || flare.prefab?.Elements==null)continue;
                var point=lens.WorldToViewportPoint(pose.position);
                if(point.z<=0)continue;
                Vector2 center=new Vector2(point.x-.5f,point.y-.5f);
                foreach(var e in flare.prefab.Elements) {
                    if(e.Visible==0)continue;
                    var p=-e.position*center;
                    float s=flare.prefab.GlobalScale*e.Scale;
                    var rect=new Vector4(p.x,p.y,e.size.x*pose.scale.x*s/1920f,e.size.y*pose.scale.y*s/1080f);
                    var color=flare.state.color.linear*e.ElementTint.linear;
                    color.a*=flare.prefab.GlobalBrightness*e.Brightness;
                    DrawLayer(source,atlas,rect,e.angle+pose.rotation.z,color,new Vector4(e.uv.x,e.uv.y,e.uv.width,e.uv.height),true);
                }
            }
        if(f.pictures!=null)foreach(var picture in f.pictures) {
            if(!images.TryGetValue(picture.name,out var image)||!image)continue;
            var scale=picture.layout?.scale??Vector2.one;
            if(scale==Vector2.zero)scale=Vector2.one;
            var layout=BackdropLayout(picture.layout?.position??Vector2.zero,scale,source.width,source.height,true);
            DrawLayer(source,image,layout,picture.layout?.angle??0,new Color(1,1,1,picture.opacity),uv);
        }
        if(f.cut>0 && saved && f.cut==savedAt)
            DrawLayer(source,saved,screen,0,new Color(1,1,1,1-f.cutMix),uv);
        if(storyFade.a>0)DrawLayer(source,Texture2D.whiteTexture,screen,0,storyFade,uv);
        RenderTexture.active=prev;
        if(f.saveCut>0) {
            if(saved && (saved.width!=source.width || saved.height!=source.height)) { saved.Release();Destroy(saved);saved=null; }
            if(!saved)saved=new RenderTexture(source.width,source.height,0,SceneColor,RenderTextureReadWrite.Linear);
            Graphics.Blit(source,saved);
            savedAt=f.saveCut;
        }
        Graphics.Blit(source,destination);
    }
}
