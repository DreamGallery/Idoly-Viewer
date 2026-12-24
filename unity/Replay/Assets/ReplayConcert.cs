using System;
using System.Collections.Generic;
using UnityEngine;

public partial class Replay
{
    [Serializable] class Concert {
        public float[] rotation, environment, audience;
        public float near, far, heightWeight, referenceHumanScale, screen;
        public int heightActor, focusActor, followFraming;
        public bool solo;
        public string focusBone;
        public float focusOffset;
        public LiveBeam[] beams;
        public StageLight[] realLights;
    }
    [Serializable] class StageLight {
        public int type;
        public float[] direction, color, position;
        public float intensity, range, angle, innerAngle;
    }
    readonly Vector4[] stageColors=new Vector4[4], stageOrigins=new Vector4[4],
                       stageAxes=new Vector4[4], stageFalloff=new Vector4[4];
    void StageLights(StageLight[] lights,Lighting settings) {
        if(lights==null || lights.Length==0) {
            Shader.DisableKeyword("CONCERT_LIGHTS");
            return;
        }
        Shader.EnableKeyword("CONCERT_LIGHTS");
        for(int i=0;i<4;i++){
            if(i>=lights.Length){stageColors[i]=Vector4.zero;continue;}
            var source=lights[i];
            Vector3 axis=-Vec(source.direction).normalized;
            bool spot=source.type==0;
            var pos=spot?Vec(source.position):axis;
            stageOrigins[i]=new Vector4(pos.x,pos.y,pos.z,spot?1:0);
            stageAxes[i]=axis;
            float outer=Mathf.Cos(.5f*Mathf.Deg2Rad*source.angle);
            float inner=Mathf.Cos(.5f*Mathf.Deg2Rad*source.innerAngle);
            float scale=spot?1/Mathf.Max(.001f,inner-outer):0;
            stageFalloff[i]=new Vector4(spot?1/Mathf.Max(.001f,source.range*source.range):0,
                0,scale,spot?-outer*scale:1);
            stageColors[i]=Vec(source.color)*source.intensity;
        }
        Shader.SetGlobalVectorArray("_ConcertColors",stageColors);
        Shader.SetGlobalVectorArray("_ConcertOrigins",stageOrigins);
        Shader.SetGlobalVectorArray("_ConcertAxes",stageAxes);
        Shader.SetGlobalVectorArray("_ConcertFalloff",stageFalloff);
        Shader.SetGlobalFloat("_ConcertGI",settings.giScale);
        Shader.SetGlobalFloat("_ConcertAdditiveScale",settings.additiveLightScale);

    }

    // The LED source is the song's silent monitor feed, independent of the
    // composited camera. Its source lives on the particular WebGL canvas.
    Texture2D concertMonitor;
#if UNITY_WEBGL && !UNITY_EDITOR
    int concertMonitorId;
#endif
    Renderer sceneryRenderer;
    const string Hall="env_live_hall-00-000-noon";
    static readonly Dictionary<string,string> concertFolders=ConcertFolders();
    static Dictionary<string,string> ConcertFolders()
    {
        var paths=new Dictionary<string,string>();
        foreach(var kind in new[]{"house","hall","dome","unique"}) {
            int count=kind=="house" || kind=="hall" ? 4 : 5;
            for(int number=0;number<count;number++) {
                var id=kind+"-0"+number;
                var scene="env_live_"+id+"-000-"+(id=="house-03"?"night":"noon");
                paths.Add(scene,scene==Hall?"../mv/stage/":"../mv/stages/"+id+"/");
            }
        }
        return paths;
    }

    string ConcertPath(string name) => concertFolders.TryGetValue(name,out var folder)
        ? new Uri(new Uri(baseUrl),folder).ToString() : null;

#if UNITY_WEBGL && !UNITY_EDITOR
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayMonitor(int texture);
#endif

    // JsonUtility can initialise omitted nested classes. Only a live set
    // with an explicit quaternion may take control of the physical camera.
    static bool IsConcert(Frame f) => f.environment!=null && concertFolders.ContainsKey(f.environment)
        && f.concert?.rotation?.Length==4
        && f.concert.environment?.Length>=3 && f.lighting!=null;

    void ConcertCamera(Frame frame)
    {
        var mv=frame.concert;
        if(mv==null)return;
        StageLights(mv.realLights,frame.lighting);
        sceneryRenderer.enabled=false;
        lens.cullingMask=1|(1<<8);
        lens.clearFlags=CameraClearFlags.SolidColor;
        lens.backgroundColor=Color.black;
        lens.nearClipPlane=Mathf.Clamp(mv.near,.01f,1);
        lens.farClipPlane=Mathf.Clamp(mv.far,25,1000);
        transform.rotation=Rot(mv.rotation);
        // SolisCinemachineHeightController adjusts the distance from the
        // actor's layout origin at Finalize, without changing focal length.
        int slot=mv.heightActor;
        if(slot>=0 && slot<frame.actors.Length && mv.referenceHumanScale>0 && mv.heightWeight>0) {
            var a=frame.actors[slot];
            if(pool.TryGetValue(CastKey(a),out var cast) && cast.ready && cast.avatar) {
                if(!cast.animator) {
                    cast.animator=cast.root.gameObject.AddComponent<Animator>();
                    cast.animator.avatar=cast.avatar;
                    cast.animator.cullingMode=AnimatorCullingMode.AlwaysAnimate;
                    cast.animator.Rebind();
                }
                var origin=a.transform.position;
                float ratio=cast.animator.humanScale/mv.referenceHumanScale;
                transform.position=origin+(transform.position-origin)*Mathf.Lerp(1,ratio,mv.heightWeight);
            }
        }
        if(!sets.TryGetValue(frame.environment,out var live) || !live)return;
        if(!live.activeSelf)live.SetActive(true);
        Shader.SetGlobalVector("_ConcertLight",Vec(mv.environment));
        Shader.SetGlobalFloat("_MonitorGain",mv.screen);
        DrawLiveEffects(mv.beams,mv.audience,frame.clock);
        if(mv.screen<=0)return;
        if(!concertMonitor) {
            concertMonitor=new Texture2D(768,432,TextureFormat.RGBA32,false,false);
            concertMonitor.wrapMode=TextureWrapMode.Clamp;
            concertMonitor.Apply(false,true);
            Shader.SetGlobalTexture("_ConcertMonitor",concertMonitor);
#if UNITY_WEBGL && !UNITY_EDITOR
            // The backing texture is never resized or re-applied. Resolve
            // the handle once, rather than synchronizing every dance frame.
            concertMonitorId=concertMonitor.GetNativeTexturePtr().ToInt32();
#endif
        }
#if UNITY_WEBGL && !UNITY_EDITOR
        ReplayMonitor(concertMonitorId);
#endif
    }

    // Follow the solved rig in stage space. The camera keeps a fixed azimuth
    // through spins, and dolly distance follows the actor's own eye height.
    Cast followed;
    int lastFraming;
    double followClock;
    Vector3 followCenter;

    static Vector3 FollowAim(int framing,Vector3 origin,Vector3 eyes,float height,out float span) {
        var up=Vector3.up*height;
        if(framing==1) {
            span=height*1.52f;
            // Keep a floor reference during bows, but rise with jumps.
            var lift=Mathf.Max(0,eyes.y-origin.y-height);
            return origin+.59f*up+Vector3.up*(lift*.7f)+
                Vector3.ProjectOnPlane(eyes-origin,Vector3.up)*.35f;
        }
        bool close=framing==3;
        span=height*(close ? .56f : .92f);
        return Vector3.Lerp(origin+up,eyes,close?1f:.85f)-Vector3.up*(span*(close ? .14f : .235f));
    }

    static Vector3 DampFollow(Vector3 previous,Vector3 next,float span,double dt) {
        if(dt<0 || dt>.18 || (previous-next).sqrMagnitude>1f)return next;
        // Bound the lag in screen space even for a fast crossing. A paused
        // repaint does not advance the camera, regardless of rendering FPS.
        var residual=Vector3.ClampMagnitude(previous-next,span*.105f);
        return next+residual*Mathf.Exp(-14f*(float)dt);
    }

    void FollowPerformer(Frame f,Cast cast,Vector3 eyes) {
        var mv=f.concert;
        Vector3 origin=cast.bones.TryGetValue("Reference",out var root)?root.position:cast.root.position;
        float height=Mathf.Clamp(cast.eyeHeight,1.1f,1.85f);
        var center=FollowAim(mv.followFraming,origin,eyes,height,out float span);
        if(followed==cast && lastFraming==mv.followFraming && !f.actors[mv.focusActor].restartSwing)
            center=DampFollow(followCenter,center,span,f.clock-followClock);
        followed=cast;
        lastFraming=mv.followFraming;
        followCenter=center;
        followClock=f.clock;
        // The concert camera uses a 24 mm vertical sensor.
        transform.position=center-transform.forward*(span*f.camera.focalLength/24f);
    }

    // Cinemachine focus depends on the final posed bone, including hand IK.
    void ConcertFocus(Frame f) {
        var mv=f.concert;
        if(mv.followFraming==0)followed=null;
        int i=mv.focusActor;
        if(i<0 || i>=f.actors.Length ||
           !pool.TryGetValue(CastKey(f.actors[i]),out var cast) || !cast.ready)return;
        var bone=mv.focusBone;
        if(string.IsNullOrEmpty(bone))return;
        if(!cast.bones.TryGetValue(bone,out var focus) &&
           !cast.bones.TryGetValue("Head",out focus))return;
        Vector3 point=focus.position;
        if(bone=="FocusedEye" && cast.bones.TryGetValue("LeftEye",out var left)
           && cast.bones.TryGetValue("RightEye",out var right))point=(left.position+right.position)*.5f;
        if(mv.followFraming>0)FollowPerformer(f,cast,point);
        if(f.lighting.fNumber<=0)return;
        f.camera.dofSetting=new Focus {
            active=true, fNumber=f.lighting.fNumber, maxBlurSpread=f.lighting.maxBlurSpread,
            focalPoint=Vector3.Dot(point-transform.position,transform.forward)+mv.focusOffset
        };
    }

    void ConcertSurface(Material mat,Group g,string stagePath) {
        mat.EnableKeyword("LIVE_HALL");
        if(g.stageRole=="emissive")mat.SetFloat("_MonitorMode",2);
        if(g.stageRole=="screen") {
            mat.SetFloat("_MonitorMode",1);
            mat.SetFloat("_LEDScale",g.LEDScale);
            if(string.IsNullOrEmpty(g.DefMap))mat.SetTexture("_DefMap",Texture2D.whiteTexture);
            StartCoroutine(Texture(g.LEDMap,mat,"_LEDMap",stagePath));
        }
    }
}
